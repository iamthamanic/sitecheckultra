import express from 'express';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crawlManager } from './lib/crawler.js';
import { buildCsvContent, buildExcelBuffer, buildHtmlAuditReport } from './lib/exporter.js';
import { createPagePreview, resolvePreviewAuth } from './lib/page-preview.js';
import { findLocalBrowserPath } from './lib/renderer.js';
import { discoverSitemap } from './lib/sitemap.js';
import { discoverSiteAssets } from './lib/branding.js';
import { parseRedirectImportFile, REDIRECT_IMPORT_MAX_BYTES } from './lib/redirect-import.js';
import { deleteSession, startLoginSession } from './lib/session-login.js';
import {
  analyzePaidCompetitor,
  computeOverlap,
  normalizeDomain,
  normalizeDomainList,
  suggestPaidCompetitors
} from './lib/paid-competitor.js';
import { deleteCrawl, listCrawls, loadCrawl, loadSettings, saveCrawl, saveSettings } from './lib/store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 3456;

// Trust proxy (für korrekte IP-Erkennung hinter Reverse-Proxy)
app.set('trust proxy', true);

// Security Headers (maximal gehärtet)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self'");
  next();
});

// Simple in-memory Rate Limiter (300 requests per minute per IP)
// Lokales Audit-Tool: SSE-Streaming, Live-Polling und Link-Checks nutzen
// die API intensiv — 300/min verhindert Missbrauch, ohne legitime Nutzung zu blockieren.
const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX = 300;

app.use((req, res, next) => {
  // Skip rate limiting for static files
  if (!req.path.startsWith('/api/')) return next();
  
  const ip = req.ip || req.connection.remoteAddress || 'unknown';
  const now = Date.now();
  
  if (!rateLimitMap.has(ip)) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW });
    return next();
  }
  
  const limit = rateLimitMap.get(ip);
  
  if (now > limit.resetAt) {
    limit.count = 1;
    limit.resetAt = now + RATE_LIMIT_WINDOW;
    return next();
  }
  
  if (limit.count >= RATE_LIMIT_MAX) {
    return res.status(429).json({ error: 'Zu viele Anfragen. Bitte warte einen Moment.' });
  }
  
  limit.count++;
  next();
});

// Cleanup old rate limit entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [ip, limit] of rateLimitMap.entries()) {
    if (now > limit.resetAt) rateLimitMap.delete(ip);
  }
}, 5 * 60 * 1000);

app.use(express.json({ limit: '15mb' }));
/* The CLI UI is local-only; never let a cached stylesheet keep an obsolete theme. */
app.use(express.static(path.join(__dirname, 'public'), {
  etag: false,
  lastModified: false,
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate'),
}));

// Health & environment info
app.get('/api/health', (_req, res) => {
    const chromePath = findLocalBrowserPath();
  res.json({
    ok: true,
    chromeAvailable: Boolean(chromePath),
    chromePath
  });
});

/** In-flight guard — Playwright paid scrapes are heavy; one at a time per process. */
let paidAnalyzeBusy = false;

/**
 * POST /api/paid/analyze
 * Body: {
 *   ownDomain?: string,
 *   domains?: string[]|string,
 *   domain?: string,              // legacy single
 *   channels?: ('google'|'meta'|'tiktok')[],
 *   region?: string
 * }
 * Response: { ownDomain, domains, allDomains, region, fetchedAt, results, overlap, domain, keyword, channels }
 */
app.post('/api/paid/analyze', async (req, res) => {
  const ownDomain = normalizeDomain(req.body?.ownDomain || '');
  const domains = normalizeDomainList(req.body?.domains ?? req.body?.domain, 5);
  if (!ownDomain && !domains.length) {
    return res.status(400).json({
      error: 'Ungültige Domain. Eigene Domain und/oder Konkurrenz angeben (z.B. competitor.com).'
    });
  }

  const rawChannels = Array.isArray(req.body?.channels) ? req.body.channels : undefined;
  const region = typeof req.body?.region === 'string' ? req.body.region : 'DE';

  if (paidAnalyzeBusy) {
    return res.status(429).json({ error: 'Paid-Analyse läuft bereits. Bitte kurz warten.' });
  }

  paidAnalyzeBusy = true;
  const started = Date.now();
  try {
    console.log(
      `[paid] analyze start own=${ownDomain || '-'} domains=${domains.join(',') || '-'} channels=${(rawChannels || ['google', 'meta', 'tiktok']).join(',')}`
    );
    const result = await analyzePaidCompetitor({
      ownDomain,
      domains,
      domain: req.body?.domain,
      channels: rawChannels,
      region
    });
    console.log(`[paid] analyze done in ${Date.now() - started}ms domains=${(result.allDomains || []).join(',')}`);
    res.json(result);
  } catch (err) {
    const code = err?.code || '';
    console.error('[paid] analyze failed:', err?.message || err);
    if (code === 'chrome_unavailable') {
      return res.status(503).json({
        error: 'Kein lokaler Chrome/Chromium gefunden. Bitte Chrome installieren oder CHROME_PATH setzen.'
      });
    }
    if (code === 'invalid_domain') {
      return res.status(400).json({ error: 'Ungültige Domain.' });
    }
    res.status(500).json({ error: err?.message || 'Paid-Analyse fehlgeschlagen.' });
  } finally {
    paidAnalyzeBusy = false;
  }
});

/**
 * POST /api/paid/overlap — score own vs competitor ads from already-fetched results.
 * Body: { ownDomain, results }
 */
app.post('/api/paid/overlap', (req, res) => {
  const ownDomain = normalizeDomain(req.body?.ownDomain || '');
  if (!ownDomain) {
    return res.status(400).json({ error: 'ownDomain erforderlich.' });
  }
  if (!req.body?.results || typeof req.body.results !== 'object') {
    return res.status(400).json({ error: 'results-Objekt erforderlich.' });
  }
  try {
    const overlap = computeOverlap(ownDomain, req.body.results);
    res.json({ ownDomain, overlap });
  } catch (err) {
    console.error('[paid] overlap failed:', err?.message || err);
    res.status(500).json({ error: err?.message || 'Overlap fehlgeschlagen.' });
  }
});

/**
 * POST /api/paid/suggest-competitors
 * Body: { ownDomain, crawlId?, keywords?, region?, channels?, max? }
 * Response: { ownDomain, keywords, region, fetchedAt, suggestions, steps, warnings }
 * suggestions[]: { domain, score, count, sources, reason }
 */
app.post('/api/paid/suggest-competitors', async (req, res) => {
  const ownDomain = normalizeDomain(req.body?.ownDomain || '');
  if (!ownDomain) {
    return res.status(400).json({ error: 'ownDomain erforderlich (z.B. meine-firma.de).' });
  }

  const rawChannels = Array.isArray(req.body?.channels) ? req.body.channels : undefined;
  const region = typeof req.body?.region === 'string' ? req.body.region : 'DE';
  const keywords = Array.isArray(req.body?.keywords)
    ? req.body.keywords.map((k) => String(k || '').trim()).filter(Boolean).slice(0, 8)
    : undefined;
  const max = Number(req.body?.max);
  const crawlId = typeof req.body?.crawlId === 'string' ? req.body.crawlId.trim() : '';

  if (paidAnalyzeBusy) {
    return res.status(429).json({ error: 'Paid-Analyse läuft bereits. Bitte kurz warten.' });
  }

  paidAnalyzeBusy = true;
  const started = Date.now();
  try {
    let crawl = null;
    if (crawlId) {
      crawl = await loadCrawl(crawlId);
      if (!crawl) {
        return res.status(404).json({ error: 'Crawl nicht gefunden.' });
      }
    }
    console.log(
      `[paid] suggest start own=${ownDomain} crawl=${crawlId || '-'} keywords=${(keywords || []).join(',') || 'auto'}`
    );
    const result = await suggestPaidCompetitors({
      ownDomain,
      crawl,
      keywords,
      region,
      channels: rawChannels,
      max: Number.isFinite(max) && max > 0 ? Math.min(12, max) : undefined
    });
    console.log(
      `[paid] suggest done in ${Date.now() - started}ms hits=${result.suggestions?.length || 0} kw=${(result.keywords || []).join(',')}`
    );
    res.json(result);
  } catch (err) {
    const code = err?.code || '';
    console.error('[paid] suggest failed:', err?.message || err);
    if (code === 'chrome_unavailable') {
      return res.status(503).json({
        error: 'Kein lokaler Chrome/Chromium gefunden. Bitte Chrome installieren oder CHROME_PATH setzen.'
      });
    }
    if (code === 'invalid_domain') {
      return res.status(400).json({ error: 'Ungültige Domain.' });
    }
    res.status(500).json({ error: err?.message || 'Competitor-Vorschläge fehlgeschlagen.' });
  } finally {
    paidAnalyzeBusy = false;
  }
});

// Version-Endpunkt für Client-Auto-Reload: Tab merkt bei Server-Update,
// dass eine neue Version läuft, und lädt sich selbst neu (kein Cmd+R mehr nötig).
// Zusätzlich: npm-Registry-Metadaten (Publish-Datum, latest) für den Topbar-Tooltip.
import { readFileSync } from 'node:fs';
const PACKAGE_NAME = 'sitecheckultra';
const PKG_VERSION = (() => {
  try { return JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version; }
  catch { return '0.0.0'; }
})();
const SERVER_STARTED_AT = new Date().toISOString();
const NPM_CACHE_TTL_MS = 60 * 60 * 1000; // 1h – Hover/Polling soll npm nicht hämmern
/** @type {{ fetchedAt: number, payload: object } | null} */
let npmVersionCache = null;

/** SemVer a > b (nur Ziffern-Teile; Pre-Release ignoriert). */
function isNewerVersion(a, b) {
  const parse = (v) => String(v || '0').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const aa = parse(a);
  const bb = parse(b);
  const len = Math.max(aa.length, bb.length);
  for (let i = 0; i < len; i++) {
    const x = aa[i] || 0;
    const y = bb[i] || 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return false;
}

/**
 * Lädt Package-Metadaten von registry.npmjs.org (dist-tags + time[]).
 * Response: { dist-tags, time, versions? } oder { notFound: true }.
 */
function fetchNpmPackageMeta() {
  return new Promise((resolve, reject) => {
    const req = https.get(
      {
        hostname: 'registry.npmjs.org',
        path: `/${PACKAGE_NAME}`,
        headers: { Accept: 'application/json', 'User-Agent': `${PACKAGE_NAME}/${PKG_VERSION}` },
        timeout: 5000,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          if (res.statusCode === 404) {
            resolve({ notFound: true });
            return;
          }
          if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
            reject(new Error(`npm registry HTTP ${res.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(data));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('npm registry timeout'));
    });
  });
}

/**
 * Cached npm-Vergleich für die laufende PKG_VERSION.
 * Bei Offline/Fehler: Felder null, npmReachable false — UI bleibt nutzbar.
 */
async function getCachedNpmVersionInfo() {
  const now = Date.now();
  if (npmVersionCache && now - npmVersionCache.fetchedAt < NPM_CACHE_TTL_MS) {
    return npmVersionCache.payload;
  }

  const unavailable = {
    latest: null,
    isLatest: null,
    publishedAt: null,
    latestPublishedAt: null,
    onNpm: null,
    npmReachable: false,
  };

  try {
    const meta = await fetchNpmPackageMeta();
    if (meta?.notFound) {
      const payload = {
        latest: null,
        isLatest: null,
        publishedAt: null,
        latestPublishedAt: null,
        onNpm: false,
        npmReachable: true,
      };
      npmVersionCache = { fetchedAt: now, payload };
      return payload;
    }

    const time = meta?.time && typeof meta.time === 'object' ? meta.time : {};
    const latest = meta?.['dist-tags']?.latest || null;
    const publishedAt = time[PKG_VERSION] || null;
    const latestPublishedAt = latest && time[latest] ? time[latest] : null;
    const onNpm = Boolean(publishedAt);

    let isLatest = null;
    if (latest) {
      // Gleich oder lokal neuer als npm → als aktuellste behandeln
      isLatest = !isNewerVersion(latest, PKG_VERSION);
    }

    const payload = {
      latest,
      isLatest,
      publishedAt,
      latestPublishedAt,
      onNpm,
      npmReachable: true,
    };
    npmVersionCache = { fetchedAt: now, payload };
    return payload;
  } catch (err) {
    console.warn('[version] npm registry lookup failed:', err?.message || err);
    // Kurzer Negativ-Cache (5 min), damit fehlgeschlagene Lookups nicht bei jedem Poll erneut feuern
    npmVersionCache = { fetchedAt: now - (NPM_CACHE_TTL_MS - 5 * 60 * 1000), payload: unavailable };
    return unavailable;
  }
}

// Warm cache im Hintergrund (Tooltip beim ersten Hover möglichst fertig)
getCachedNpmVersionInfo().catch(() => {});

app.get('/api/version', async (_req, res) => {
  try {
    const npm = await getCachedNpmVersionInfo();
    res.json({
      version: PKG_VERSION,
      startedAt: SERVER_STARTED_AT,
      latest: npm.latest,
      isLatest: npm.isLatest,
      publishedAt: npm.publishedAt,
      latestPublishedAt: npm.latestPublishedAt,
      onNpm: npm.onNpm,
      npmReachable: npm.npmReachable,
    });
  } catch (err) {
    console.error('[version] endpoint error:', err?.message || err);
    res.json({
      version: PKG_VERSION,
      startedAt: SERVER_STARTED_AT,
      latest: null,
      isLatest: null,
      publishedAt: null,
      latestPublishedAt: null,
      onNpm: null,
      npmReachable: false,
    });
  }
});

// Settings (custom tracking rules)
app.get('/api/settings', async (_req, res) => {
  const settings = await loadSettings();
  res.json(settings);
});

app.put('/api/settings', async (req, res) => {
  try {
    const saved = await saveSettings(req.body || {});
    res.json(saved);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Login-Formular → Session-Cookies (RAM, TTL 2h; Passwort wird nicht gespeichert)
// Engeres Limit zusätzlich zum globalen API-Rate-Limit (Playwright ist teuer).
const sessionLoginAttempts = new Map();
app.post('/api/session/login', async (req, res) => {
  try {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    let bucket = sessionLoginAttempts.get(ip);
    if (!bucket || now > bucket.resetAt) {
      bucket = { count: 0, resetAt: now + 60 * 1000 };
      sessionLoginAttempts.set(ip, bucket);
    }
    bucket.count += 1;
    if (bucket.count > 10) {
      return res.status(429).json({ error: 'Zu viele Login-Versuche. Bitte kurz warten.' });
    }

    const loginUrl = String(req.body?.loginUrl || '').trim();
    const username = String(req.body?.username || '');
    const password = String(req.body?.password || '');
    const basicAuth = req.body?.basicAuth && typeof req.body.basicAuth === 'object'
      ? {
          username: String(req.body.basicAuth.username || '').slice(0, 320),
          password: String(req.body.basicAuth.password || '').slice(0, 320)
        }
      : null;
    const result = await startLoginSession({ loginUrl, username, password, basicAuth });
    res.json(result);
  } catch (err) {
    const status = Number(err?.status) || 400;
    console.error('[session-login]', err?.message || err);
    res.status(status).json({ error: err?.message || 'Login fehlgeschlagen.' });
  }
});

app.delete('/api/session/:id', (req, res) => {
  const id = String(req.params.id || '');
  if (!id || id.length > 128) return res.status(400).json({ error: 'Ungültige Session-ID.' });
  deleteSession(id);
  res.json({ ok: true });
});

// Redirect-Liste aus CSV / TXT / XLS / XLSX / PDF → Text für die Textarea
app.post('/api/redirects/parse-file', async (req, res) => {
  try {
    const filename = String(req.body?.filename || '').slice(0, 240);
    const contentBase64 = String(req.body?.contentBase64 || '');
    if (!filename || !contentBase64) {
      return res.status(400).json({ error: 'Datei fehlt.' });
    }
    let buffer;
    try {
      buffer = Buffer.from(contentBase64, 'base64');
    } catch {
      return res.status(400).json({ error: 'Datei konnte nicht gelesen werden.' });
    }
    if (!buffer.length) {
      return res.status(400).json({ error: 'Die Datei ist leer.' });
    }
    if (buffer.length > REDIRECT_IMPORT_MAX_BYTES) {
      return res.status(400).json({ error: 'Datei ist zu groß (max. 8 MB).' });
    }
    const text = await parseRedirectImportFile({ filename, buffer });
    res.json({ text, filename });
  } catch (err) {
    const status = Number(err?.status) || 400;
    console.error('[redirect-import]', err?.message || err);
    res.status(status).json({ error: err?.message || 'Datei konnte nicht gelesen werden.' });
  }
});

// List saved crawls
app.get('/api/crawls', async (_req, res) => {
  const crawls = await listCrawls();
  const withLiveProgress = crawls.map((crawl) => {
    const active = crawlManager.getActive(crawl.id);
    return active ? { ...crawl, progress: { ...active.crawl.progress } } : crawl;
  });
  res.json({ crawls: withLiveProgress });
});

// Start a new crawl (mit Input-Validierung)
app.post('/api/crawls', async (req, res) => {
  try {
    const { url, mode, renderMode, maxPages, concurrency } = req.body || {};
    
    // URL-Validierung
    if (!url || typeof url !== 'string' || url.trim().length === 0) {
      return res.status(400).json({ error: 'URL ist erforderlich.' });
    }
    
    if (url.length > 2048) {
      return res.status(400).json({ error: 'URL ist zu lang (max. 2048 Zeichen).' });
    }
    
    // Mode-Validierung
    if (mode && !['site', 'single', 'path'].includes(mode)) {
      return res.status(400).json({ error: 'Ungültiger Crawl-Modus.' });
    }

    if (req.body?.sessionId != null && typeof req.body.sessionId !== 'string') {
      return res.status(400).json({ error: 'Ungültige Session-ID.' });
    }
    if (typeof req.body?.sessionId === 'string' && req.body.sessionId.length > 128) {
      return res.status(400).json({ error: 'Session-ID zu lang.' });
    }
    if (req.body?.pageSpeedMode != null && !['all', 'sample'].includes(req.body.pageSpeedMode)) {
      return res.status(400).json({ error: 'Ungültiger PageSpeed-Modus.' });
    }
    if (req.body?.pageSpeedSampleSize != null && req.body.pageSpeedSampleSize !== '') {
      const n = Number(req.body.pageSpeedSampleSize);
      if (!Number.isFinite(n) || n < 0 || n > 50) {
        return res.status(400).json({ error: 'PageSpeed-Sample-Größe muss zwischen 0 und 50 liegen.' });
      }
    }
    
    // RenderMode-Validierung
    if (renderMode && !['auto', 'fast', 'js'].includes(renderMode)) {
      return res.status(400).json({ error: 'Ungültiger Render-Modus.' });
    }
    
    // MaxPages-Validierung
    if (maxPages !== undefined && maxPages !== null && maxPages !== '') {
      const max = Number(maxPages);
      if (isNaN(max) || max < 0 || max > 50000) {
        return res.status(400).json({ error: 'Max. Seiten muss zwischen 0 und 50000 liegen.' });
      }
    }
    
    // Concurrency-Validierung
    if (concurrency !== undefined && concurrency !== null && concurrency !== '' && concurrency !== 'auto') {
      const conc = Number(concurrency);
      if (isNaN(conc) || conc < 1 || conc > 250) {
        return res.status(400).json({ error: 'Concurrency muss zwischen 1 und 250 liegen.' });
      }
    }
    
    const crawl = await crawlManager.startCrawl(req.body || {});
    res.status(201).json({ crawl });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Crawl-ID-Validierung Middleware
function validateCrawlId(req, res, next) {
  const { id } = req.params;
  if (!id || typeof id !== 'string' || !/^crawl_\d+_[a-f0-9]+$/.test(id)) {
    return res.status(400).json({ error: 'Ungültige Crawl-ID.' });
  }
  next();
}

// Get full crawl details
app.get('/api/crawls/:id', validateCrawlId, async (req, res) => {
  const crawl = await crawlManager.getCrawl(req.params.id);
  if (!crawl) return res.status(404).json({ error: 'Crawl nicht gefunden.' });
  res.json({ crawl });
});

/**
 * Same-origin page preview for missing-alt images.
 * Re-fetches the crawled page HTML, injects <base href> + locator script.
 * Query: url (page URL), targetSrc (image src to find).
 * Auth: active-crawl credentials, or Authorization: Basic from the client (state.lastAuth).
 * Response: text/html preview document, or JSON error.
 */
app.get('/api/crawls/:id/pages/preview', validateCrawlId, async (req, res) => {
  try {
    const crawl = await crawlManager.getCrawl(req.params.id);
    if (!crawl) return res.status(404).json({ error: 'Crawl nicht gefunden.' });

    const active = crawlManager.getActive(req.params.id);
    const auth = resolvePreviewAuth(active?.auth || null, req.headers.authorization);

    const result = await createPagePreview({
      crawl,
      pageUrl: req.query.url,
      targetSrc: req.query.targetSrc,
      auth
    });

    if (!result.ok) {
      return res.status(result.status || 502).json({ error: result.error || 'Vorschau fehlgeschlagen.' });
    }

    // Allow embedding in our own UI iframe (global middleware sets DENY).
    res.removeHeader('X-Frame-Options');
    res.setHeader('Content-Security-Policy', "default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; frame-ancestors 'self'; img-src * data: blob:; media-src * data: blob:; font-src * data:; style-src * 'unsafe-inline'; script-src * 'unsafe-inline' 'unsafe-eval'");
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(result.html);
  } catch (err) {
    console.error('Page preview failed:', err?.message || err);
    res.status(500).json({ error: 'Seitenvorschau konnte nicht erzeugt werden.' });
  }
});

// Resolve favicon and site-logo fallback for legacy crawls.
// Response: { siteIcon: string|null, siteLogo: string|null } (absolute HTTP(S) asset URLs).
app.get('/api/crawls/:id/branding', validateCrawlId, async (req, res) => {
  try {
    const crawl = await crawlManager.getCrawl(req.params.id);
    if (!crawl) return res.status(404).json({ error: 'Crawl nicht gefunden.' });
    res.json(await discoverSiteAssets(crawl));
  } catch (err) {
    console.error('Branding fallback failed:', err.message);
    res.status(502).json({ error: 'Website-Branding konnte nicht geladen werden.' });
  }
});

// Live SSE stream for active crawl
app.get('/api/crawls/:id/stream', validateCrawlId, async (req, res) => {
  const { id } = req.params;
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const send = (data) => {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  const active = crawlManager.getActive(id);
  if (!active) {
    const saved = await crawlManager.getCrawl(id);
    send({
      type: 'done',
      status: saved?.status || 'completed',
      phase: saved?.phase || 'Fertig'
    });
    res.end();
    return;
  }

  send({
    type: 'snapshot',
    status: active.crawl.status,
    phase: active.crawl.phase,
    progress: active.crawl.progress,
    sitemapCount: active.crawl.sitemapCount
  });

  const unsubscribe = crawlManager.subscribe(id, (event) => {
    send(event);
    if (event.type === 'done') {
      res.end();
    }
  });

  req.on('close', () => {
    unsubscribe?.();
  });
});

// Stop active crawl
app.post('/api/crawls/:id/stop', validateCrawlId, async (req, res) => {
  const stopped = await crawlManager.stopCrawl(req.params.id);
  res.json({ ok: stopped });
});

// Delete crawl
app.delete('/api/crawls/:id', validateCrawlId, async (req, res) => {
  await crawlManager.stopCrawl(req.params.id);
  const deleted = await deleteCrawl(req.params.id);
  res.json({ ok: deleted });
});

// Save custom note on a crawled page
app.patch('/api/crawls/:id/note', async (req, res) => {
  const crawl = await crawlManager.getCrawl(req.params.id);
  if (!crawl) return res.status(404).json({ error: 'Crawl nicht gefunden.' });
  const { url, note } = req.body || {};
  const page = crawl.pages.find((p) => p.url === url);
  if (!page) return res.status(404).json({ error: 'Seite nicht gefunden.' });
  page.note = String(note || '').slice(0, 1000);
  await saveCrawl(crawl);
  res.json({ ok: true, note: page.note });
});

// Live progress for in-flight link / redirect checks (polled while POST is still open)
app.get('/api/crawls/:id/check-progress', validateCrawlId, (req, res) => {
  const type = String(req.query.type || '').toLowerCase();
  if (type !== 'links' && type !== 'redirects') {
    return res.status(400).json({ error: 'Query type=links|redirects erforderlich.' });
  }
  res.json({ progress: crawlManager.getCheckProgress(req.params.id, type) });
});

// Trigger link check
app.post('/api/crawls/:id/check-links', validateCrawlId, async (req, res) => {
  try {
    const { scope = 'all', auth = null } = req.body || {};
    const resolvedAuth = await crawlManager.resolveAuthAsync(req.params.id, auth);
    const result = await crawlManager.runLinkCheck(req.params.id, { scope, auth: resolvedAuth });
    res.json({ linkCheck: result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Trigger redirect check (pasted URLs, CSV rows, or old sitemap URL)
app.post('/api/crawls/:id/check-redirects', validateCrawlId, async (req, res) => {
  try {
    const { entries = [], oldSitemapUrl = '', auth = null } = req.body || {};
    const resolvedAuth = await crawlManager.resolveAuthAsync(req.params.id, auth);
    let allEntries = Array.isArray(entries) ? [...entries] : [];

    if (oldSitemapUrl && oldSitemapUrl.trim()) {
      crawlManager.setCheckProgress(req.params.id, 'redirects', {
        status: 'running',
        checked: 0,
        total: 0,
        phase: 'Lade alte Sitemap…',
        error: null
      });
      const smUrl = oldSitemapUrl.trim();
      const smOrigin = new URL(smUrl).origin;
      const discovered = await discoverSitemap(smOrigin, resolvedAuth, [smUrl], 3000);
      for (const u of discovered.sitemapMap.keys()) {
        allEntries.push({ oldUrl: u });
      }
    }

    if (allEntries.length === 0) {
      return res.status(400).json({ error: 'Keine URLs zum Prüfen angegeben.' });
    }

    const results = await crawlManager.runRedirectCheck(req.params.id, {
      entries: allEntries,
      auth: resolvedAuth
    });
    res.json({ redirectChecks: results });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

function parseExportColumns(queryCols) {
  if (queryCols === undefined || queryCols === null || queryCols === '') return undefined;
  const raw = Array.isArray(queryCols) ? queryCols.join(',') : String(queryCols);
  const ids = raw.split(',').map((s) => s.trim()).filter(Boolean);
  return ids.length > 0 ? ids : undefined;
}

// CSV Export (UTF-8 BOM + Semicolon for seamless German Excel compatibility, dynamic H1..HN columns)
app.get('/api/crawls/:id/export.csv', validateCrawlId, async (req, res) => {
  const crawl = await crawlManager.getCrawl(req.params.id);
  if (!crawl) return res.status(404).send('Crawl nicht gefunden');

  const type = String(req.query.type || 'pages');
  const columns = parseExportColumns(req.query.cols);
  const csv = buildCsvContent(crawl, type, columns ? { columns } : {});
  const hostSlug = new URL(crawl.origin).host.replace(/[^a-zA-Z0-9.-]/g, '_');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="site-checker-${type}-${hostSlug}.csv"`);
  res.send(csv);
});

// Excel (.xlsx) Export — native styled workbook with dynamic H1..HN columns & multi-sheet support
const handleExcelExport = async (req, res) => {
  try {
    const crawl = await crawlManager.getCrawl(req.params.id);
    if (!crawl) return res.status(404).send('Crawl nicht gefunden');

    const type = String(req.query.type || 'all');
    const columns = parseExportColumns(req.query.cols);
    const buffer = await buildExcelBuffer(crawl, type, columns ? { columns } : {});
    const hostSlug = new URL(crawl.origin).host.replace(/[^a-zA-Z0-9.-]/g, '_');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="site-checker-${type}-${hostSlug}.xlsx"`);
    res.send(buffer);
  } catch (err) {
    res.status(500).send(`Excel-Export Fehler: ${err.message}`);
  }
};
app.get('/api/crawls/:id/export.xlsx', validateCrawlId, handleExcelExport);
app.get('/api/crawls/:id/export.xls', validateCrawlId, handleExcelExport);

// Printable / Downloadable HTML Audit Report (SEO, AEO, Hygiene, Tech + Reasons)
app.get('/api/crawls/:id/report.html', validateCrawlId, async (req, res) => {
  const crawl = await crawlManager.getCrawl(req.params.id);
  if (!crawl) return res.status(404).send('Crawl nicht gefunden');
  const html = buildHtmlAuditReport(crawl);
  const hostSlug = new URL(crawl.origin).host.replace(/[^a-zA-Z0-9.-]/g, '_');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', `attachment; filename="site-checker-audit-report-${hostSlug}.html"`);
  }
  res.send(html);
});

const server = app.listen(PORT, '127.0.0.1', async () => {
  console.log(`Site Check Ultra läuft auf http://localhost:${PORT}`);
  console.log(`Node.js ${process.version} | Umgebung: ${process.env.NODE_ENV || 'development'}`);

  // Auto-Browser: npm start (direkt ausgeführt, ohne CLI-Wrapper) öffnet die UI selbst.
  // SCU_NO_BROWSER=1 deaktiviert das (z. B. für Headless-Setup oder Tests).
  if (process.env.SCU_NO_BROWSER !== '1') {
    const url = `http://localhost:${PORT}`;
    const cmd = process.platform === 'darwin' ? 'open'
      : process.platform === 'win32' ? 'start ""'
        : 'xdg-open';
    import('node:child_process').then(({ exec }) => {
      exec(`${cmd} "${url}"`, (err) => {
        if (err) console.log(`[startup] Browser konnte nicht geöffnet werden — manuell: ${url}`);
        else console.log(`[startup] Browser geöffnet: ${url}`);
      });
    });
  }

  // Resilienz: Crawls, die beim letzten Server-Neustart liefen, werden NICHT
  // verworfen. Nach kurzer Wartezeit (Server-Ready + Debounce) werden sie
  // automatisch fortgesetzt — bereits geladene Seiten bleiben erhalten.
  try {
    const orphans = (await listCrawls()).filter((c) => c.status === 'running');
    if (orphans.length > 0) {
      console.log(`[startup] ${orphans.length} unterbrochene Crawl(s) werden in 8s fortgesetzt…`);
      for (const c of orphans) {
        const resumed = await crawlManager.resumeCrawl(c.id, { delayMs: 8000 });
        if (!resumed) console.log(`[startup] Crawl ${c.id} konnte nicht fortgesetzt werden (Passwortschutz oder bereits aktiv).`);
      }
    }
  } catch (err) {
    console.error('[startup] Resume-Check fehlgeschlagen:', err?.message || err);
  }
});

// Graceful Shutdown
let isShuttingDown = false;

async function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  
  console.log(`\n${signal} empfangen. Beende Server...`);
  
  try {
    await crawlManager.shutdown();
    server.close(() => {
      console.log('Server beendet.');
      process.exit(0);
    });
    
    // Force-Exit nach 10 Sekunden
    setTimeout(() => {
      console.error('Shutdown-Timeout. Erzwinge Exit.');
      process.exit(1);
    }, 10000);
  } catch (err) {
    console.error('Fehler beim Shutdown:', err.message);
    process.exit(1);
  }
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
