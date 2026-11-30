/**
 * Persistenz für Crawls und Settings unter data/.
 * listCrawls liest nur leichte Summary-Sidecars (nicht die vollen 40MB+ Crawl-JSONs).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_TRACKERS } from './trackers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const CRAWLS_DIR = path.join(DATA_DIR, 'crawls');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

export async function ensureDataDirs() {
  await fs.mkdir(CRAWLS_DIR, { recursive: true });
}

export async function loadSettings() {
  await ensureDataDirs();
  try {
    const raw = await fs.readFile(SETTINGS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      trackers: Array.isArray(parsed.trackers) && parsed.trackers.length > 0
        ? parsed.trackers
        : DEFAULT_TRACKERS
    };
  } catch {
    return { trackers: DEFAULT_TRACKERS };
  }
}

export async function saveSettings(settings) {
  await ensureDataDirs();
  const payload = {
    trackers: Array.isArray(settings.trackers) && settings.trackers.length > 0
      ? settings.trackers
      : DEFAULT_TRACKERS
  };
  await fs.writeFile(SETTINGS_FILE, JSON.stringify(payload, null, 2), 'utf8');
  return payload;
}

function sanitizeId(id) {
  return String(id).replace(/[^a-zA-Z0-9_-]/g, '');
}

function crawlSummaryPath(safeId) {
  return path.join(CRAWLS_DIR, `${safeId}.summary.json`);
}

/** Leichte Listenansicht – keine pages[] / kein Full-JSON. */
export function buildCrawlSummary(crawl) {
  if (!crawl || typeof crawl !== 'object') return null;
  return {
    id: crawl.id,
    startUrl: crawl.startUrl,
    origin: crawl.origin,
    siteIcon: crawl.siteIcon || null,
    siteLogo: crawl.siteLogo || null,
    mode: crawl.mode,
    renderMode: crawl.renderMode,
    status: crawl.status,
    createdAt: crawl.createdAt,
    finishedAt: crawl.finishedAt,
    pageCount: Array.isArray(crawl.pages) ? crawl.pages.length : (crawl.pageCount || 0),
    sitemapCount: crawl.sitemapCount || 0,
    progress: crawl.progress || null,
    brokenLinkCount: crawl.linkCheck?.brokenCount || 0,
    redirectCheckCount: Array.isArray(crawl.redirectChecks) ? crawl.redirectChecks.length : 0,
    pageSpeedMode: crawl.pageSpeedMode || null,
    pageSpeedSampleSize: crawl.pageSpeedSampleSize || null
  };
}

async function writeCrawlSummary(crawl) {
  const summary = buildCrawlSummary(crawl);
  if (!summary?.id) return;
  const safeId = sanitizeId(summary.id);
  const filePath = crawlSummaryPath(safeId);
  const tmpPath = `${filePath}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(summary), 'utf8');
  await fs.rename(tmpPath, filePath);
}

export async function saveCrawl(crawl) {
  await ensureDataDirs();
  const safeId = sanitizeId(crawl.id);
  const filePath = path.join(CRAWLS_DIR, `${safeId}.json`);
  const tmpPath = `${filePath}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(crawl), 'utf8');
  await fs.rename(tmpPath, filePath);
  await writeCrawlSummary(crawl).catch((err) => {
    console.warn('[store] summary write failed:', err?.message || err);
  });
}

export async function loadCrawl(id) {
  await ensureDataDirs();
  const safeId = sanitizeId(id);
  const filePath = path.join(CRAWLS_DIR, `${safeId}.json`);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function deleteCrawl(id) {
  await ensureDataDirs();
  const safeId = sanitizeId(id);
  const filePath = path.join(CRAWLS_DIR, `${safeId}.json`);
  const summaryPath = crawlSummaryPath(safeId);
  let ok = false;
  try {
    await fs.unlink(filePath);
    ok = true;
  } catch {
    /* missing full file */
  }
  try {
    await fs.unlink(summaryPath);
  } catch {
    /* missing summary */
  }
  return ok;
}

async function summaryFromFullFile(file) {
  const raw = await fs.readFile(path.join(CRAWLS_DIR, file), 'utf8');
  const data = JSON.parse(raw);
  const summary = buildCrawlSummary(data);
  if (summary?.id) {
    await writeCrawlSummary(data).catch(() => {});
  }
  return summary;
}

export async function listCrawls() {
  await ensureDataDirs();
  const files = await fs.readdir(CRAWLS_DIR);
  const fullJson = files.filter((f) => f.endsWith('.json') && !f.endsWith('.summary.json'));
  const summaryFiles = new Set(files.filter((f) => f.endsWith('.summary.json')));

  const jobs = fullJson.map(async (file) => {
    const safeId = file.slice(0, -'.json'.length);
    const summaryName = `${safeId}.summary.json`;
    try {
      if (summaryFiles.has(summaryName)) {
        const raw = await fs.readFile(path.join(CRAWLS_DIR, summaryName), 'utf8');
        return JSON.parse(raw);
      }
      return await summaryFromFullFile(file);
    } catch {
      return null;
    }
  });

  const summaries = (await Promise.all(jobs)).filter(Boolean);
  summaries.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return summaries;
}
