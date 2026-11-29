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

export async function saveCrawl(crawl) {
  await ensureDataDirs();
  const safeId = sanitizeId(crawl.id);
  const filePath = path.join(CRAWLS_DIR, `${safeId}.json`);
  const tmpPath = `${filePath}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(crawl), 'utf8');
  await fs.rename(tmpPath, filePath);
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
  try {
    await fs.unlink(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function listCrawls() {
  await ensureDataDirs();
  const files = await fs.readdir(CRAWLS_DIR);
  const summaries = [];
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    try {
      const raw = await fs.readFile(path.join(CRAWLS_DIR, file), 'utf8');
      const data = JSON.parse(raw);
      summaries.push({
        id: data.id,
        startUrl: data.startUrl,
        origin: data.origin,
        siteIcon: data.siteIcon || data.pages?.find((p) => p.siteIcon)?.siteIcon || null,
        siteLogo: data.siteLogo || data.pages?.find((p) => p.siteLogo)?.siteLogo || null,
        mode: data.mode,
        renderMode: data.renderMode,
        status: data.status,
        createdAt: data.createdAt,
        finishedAt: data.finishedAt,
        pageCount: Array.isArray(data.pages) ? data.pages.length : 0,
        sitemapCount: data.sitemapCount || 0,
        progress: data.progress || null,
        brokenLinkCount: data.linkCheck?.brokenCount || 0,
        redirectCheckCount: Array.isArray(data.redirectChecks) ? data.redirectChecks.length : 0
      });
    } catch {
      // Skip corrupted file
    }
  }
  summaries.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return summaries;
}
