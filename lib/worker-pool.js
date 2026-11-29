import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { analyzePage, needsJsRender } from './analyzer.js';

const WORKER_URL = new URL('./parse-worker.js', import.meta.url);
// Hard ceiling per parse task. Protects the crawl from a wedged worker:
// after this the task is rejected and the worker respawned.
const TASK_TIMEOUT_MS = 30_000;

class ParseWorkerPool {
  constructor() {
    this.size = Math.min(Math.max(os.cpus().length - 2, 2), 10);
    this.workers = [];
    this.pending = new Map(); // taskId -> { resolve, reject, timer, workerSlot }
    this.nextTaskId = 1;
    this.cursor = 0;
    this.initialized = false;
  }

  ensureStarted() {
    if (this.initialized) return;
    this.initialized = true;
    for (let i = 0; i < this.size; i++) {
      this.#spawnWorker(i);
    }
  }

  #rejectTask(taskId, errorMessage) {
    const entry = this.pending.get(taskId);
    if (!entry) return;
    this.pending.delete(taskId);
    clearTimeout(entry.timer);
    entry.reject(new Error(errorMessage));
  }

  #failAllForSlot(slot, errorMessage) {
    for (const [taskId, entry] of this.pending) {
      if (entry.workerSlot === slot) this.#rejectTask(taskId, errorMessage);
    }
  }

  #spawnWorker(slot) {
    const worker = new Worker(WORKER_URL);
    worker.on('message', (msg) => {
      const entry = this.pending.get(msg.taskId);
      if (!entry) return;
      this.pending.delete(msg.taskId);
      clearTimeout(entry.timer);
      if (msg.ok) {
        entry.resolve({ pageData: msg.pageData, shouldRenderJs: msg.shouldRenderJs });
      } else {
        entry.reject(new Error(msg.error));
      }
    });
    const failSlot = (errorMessage) => {
      this.workers[slot] = null;
      this.#failAllForSlot(slot, errorMessage);
      // Respawn dead worker slot cleanly so the pool stays at full size
      if (this.initialized) this.#spawnWorker(slot);
    };
    worker.on('error', (err) => failSlot(`Parser-Worker Fehler: ${err?.message || 'unbekannt'}`));
    worker.on('exit', (code) => {
      // Only treat as failure if tasks are still pending on this slot
      if (code !== 0 || this.workers[slot] === worker) failSlot('Parser-Worker wurde beendet');
      else this.workers[slot] = null;
    });
    this.workers[slot] = worker;
  }

  analyze(payload, checkSpa = false) {
    // Fast path for empty/non-HTML responses (redirects, 404s, errors): no worker IPC overhead needed
    if (!payload.html || payload.html.length < 512) {
      const pageData = analyzePage(payload);
      return Promise.resolve({
        pageData,
        shouldRenderJs: Boolean(checkSpa && needsJsRender(pageData, payload.html))
      });
    }

    this.ensureStarted();
    const worker = this.#pickWorker();
    if (!worker) {
      const pageData = analyzePage(payload);
      return Promise.resolve({
        pageData,
        shouldRenderJs: Boolean(checkSpa && needsJsRender(pageData, payload.html))
      });
    }

    const slot = this.workers.indexOf(worker);
    const taskId = this.nextTaskId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#rejectTask(taskId, `Parse-Timeout nach ${TASK_TIMEOUT_MS / 1000}s`);
      }, TASK_TIMEOUT_MS);
      this.pending.set(taskId, { resolve, reject, timer, workerSlot: slot });
      worker.postMessage({ taskId, payload, checkSpa });
    });
  }

  #pickWorker() {
    for (let attempt = 0; attempt < this.size; attempt++) {
      const idx = (this.cursor++) % this.size;
      if (!this.workers[idx] && this.initialized) {
        this.#spawnWorker(idx);
      }
      if (this.workers[idx]) return this.workers[idx];
    }
    return null;
  }

  async shutdown() {
    this.initialized = false;
    for (const taskId of [...this.pending.keys()]) {
      this.#rejectTask(taskId, 'Worker-Pool wurde heruntergefahren');
    }
    await Promise.all(
      this.workers.filter(Boolean).map((w) => w.terminate().catch(() => {}))
    );
    this.workers = [];
  }
}

export const parsePool = new ParseWorkerPool();
