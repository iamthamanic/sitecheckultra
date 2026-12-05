/**
 * Probe file sizes for HTML-referenced images (inventory, not viewport-loaded bytes).
 * Runs for every crawled page; PageSpeed Image Weight stays a separate KPI.
 */
import { fastFetch } from './http-client.js';
import { buildAuthHeaders } from './sitemap.js';

export const HEAVY_IMAGE_KB = 100;
const PROBE_CONCURRENCY = 16;
const PROBE_TIMEOUT_MS = 8000;
const MAX_IMAGES_STORED = 80;

function parseContentLength(headers) {
  if (!headers) return null;
  const raw = headers.get?.('content-length') ?? headers['content-length'];
  if (raw == null || raw === '') return null;
  const n = Number.parseInt(String(raw).split(',')[0].trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function parseContentRangeTotal(headers) {
  if (!headers) return null;
  const raw = headers.get?.('content-range') ?? headers['content-range'];
  if (!raw) return null;
  const m = String(raw).match(/\/(\d+)\s*$/);
  if (!m) return null;
  const n = Number.parseInt(m[1], 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * HEAD first; if no Content-Length, Range GET bytes=0-0 and read Content-Range total.
 * Fail-soft: returns bytes null when unknown.
 */
export async function probeImageSize(url, auth = null, timeoutMs = PROBE_TIMEOUT_MS) {
  const target = String(url || '').trim();
  if (!target) return { url: '', bytes: null, kb: null };

  const headers = {
    ...buildAuthHeaders(auth),
    Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
  };
  delete headers['Accept-Encoding']; // avoid opaque length under compression

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
  try {
    let res = await fastFetch(target, {
      method: 'HEAD',
      headers,
      redirect: 'follow',
      signal: controller.signal
    });
    let bytes = parseContentLength(res.headers);
    if (bytes == null && res.status >= 200 && res.status < 400) {
      res = await fastFetch(target, {
        method: 'GET',
        headers: { ...headers, Range: 'bytes=0-0' },
        redirect: 'follow',
        signal: controller.signal
      });
      bytes = parseContentRangeTotal(res.headers) ?? parseContentLength(res.headers);
      // Drain / cancel body quickly
      try { await res.body?.cancel?.(); } catch { /* ignore */ }
    }
    const kb = bytes == null ? null : Math.round(bytes / 1024);
    return { url: target, bytes, kb };
  } catch {
    return { url: target, bytes: null, kb: null };
  } finally {
    clearTimeout(timer);
  }
}

export function createImageSizeCache() {
  return new Map();
}

async function mapPool(items, concurrency, fn) {
  const list = Array.isArray(items) ? items : [];
  const out = new Array(list.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, list.length)) }, async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * Probe unique URLs with shared crawl cache; attach inventory summary for one page.
 * @param {string[]} urls
 * @param {Map} cache
 * @param {object|null} auth
 */
export async function summarizePageImages(urls, cache, auth = null, opts = {}) {
  const heavyKb = Math.max(1, Number(opts.heavyKb) || HEAVY_IMAGE_KB);
  const concurrency = Math.max(1, Number(opts.concurrency) || PROBE_CONCURRENCY);
  const store = cache instanceof Map ? cache : createImageSizeCache();

  const unique = [];
  const seen = new Set();
  for (const u of Array.isArray(urls) ? urls : []) {
    const key = String(u || '').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(key);
    if (unique.length >= MAX_IMAGES_STORED) break;
  }

  const needProbe = unique.filter((u) => !store.has(u));
  if (needProbe.length) {
    await mapPool(needProbe, concurrency, async (u) => {
      const result = await probeImageSize(u, auth);
      store.set(u, result);
      return result;
    });
  }

  const images = unique.map((u) => {
    const hit = store.get(u) || { url: u, bytes: null, kb: null };
    const kb = hit.kb == null ? null : Number(hit.kb);
    return {
      url: hit.url || u,
      bytes: hit.bytes == null ? null : Number(hit.bytes),
      kb,
      heavy: kb != null && kb >= heavyKb
    };
  });

  images.sort((a, b) => {
    const ak = a.kb == null ? -1 : a.kb;
    const bk = b.kb == null ? -1 : b.kb;
    return bk - ak;
  });

  let imagesKbTotal = 0;
  let known = 0;
  let imagesHeavyCount = 0;
  for (const img of images) {
    if (img.kb != null) {
      imagesKbTotal += img.kb;
      known += 1;
    }
    if (img.heavy) imagesHeavyCount += 1;
  }

  return {
    images,
    imagesKbTotal,
    imagesKnownCount: known,
    imagesHeavyCount,
    imageProbeCount: images.length
  };
}

/** Pure helper for unit tests — classify pre-probed entries. */
export function classifyImageSizes(entries, heavyKb = HEAVY_IMAGE_KB) {
  const threshold = Math.max(1, Number(heavyKb) || HEAVY_IMAGE_KB);
  const images = (Array.isArray(entries) ? entries : []).map((e) => {
    const kb = e?.kb != null ? Number(e.kb) : (e?.bytes != null ? Math.round(Number(e.bytes) / 1024) : null);
    return {
      url: String(e?.url || ''),
      bytes: e?.bytes == null ? null : Number(e.bytes),
      kb: Number.isFinite(kb) ? kb : null,
      heavy: Number.isFinite(kb) && kb >= threshold
    };
  });
  images.sort((a, b) => (b.kb ?? -1) - (a.kb ?? -1));
  return {
    images,
    imagesKbTotal: images.reduce((s, i) => s + (i.kb || 0), 0),
    imagesHeavyCount: images.filter((i) => i.heavy).length
  };
}
