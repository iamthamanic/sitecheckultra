import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { fetchWithRedirects, traceRedirectsLite } from './analyzer.js';
import { formatNetworkError, isTimeoutErrorMessage } from './crawl-error.js';
import { closeHttpPool, fastFetch } from './http-client.js';
import { JsRenderer } from './renderer.js';
import { ensureCrawlScores, scorePage, summarizeCrawlAudit } from './scorer.js';
import {
  buildAuthHeaders,
  canonicalCompareKey,
  discoverSitemap,
  fetchRobotsTxt,
  isLikelyPageUrl,
  normalizeUrl
} from './sitemap.js';
import {
  measurePageSpeed,
  openPageSpeedBrowser,
  pickPageSpeedSamples,
  pickPageSpeedTargets
} from './pagespeed.js';
import { createImageSizeCache, summarizePageImages } from './image-sizes.js';
import { getSession } from './session-login.js';
import { loadCrawl, loadSettings, saveCrawl } from './store.js';
import { parsePool } from './worker-pool.js';

/** Path-Scope: /kundenportal matched /kundenportal und /kundenportal/…, nicht /kundenportal-alt */
export function pathMatchesPrefix(pathname, prefix) {
  const path = String(pathname || '');
  const base = String(prefix || '').replace(/\/+$/, '') || '/';
  if (base === '/') return true;
  return path === base || path.startsWith(`${base}/`);
}

function createId(prefix = 'crawl') {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

export function buildScriptsSummary(pages = [], trackerRules = []) {
  const htmlPages = pages.filter((p) => p.status >= 200 && p.status < 400 && !p.error);
  const totalPages = htmlPages.length;

  const trackerStats = trackerRules.map((rule) => {
    let foundOn = 0;
    const missingPaths = [];
    for (let i = 0; i < htmlPages.length; i++) {
      const p = htmlPages[i];
      if (p.tracking?.detectedIds?.includes(rule.id)) {
        foundOn += 1;
      } else if (missingPaths.length < 100) {
        missingPaths.push(p.path);
      }
    }
    return {
      id: rule.id,
      badge: rule.badge,
      icon: rule.icon || null,
      name: rule.name,
      patterns: rule.patterns,
      foundOn,
      totalPages,
      coverage: totalPages > 0 ? Math.round((foundOn / totalPages) * 100) : 0,
      missingPaths
    };
  });

  /* Automatic tool coverage across pages (Wappalyzer fingerprints) */
  const toolStatsMap = new Map();
  for (let i = 0; i < htmlPages.length; i++) {
    const tools = htmlPages[i].tracking?.tools || [];
    for (const tool of tools) {
      let entry = toolStatsMap.get(tool.name);
      if (!entry) {
        entry = { name: tool.name, category: tool.category, icon: tool.icon, foundOn: 0, missingPaths: [] };
        toolStatsMap.set(tool.name, entry);
      }
      entry.foundOn += 1;
    }
  }
  const autoTools = [...toolStatsMap.values()]
    .map((t) => ({
      ...t,
      totalPages,
      coverage: totalPages > 0 ? Math.round((t.foundOn / totalPages) * 100) : 0,
      missingPaths: []
    }))
    .sort((a, b) => b.foundOn - a.foundOn)
    .slice(0, 60);

  const scriptMap = new Map();
  for (let i = 0; i < htmlPages.length; i++) {
    const p = htmlPages[i];
    const scripts = p.externalScripts || [];
    for (let j = 0; j < scripts.length; j++) {
      const src = scripts[j];
      let entry = scriptMap.get(src);
      if (!entry) {
        let host = '';
        try { host = new URL(src).host; } catch { host = 'inline/relative'; }
        entry = { src, host, count: 0, samplePages: [] };
        scriptMap.set(src, entry);
      }
      entry.count += 1;
      if (entry.samplePages.length < 5) entry.samplePages.push(p.path);
    }
  }

  const externalScripts = [...scriptMap.values()].sort((a, b) => b.count - a.count);

  return {
    totalHtmlPages: totalPages,
    trackers: trackerStats,
    autoTools,
    detectedTrackerCount: trackerStats.filter((t) => t.foundOn > 0).length,
    configuredTrackerCount: trackerStats.length,
    externalScripts
  };
}

class CrawlManager {
  constructor() {
    this.activeCrawls = new Map(); // id -> { crawl, emitter, stopRequested, renderer, auth }
    // In-flight link/redirect checks (survives completed crawls; polled by UI for progress bars)
    this.checkJobs = new Map(); // `${type}:${crawlId}` -> { type, status, checked, total, phase, error, updatedAt }
  }

  getActive(id) {
    return this.activeCrawls.get(id) || null;
  }

  /** Client-Auth + aktive Crawl-Session (Cookies) mergen – Cookies bleiben serverseitig. */
  resolveAuth(crawlId, clientAuth = null) {
    const activeState = this.getActive(crawlId);
    const active = activeState?.auth || null;
    let crawlSessionId = activeState?.crawl?.sessionId || null;
    if (!crawlSessionId) {
      // Disk-Crawl (nach Cleanup) kann sessionId noch tragen
      const disk = this.activeCrawls.get(crawlId)?.crawl;
      crawlSessionId = disk?.sessionId || null;
    }
    const session = crawlSessionId ? getSession(crawlSessionId) : null;
    const basic = clientAuth && (clientAuth.username || clientAuth.password)
      ? { username: String(clientAuth.username || ''), password: String(clientAuth.password || '') }
      : null;
    const cookie = active?.cookie || session?.cookieHeader || clientAuth?.cookie || '';
    if (!basic && !cookie) return active || (session ? { cookie: session.cookieHeader } : null);
    return {
      ...(basic || (active?.username || active?.password
        ? { username: active.username || '', password: active.password || '' }
        : {})),
      ...(cookie ? { cookie } : {})
    };
  }

  async resolveAuthAsync(crawlId, clientAuth = null) {
    const synced = this.resolveAuth(crawlId, clientAuth);
    if (synced?.cookie) return synced;
    try {
      const crawl = await this.getCrawl(crawlId);
      if (crawl?.sessionId) {
        const session = getSession(crawl.sessionId);
        if (session?.cookieHeader) {
          return {
            ...(synced || {}),
            cookie: session.cookieHeader
          };
        }
      }
    } catch {
      /* ignore */
    }
    return synced;
  }

  #checkJobKey(crawlId, type) {
    return `${type}:${crawlId}`;
  }

  getCheckProgress(crawlId, type) {
    const job = this.checkJobs.get(this.#checkJobKey(crawlId, type));
    if (!job) return { status: 'idle', type, checked: 0, total: 0, phase: '', error: null };
    return { ...job };
  }

  /** Public setter for early phases (e.g. sitemap load before runRedirectCheck). */
  setCheckProgress(crawlId, type, patch) {
    return this.#setCheckProgress(crawlId, type, patch);
  }

  #setCheckProgress(crawlId, type, patch) {
    const key = this.#checkJobKey(crawlId, type);
    const prev = this.checkJobs.get(key) || {
      type,
      status: 'idle',
      checked: 0,
      total: 0,
      phase: '',
      error: null
    };
    const next = { ...prev, ...patch, type, updatedAt: Date.now() };
    this.checkJobs.set(key, next);
    return next;
  }

  async getCrawl(id) {
    const active = this.activeCrawls.get(id);
    if (active) {
      active.crawl.auditSummary = summarizeCrawlAudit(active.crawl);
      return active.crawl;
    }
    const saved = await loadCrawl(id);
    if (saved && saved.status === 'running') {
      saved.status = 'stopped';
      saved.phase = `Unterbrochen (${saved.pages?.length || 0} Seiten gespeichert)`;
      await saveCrawl(saved).catch(() => {});
    }
    if (saved) ensureCrawlScores(saved);
    return saved;
  }

  subscribe(id, listener) {
    const active = this.activeCrawls.get(id);
    if (!active) return null;
    active.emitter.on('event', listener);
    return () => active.emitter.off('event', listener);
  }

  emit(id, payload) {
    const active = this.activeCrawls.get(id);
    if (active) active.emitter.emit('event', payload);
  }

  async startCrawl(options) {
    let rawUrl = String(options.url || '').trim();
    if (!rawUrl) throw new Error('Bitte eine gültige URL angeben.');
    if (!/^https?:\/\//i.test(rawUrl)) rawUrl = `https://${rawUrl}`;

    const normalizedStart = normalizeUrl(rawUrl);
    if (!normalizedStart) throw new Error('Die angegebene URL ist ungültig.');

    const startObj = new URL(normalizedStart);
    const origin = startObj.origin;
    const mode = ['single', 'path'].includes(options.mode) ? options.mode : 'site';
    const pathPrefix = mode === 'path'
      ? (startObj.pathname.replace(/\/+$/, '') || '/')
      : null;
    const renderMode = ['fast', 'js', 'auto'].includes(options.renderMode) ? options.renderMode : 'auto';
    const rawMax = options.maxPages;
    const isUnlimited = rawMax === undefined || rawMax === null || rawMax === '' || rawMax === 'all' || Number(rawMax) === 0;
    const maxPages = isUnlimited ? 0 : Math.max(Number(rawMax) || 0, 1);
    const useSitemap = options.useSitemap !== false;
    const followLinks = options.followLinks !== false;
    const pageSpeedMode = options.pageSpeedMode === 'sample' ? 'sample' : 'all';
    const pageSpeedSampleSize = Math.min(
      50,
      Math.max(1, Number(options.pageSpeedSampleSize) || 10)
    );
    const basicAuth = options.auth && (options.auth.username || options.auth.password)
      ? { username: String(options.auth.username || ''), password: String(options.auth.password || '') }
      : null;
    const session = options.sessionId ? getSession(options.sessionId) : null;
    if (options.sessionId && !session) {
      throw new Error('Login-Session abgelaufen oder ungültig. Bitte Session erneut starten.');
    }
    const auth = {
      ...(basicAuth || {}),
      ...(session?.cookieHeader ? { cookie: session.cookieHeader } : {})
    };
    const hasAuth = Boolean(basicAuth || session);

    const rawConcurrency = options.concurrency;
    const isAutoSpeed = rawConcurrency === undefined || rawConcurrency === null || rawConcurrency === '' || rawConcurrency === 'auto' || Number(rawConcurrency) === 0;
    const maxCap = renderMode === 'js' ? 8 : 250;
    const concurrency = isAutoSpeed
      ? maxCap
      : Math.min(Math.max(Number(rawConcurrency) || 48, 1), renderMode === 'js' ? 10 : 250);

    const settings = await loadSettings();
    const trackerRules = settings.trackers;

    // Warm up multi-core HTML parser worker pool immediately
    parsePool.ensureStarted();

    const id = createId('crawl');
    const crawl = {
      id,
      startUrl: normalizedStart,
      origin,
      mode,
      pathPrefix,
      renderMode,
      maxPages,
      concurrency: isAutoSpeed ? 'auto' : concurrency,
      speedMode: isAutoSpeed ? 'auto' : 'manual',
      useSitemap,
      followLinks,
      pageSpeedMode,
      pageSpeedSampleSize,
      hasAuth,
      hasSession: Boolean(session),
      sessionId: session?.id || null,
      trackerRules,
      status: 'running',
      phase: 'Initialisiere Turbo-Crawler…',
      createdAt: new Date().toISOString(),
      finishedAt: null,
      sitemapCount: 0,
      siteIcon: null,
      siteLogo: null,
      sitemapsFound: [],
      robotsTxtStatus: null,
      robotsDisallowCount: 0,
      progress: {
        crawled: 0,
        queued: 1,
        currentUrl: normalizedStart,
        jsRenderedCount: 0,
        pagesPerSec: 0,
        elapsedSec: 0,
        concurrency
      },
      pages: [],
      scriptsSummary: buildScriptsSummary([], trackerRules),
      linkCheck: {
        status: 'idle',
        checkedAt: null,
        total: 0,
        checked: 0,
        brokenCount: 0,
        results: []
      },
      redirectChecks: []
    };

    const emitter = new EventEmitter();
    emitter.setMaxListeners(50);

    const renderer = new JsRenderer(basicAuth);
    if (session?.cookies?.length) renderer.setCookies(session.cookies);
    const state = {
      crawl,
      emitter,
      stopRequested: false,
      renderer,
      auth: hasAuth ? auth : null,
      sessionCookies: session?.cookies || null
    };
    this.activeCrawls.set(id, state);
    await saveCrawl(crawl);

    this.#runCrawlLoop(state).catch(async (err) => {
      crawl.status = 'error';
      crawl.phase = `Fehler: ${err.message}`;
      crawl.finishedAt = new Date().toISOString();
      await state.renderer.close();
      await saveCrawl(crawl);
      this.emit(id, { type: 'done', status: crawl.status, phase: crawl.phase });
    });

    return crawl;
  }

  /**
   * Setzt einen durch Neustart unterbrochenen Crawl fort (Status 'running' auf Disk).
   * Bereits geladene Seiten bleiben erhalten; nur noch nicht gecrawlte URLs
   * (interne Links + Sitemap) werden erneut in die Queue gestellt.
   * Crawl mit Passwortschutz können nicht fortgesetzt werden (keine Credentials
   * auf Disk) – sie werden sauber als 'stopped' markiert.
   */
  async resumeCrawl(id, { delayMs = 0 } = {}) {
    const saved = await loadCrawl(id);
    if (!saved || saved.status !== 'running') return false;
    if (this.activeCrawls.has(id)) return false;

    if (saved.hasAuth) {
      saved.status = 'stopped';
      saved.phase = `Unterbrochen nach ${saved.pages?.length || 0} Seiten (Passwortschutz-Crawl – bitte neu starten)`;
      saved.finishedAt = new Date().toISOString();
      await saveCrawl(saved).catch(() => {});
      return false;
    }

    const start = async () => {
      try {
        saved.phase = 'Wird fortgesetzt…';
        const state = {
          crawl: saved,
          emitter: new EventEmitter(),
          stopRequested: false,
          renderer: new JsRenderer(null),
          auth: null
        };
        state.emitter.setMaxListeners(50);
        this.activeCrawls.set(id, state);
        await saveCrawl(saved);
        await this.#runCrawlLoop(state, { resume: true });
      } catch (err) {
        saved.status = 'error';
        saved.phase = `Fehler beim Fortsetzen: ${err.message}`;
        saved.finishedAt = new Date().toISOString();
        await saveCrawl(saved).catch(() => {});
        this.activeCrawls.delete(id);
        this.emit(id, { type: 'done', status: saved.status, phase: saved.phase });
      }
    };

    if (delayMs > 0) setTimeout(() => { void start(); }, delayMs);
    else void start();
    return true;
  }

  async stopCrawl(id) {
    const state = this.activeCrawls.get(id);
    if (!state) return false;
    state.stopRequested = true;
    state.crawl.phase = 'Wird gestoppt…';
    this.emit(id, { type: 'progress', phase: state.crawl.phase, progress: state.crawl.progress });
    return true;
  }

  async #runCrawlLoop(state, { resume = false } = {}) {
    const { crawl, auth, renderer } = state;
    const { id, mode, renderMode, maxPages, concurrency, useSitemap, followLinks, trackerRules } = crawl;
    const crawlStartedAt = Date.now();

    // Resume: bereits gespeicherte Seiten behalten, Startzeit zurücksetzen
    if (resume && Array.isArray(crawl.pages) && crawl.pages.length) {
      crawl.progress.crawled = crawl.pages.length;
      crawl.phase = `Setze Crawl fort (${crawl.pages.length} Seiten bereits geladen)…`;
      this.emit(id, { type: 'progress', phase: crawl.phase, progress: crawl.progress });
    }

    let robotsInfo = null;
    let sitemapInfo = null;

    // Step 0: Resolve canonical origin if startUrl redirects (non-www -> www or http -> https)
    crawl.phase = resume ? 'Wird fortgesetzt – prüfe Start-URL…' : 'Prüfe Start-URL & Domain…';
    this.emit(id, { type: 'progress', phase: crawl.phase, progress: crawl.progress });
    try {
      const probe = await fetchWithRedirects(crawl.startUrl, auth, 10000);
      if (!probe.error && probe.finalUrl) {
        const finalOrigin = new URL(probe.finalUrl).origin;
        if (finalOrigin !== crawl.origin) {
          crawl.origin = finalOrigin;
          crawl.startUrl = normalizeUrl(probe.finalUrl) || crawl.startUrl;
        }
      }
    } catch {
      // keep original origin
    }

    const origin = crawl.origin;

    // Step 1: robots.txt & parallel sitemap discovery
    crawl.phase = 'Lese robots.txt & Sitemap (parallel)…';
    this.emit(id, { type: 'progress', phase: crawl.phase, progress: crawl.progress });

    robotsInfo = await fetchRobotsTxt(origin, auth);
    crawl.robotsTxtStatus = robotsInfo.status;
    crawl.robotsDisallowCount = robotsInfo.disallowRules.length;

    const hasPageLimit = Number.isFinite(maxPages) && maxPages > 0;

    if (useSitemap) {
      sitemapInfo = await discoverSitemap(origin, auth, robotsInfo.sitemaps, hasPageLimit ? Math.max(maxPages * 2, 10000) : 0);
      crawl.sitemapCount = sitemapInfo.sitemapMap.size;
      crawl.sitemapsFound = sitemapInfo.sitemapsFound;
    }

    // Step 2: Queue with O(1) dedup + instant worker wake-up
    const seen = new Set();
    const queue = [];
    let cursor = 0;
    let inFlight = 0;
    const waiters = [];

    const wakeWorkers = () => {
      while (waiters.length > 0 && cursor < queue.length) {
        const resolve = waiters.shift();
        resolve();
      }
    };

    const pathPrefix = crawl.pathPrefix;
    // Must be defined before resume re-enqueue — `const` is TDZ until init.
    const enqueue = (urlStr) => {
      if (hasPageLimit && seen.size >= maxPages) return false;
      const norm = normalizeUrl(urlStr);
      if (!norm) return false;
      if (!isLikelyPageUrl(norm)) return false;
      if (!norm.startsWith(origin) || (norm.length > origin.length && norm[origin.length] !== '/' && norm[origin.length] !== '?')) {
        return false;
      }
      if (mode === 'path' && pathPrefix) {
        try {
          if (!pathMatchesPrefix(new URL(norm).pathname, pathPrefix)) return false;
        } catch {
          return false;
        }
      }
      if (seen.has(norm)) return false;
      seen.add(norm);
      queue.push(norm);
      wakeWorkers();
      return true;
    };

    // Resume: bereits geladene Seiten als 'seen' seeden (Dedup) und deren
    // interne Links erneut einreihen, damit nach dem Neustart nichts fehlt.
    if (resume) {
      for (const p of crawl.pages || []) {
        const norm = normalizeUrl(p.finalUrl || p.url);
        if (norm) seen.add(norm);
      }
      for (const p of crawl.pages || []) {
        if (hasPageLimit && seen.size >= maxPages) break;
        for (const l of p.internalLinks || []) enqueue(l.url);
      }
    }

    enqueue(crawl.startUrl);

    if ((mode === 'site' || mode === 'path') && sitemapInfo) {
      for (const smUrl of sitemapInfo.sitemapMap.keys()) {
        if (hasPageLimit && seen.size >= maxPages) break;
        enqueue(smUrl);
      }
    }

    // Resume-De-Dup: Da 'seen' beim Resume bereits gefüllt ist, ist der Start-URL-Enqueue
    // ein Noop für bereits geladene Seiten — nur Queue-Einrückung anpassen.
    if (resume) {
      crawl.progress.queued = Math.max(0, queue.length - cursor);
    }

    const isAutoSpeed = crawl.speedMode === 'auto' || concurrency === 'auto';
    const numericMax = isAutoSpeed ? (renderMode === 'js' ? 8 : 250) : Math.max(1, Number(concurrency) || 48);
    const maxWorkers = mode === 'single' ? 1 : numericMax;
    // Smart Auto-Speed v2 (TCP Slow-Start + Latency-Aware AIMD):
    // - Starts at 20x parallel, doubles exponentially (20 -> 40 -> 80 -> 160 -> 250) on fast HTTP/2 servers in <1s!
    // - Learns an exact ceiling if any server throttles / times out / spikes latency so small servers never drop pages!
    let activeLimit = mode === 'single' ? 1 : Math.min(maxWorkers, renderMode === 'js' ? 4 : (isAutoSpeed ? 20 : 24));
    let learnedCeiling = maxWorkers;
    let inSlowStart = isAutoSpeed;
    let consecutiveOk = 0;
    let totalRetries = 0;
    let backoffUntil = 0;
    const recentLatencies = [];

    crawl.progress.queued = Math.max(0, queue.length - cursor);
    crawl.progress.activeConcurrency = activeLimit;
    crawl.phase = mode === 'single'
      ? 'Analysiere Einzel-URL…'
      : isAutoSpeed
        ? `Auto-Speed (${activeLimit}× parallel · ${parsePool.size} CPU-Worker)…`
        : `Turbo-Crawl (${activeLimit}×/${maxWorkers}× · ${parsePool.size} CPU-Worker)…`;
    this.emit(id, {
      type: 'progress',
      phase: crawl.phase,
      progress: crawl.progress,
      sitemapCount: crawl.sitemapCount,
      sitemapsFound: crawl.sitemapsFound
    });

    // Batched SSE streaming (flushes every 250ms instead of per-page flood)
    let pendingSsePages = [];
    const recentTimestamps = [];
    let lastSaveAt = Date.now();
    let savingNow = false;
    // Shared across pages so the same CDN asset is only probed once per crawl
    const imageSizeCache = createImageSizeCache();
    crawl.progress.imageProbeCount = crawl.progress.imageProbeCount || 0;

    const computeTelemetry = () => {
      const now = Date.now();
      while (recentTimestamps.length > 0 && now - recentTimestamps[0] > 3000) {
        recentTimestamps.shift();
      }
      const elapsedSec = Math.max(0.1, (now - crawlStartedAt) / 1000);
      const rollingRate = recentTimestamps.length / Math.min(3, elapsedSec);
      crawl.progress.pagesPerSec = Math.round(rollingRate * 10) / 10;
      crawl.progress.elapsedSec = Math.round(elapsedSec);
      crawl.progress.queued = Math.max(0, queue.length - cursor);
      crawl.progress.crawled = crawl.pages.length;
      crawl.progress.activeConcurrency = activeLimit;
      crawl.progress.retries = totalRetries;
    };

    const flushSse = () => {
      computeTelemetry();
      if (pendingSsePages.length > 0) {
        const batch = pendingSsePages;
        pendingSsePages = [];
        this.emit(id, {
          type: 'pages_batch',
          pages: batch,
          progress: { ...crawl.progress }
        });
      } else {
        this.emit(id, {
          type: 'progress',
          phase: crawl.phase,
          progress: { ...crawl.progress }
        });
      }
    };

    const sseTimer = setInterval(flushSse, 250);

    const onServerOverload = (retryAfterSec = 0) => {
      consecutiveOk = 0;
      inSlowStart = false;
      const prev = activeLimit;
      if (prev > 4) {
        learnedCeiling = Math.max(4, Math.min(learnedCeiling, Math.floor(prev * 0.75)));
      }
      activeLimit = Math.max(3, Math.floor(prev / 2));
      const pauseMs = Math.min(Math.max(retryAfterSec * 1000, 450), 2500);
      backoffUntil = Math.max(backoffUntil, Date.now() + pauseMs);
      if (activeLimit !== prev) {
        crawl.phase = isAutoSpeed
          ? `Auto-Speed angepasst auf ${activeLimit}× (Server-Limit erkannt)…`
          : `Server bremst – auto-gedrosselt auf ${activeLimit}×…`;
      }
    };

    const onServerHealthy = (responseTimeMs = 0) => {
      recentLatencies.push(responseTimeMs);
      if (recentLatencies.length > 20) recentLatencies.shift();
      const avgLatency = recentLatencies.reduce((a, b) => a + b, 0) / recentLatencies.length;

      if (isAutoSpeed && avgLatency > 2200 && activeLimit > 8) {
        consecutiveOk = 0;
        inSlowStart = false;
        activeLimit = Math.max(6, Math.floor(activeLimit * 0.85));
        crawl.phase = `Auto-Speed (${activeLimit}× optimal · Ø ${Math.round(avgLatency)}ms)…`;
        return;
      }

      consecutiveOk += 1;
      const rampThreshold = inSlowStart ? 6 : 10;
      if (activeLimit < learnedCeiling && consecutiveOk >= rampThreshold) {
        consecutiveOk = 0;
        if (inSlowStart && avgLatency < 400) {
          // Exponential Slow-Start: 20 -> 40 -> 80 -> 160 -> 250 within fractions of a second!
          activeLimit = Math.min(learnedCeiling, activeLimit * 2);
        } else {
          const step = avgLatency < 250 ? 20 : avgLatency < 700 ? 8 : 3;
          activeLimit = Math.min(learnedCeiling, activeLimit + step);
        }
        crawl.phase = isAutoSpeed
          ? `Auto-Speed (${activeLimit}× HTTP/2 · ${parsePool.size} CPU-Worker)…`
          : `Turbo-Crawl (${activeLimit}× HTTP/2 · ${parsePool.size} CPU-Worker)…`;
        wakeWorkers();
      }
    };

    const isTransientFailure = (fetched) =>
      fetched.finalStatus === 429 ||
      fetched.finalStatus === 503 ||
      fetched.finalStatus === 502 ||
      isTimeoutErrorMessage(fetched.error) ||
      (fetched.finalStatus === 0 && fetched.error);

    const processOne = async (targetUrl) => {
      if (state.stopRequested) return;

      let fetched = null;
      const maxAttempts = 3;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (state.stopRequested) return;
        const waitMs = backoffUntil - Date.now();
        if (waitMs > 0) {
          await new Promise((r) => setTimeout(r, waitMs));
        }

        crawl.progress.currentUrl = targetUrl;
        // Attempt 1: 25s · Attempt 2: 30s · Attempt 3: 35s — slow hosts get a real chance
        fetched = await fetchWithRedirects(targetUrl, auth, 20000 + attempt * 5000);

        if (isTransientFailure(fetched) && attempt < maxAttempts && !state.stopRequested) {
          totalRetries += 1;
          const retrySec = Number(fetched.headers?.['retry-after']) || 0;
          onServerOverload(retrySec);
          const attemptDelay = Math.min(400 * attempt + Math.random() * 300, 2500);
          await new Promise((r) => setTimeout(r, attemptDelay));
          continue;
        }
        break;
      }

      if (isTransientFailure(fetched)) {
        onServerOverload(0);
      } else if (fetched.finalStatus >= 200 && fetched.finalStatus < 400) {
        onServerHealthy(fetched.responseTimeMs);
      }

      const sitemapEntry = sitemapInfo
        ? (sitemapInfo.lookup(fetched.initialUrl) || sitemapInfo.lookup(fetched.finalUrl))
        : null;
      let initialPath = '/';
      try { initialPath = new URL(fetched.initialUrl).pathname; } catch { /* ignore */ }
      const robotsDisallowRule = robotsInfo?.matchDisallow ? robotsInfo.matchDisallow(initialPath) : null;
      const blockedByRobotsTxt = Boolean(robotsDisallowRule);
      const robotsTxtStatus = robotsInfo?.status ?? null;

      let renderedWithJs = false;
      const isHtmlOk =
        !fetched.error &&
        fetched.finalStatus >= 200 &&
        fetched.finalStatus < 300 &&
        (fetched.contentType.includes('text/html') || fetched.contentType === '');

      if (renderMode === 'js' && isHtmlOk && renderer.isAvailable() && !state.stopRequested) {
        try {
          const rendered = await renderer.render(fetched.finalUrl);
          fetched = {
            ...fetched,
            html: rendered.html,
            finalUrl: rendered.finalUrl || fetched.finalUrl,
            responseTimeMs: rendered.responseTimeMs
          };
          renderedWithJs = true;
          crawl.progress.jsRenderedCount += 1;
        } catch {
          // keep HTTP HTML fallback
        }
      }

      // Offload Cheerio HTML parsing to multi-core worker_threads pool!
      const checkSpa = renderMode === 'auto' && isHtmlOk && !renderedWithJs && renderer.isAvailable();
      let { pageData, shouldRenderJs } = await parsePool.analyze({
        ...fetched,
        origin,
        sitemapEntry,
        blockedByRobotsTxt,
        robotsTxtStatus,
        robotsDisallowRule,
        trackersConfig: trackerRules,
        renderedWithJs
      }, checkSpa);

      // Auto-JS fallback ONLY when initial parsed page actually lacks content/H1 on a SPA shell
      if (shouldRenderJs && !state.stopRequested) {
        try {
          const rendered = await renderer.render(fetched.finalUrl);
          crawl.progress.jsRenderedCount += 1;
          const reAnalyzed = await parsePool.analyze({
            ...fetched,
            html: rendered.html,
            finalUrl: rendered.finalUrl || fetched.finalUrl,
            responseTimeMs: rendered.responseTimeMs,
            origin,
            sitemapEntry,
            blockedByRobotsTxt,
            robotsTxtStatus,
            robotsDisallowRule,
            trackersConfig: trackerRules,
            renderedWithJs: true
          }, false);
          pageData = reAnalyzed.pageData;
        } catch {
          // keep initial HTML analysis
        }
      }

      // Always probe HTML image inventory sizes (independent of PageSpeed sample)
      if (
        !state.stopRequested
        && Array.isArray(pageData.imageUrls)
        && pageData.imageUrls.length
        && pageData.finalStatus >= 200
        && pageData.finalStatus < 400
      ) {
        try {
          const imgSummary = await summarizePageImages(pageData.imageUrls, imageSizeCache, auth);
          pageData.images = imgSummary.images;
          pageData.imagesKbTotal = imgSummary.imagesKbTotal;
          pageData.imagesKnownCount = imgSummary.imagesKnownCount;
          pageData.imagesHeavyCount = imgSummary.imagesHeavyCount;
          pageData.imageProbeCount = imgSummary.imageProbeCount;
          crawl.progress.imageProbeCount = (crawl.progress.imageProbeCount || 0) + imgSummary.imageProbeCount;
          pageData.audit = scorePage(pageData);
        } catch (err) {
          console.warn('[image-sizes]', pageData.url, err?.message || err);
          pageData.images = pageData.images || [];
          pageData.imagesKbTotal = pageData.imagesKbTotal ?? 0;
          pageData.imagesHeavyCount = pageData.imagesHeavyCount ?? 0;
        }
      } else if (!Array.isArray(pageData.images)) {
        pageData.images = [];
        pageData.imagesKbTotal = 0;
        pageData.imagesHeavyCount = 0;
        pageData.imagesKnownCount = 0;
      }

      crawl.pages.push(pageData);
      if (!crawl.siteIcon && pageData.siteIcon) crawl.siteIcon = pageData.siteIcon;
      if (!crawl.siteLogo && pageData.siteLogo) crawl.siteLogo = pageData.siteLogo;
      pendingSsePages.push(pageData);
      recentTimestamps.push(Date.now());

      // Discover internal links immediately -> wakes idle workers in < 1ms
      if ((mode === 'site' || mode === 'path') && followLinks && !state.stopRequested && pageData.finalStatus >= 200 && pageData.finalStatus < 400) {
        const links = pageData.internalLinks;
        for (let i = 0; i < links.length; i++) {
          if (hasPageLimit && seen.size >= maxPages) break;
          enqueue(links[i].url);
        }
      }

      // Non-blocking periodic autosave (max once every 15 seconds)
      const now = Date.now();
      if (!savingNow && now - lastSaveAt >= 15000) {
        savingNow = true;
        lastSaveAt = now;
        saveCrawl(crawl)
          .catch(() => {})
          .finally(() => { savingNow = false; });
      }
    };

    const workerLoop = async (workerIdx) => {
      while (!state.stopRequested) {
        // Respect dynamic AIMD activeLimit — excess workers sleep until limit rises again
        if (workerIdx >= activeLimit) {
          if (inFlight === 0 && cursor >= queue.length) break;
          await new Promise((resolve) => setTimeout(resolve, 120));
          continue;
        }
        if (cursor >= queue.length) {
          if (inFlight === 0) {
            while (waiters.length > 0) waiters.shift()();
            break;
          }
          await new Promise((resolve) => waiters.push(resolve));
          continue;
        }
        const url = queue[cursor++];
        if (!url) continue;
        inFlight += 1;
        try {
          await processOne(url);
        } catch (err) {
          // A single failing page must never kill the whole crawl loop
          console.error(`[crawler] page failed: ${url}:`, err?.message || err);
          crawl.progress.failedRequests = (crawl.progress.failedRequests || 0) + 1;
        } finally {
          inFlight -= 1;
          if (inFlight === 0 && cursor >= queue.length) {
            while (waiters.length > 0) waiters.shift()();
          }
        }
      }
    };

    await Promise.all(Array.from({ length: maxWorkers }, (_, idx) => workerLoop(idx)));

    clearInterval(sseTimer);
    flushSse();

    // PageSpeed Mobile + Desktop (alle Seiten oder Sample)
    if (!state.stopRequested && crawl.pages.length) {
      const eligible = pickPageSpeedTargets(crawl.pages);
      const mode = crawl.pageSpeedMode === 'sample' ? 'sample' : 'all';
      const targets = mode === 'sample'
        ? pickPageSpeedSamples(eligible, crawl.pageSpeedSampleSize || 10)
        : eligible;

      if (targets.length) {
        const modeLabel = mode === 'sample' ? 'Sample' : 'alle Seiten';
        crawl.phase = `Messe PageSpeed (${modeLabel} · 0/${targets.length})…`;
        crawl.progress.pageSpeedChecked = 0;
        crawl.progress.pageSpeedTotal = targets.length;
        this.emit(id, { type: 'progress', phase: crawl.phase, progress: crawl.progress });

        let browser = null;
        const psResults = [];
        const measuredUrls = new Set();
        try {
          browser = await openPageSpeedBrowser();
          for (let i = 0; i < targets.length; i++) {
            if (state.stopRequested) break;
            const page = targets[i];
            crawl.phase = `PageSpeed (${modeLabel}) ${i + 1}/${targets.length}: ${page.path || page.url}`;
            crawl.progress.pageSpeedChecked = i;
            this.emit(id, { type: 'progress', phase: crawl.phase, progress: crawl.progress });
            try {
              const target = page.finalUrl || page.url;
              const measured = await measurePageSpeed(target, {
                auth: state.auth,
                cookies: state.sessionCookies,
                browser
              });
              page.pageSpeed = { ...measured, measured: true, mode };
              page.audit = scorePage(page);
              measuredUrls.add(page.url);
              if (page.finalUrl) measuredUrls.add(page.finalUrl);
              psResults.push({
                url: target,
                path: page.path,
                mobile: measured.mobile?.score,
                desktop: measured.desktop?.score,
                overall: measured.overall,
                mobileImageKb: measured.mobile?.imageKbTotal ?? null,
                desktopImageKb: measured.desktop?.imageKbTotal ?? null,
                mobileHeavyCount: Array.isArray(measured.mobile?.heavyImages)
                  ? measured.mobile.heavyImages.length
                  : 0
              });
            } catch (err) {
              console.warn('[pagespeed]', page.url, err?.message || err);
            }
            crawl.progress.pageSpeedChecked = i + 1;
            if ((i + 1) % 10 === 0) {
              saveCrawl(crawl).catch(() => {});
            }
          }
        } catch (err) {
          console.warn('[pagespeed] browser start failed:', err?.message || err);
          crawl.phase = `PageSpeed übersprungen: ${err?.message || 'Browser fehlt'}`;
          this.emit(id, { type: 'progress', phase: crawl.phase, progress: crawl.progress });
        } finally {
          if (browser) await browser.close().catch(() => {});
        }

        // Sample-Modus: nicht gemessene Seiten klar als „Sample“ markieren
        if (mode === 'sample') {
          for (const page of eligible) {
            if (measuredUrls.has(page.url) || measuredUrls.has(page.finalUrl)) continue;
            page.pageSpeed = { measured: false, mode: 'sample' };
          }
        }

        if (psResults.length) {
          const avgOverall = Math.round(
            psResults.reduce((s, r) => s + (r.overall || 0), 0) / psResults.length
          );
          const avgMobile = Math.round(
            psResults.reduce((s, r) => s + (r.mobile || 0), 0) / psResults.length
          );
          const avgDesktop = Math.round(
            psResults.reduce((s, r) => s + (r.desktop || 0), 0) / psResults.length
          );
          const withImg = psResults.filter((r) => Number.isFinite(r.mobileImageKb));
          const avgMobileImageKb = withImg.length
            ? Math.round(withImg.reduce((s, r) => s + (r.mobileImageKb || 0), 0) / withImg.length)
            : null;
          const avgDesktopImageKb = withImg.length
            ? Math.round(
              withImg.reduce((s, r) => s + (Number(r.desktopImageKb) || 0), 0) / withImg.length
            )
            : null;
          const heavyImagePages = psResults.filter((r) => (r.mobileHeavyCount || 0) > 0).length;
          crawl.pageSpeedSummary = {
            mode,
            sampleCount: psResults.length,
            pageCount: psResults.length,
            eligibleCount: eligible.length,
            mobile: avgMobile,
            desktop: avgDesktop,
            overall: avgOverall,
            mobileImageKb: avgMobileImageKb,
            desktopImageKb: avgDesktopImageKb,
            heavyImagePages,
            samples: psResults
          };
        }
      }
    }

    await renderer.close();

    const totalSec = Math.max(0.1, (Date.now() - crawlStartedAt) / 1000);
    const avgRate = Math.round((crawl.pages.length / totalSec) * 10) / 10;
    crawl.progress.pagesPerSec = avgRate;
    crawl.progress.elapsedSec = Math.round(totalSec);

    crawl.scriptsSummary = buildScriptsSummary(crawl.pages, trackerRules);
    crawl.auditSummary = summarizeCrawlAudit(crawl);
    crawl.status = state.stopRequested ? 'stopped' : 'completed';
    crawl.phase = state.stopRequested
      ? `Gestoppt (${crawl.pages.length} Seiten in ${Math.round(totalSec)}s · ${avgRate} S./Sek.)`
      : `Fertig (${crawl.pages.length} Seiten in ${totalSec.toFixed(1)}s · ${avgRate} S./Sek.)`;
    crawl.finishedAt = new Date().toISOString();

    await saveCrawl(crawl);
    this.emit(id, {
      type: 'done',
      status: crawl.status,
      phase: crawl.phase,
      scriptsSummary: crawl.scriptsSummary,
      progress: crawl.progress
    });

    setTimeout(() => {
      const current = this.activeCrawls.get(id);
      if (current && current.crawl.status !== 'running') {
        this.activeCrawls.delete(id);
      }
    }, 60_000);
  }

  async runLinkCheck(crawlId, { scope = 'all', auth = null } = {}) {
    const crawl = await this.getCrawl(crawlId);
    if (!crawl) throw new Error('Crawl nicht gefunden.');
    auth = await this.resolveAuthAsync(crawlId, auth);

    this.#setCheckProgress(crawlId, 'links', {
      status: 'running',
      checked: 0,
      total: 0,
      phase: 'Sammle Links…',
      error: null
    });

    try {
      const linkMap = new Map();
      for (const p of crawl.pages || []) {
        const addLinks = (list, type) => {
          for (const l of list || []) {
            if (scope !== 'all' && scope !== type) continue;
            if (!linkMap.has(l.url)) {
              linkMap.set(l.url, {
                url: l.url,
                type,
                sources: new Set(),
                sourceUrls: new Map(),
                sampleText: l.text || ''
              });
            }
            const entry = linkMap.get(l.url);
            entry.sources.add(p.path);
            if (l.fromSection) {
              entry.sourceUrls.set(p.url, {
                path: p.path,
                section: l.fromSection,
                sectionTag: l.sectionTag || ''
              });
            }
          }
        };
        addLinks(p.internalLinks, 'internal');
        addLinks(p.externalLinks, 'external');
      }

      const targets = [...linkMap.values()];
      crawl.linkCheck = {
        status: 'running',
        scope,
        checkedAt: new Date().toISOString(),
        total: targets.length,
        checked: 0,
        brokenCount: 0,
        results: []
      };
      this.#setCheckProgress(crawlId, 'links', {
        status: 'running',
        checked: 0,
        total: targets.length,
        phase: targets.length ? 'Prüfe Links…' : 'Keine Links gefunden',
        error: null
      });

      const authHeaders = buildAuthHeaders(auth);
      const plainHeaders = buildAuthHeaders(null);
      const results = [];
      let idx = 0;

      const checkOne = async (item) => {
        const isInternal = item.type === 'internal';
        const headers = isInternal ? authHeaders : plainHeaders;
        const started = Date.now();
        let status = 0;
        let finalUrl = item.url;
        let error = null;

        try {
          let res = await fetch(item.url, {
            method: 'HEAD',
            headers,
            redirect: 'follow',
            signal: AbortSignal.timeout(10000)
          });
          if ([400, 403, 405, 406, 501].includes(res.status)) {
            await res.body?.cancel().catch(() => {});
            res = await fetch(item.url, {
              method: 'GET',
              headers,
              redirect: 'follow',
              signal: AbortSignal.timeout(12000)
            });
          }
          status = res.status;
          finalUrl = res.url || item.url;
          await res.body?.cancel().catch(() => {});
        } catch (err) {
          error = formatNetworkError(err, { timeoutMs: 12000 }) || 'Netzwerkfehler';
        }

        const broken = status === 0 || status >= 400;
        results.push({
          url: item.url,
          finalUrl,
          type: item.type,
          status,
          broken,
          error,
          responseTimeMs: Date.now() - started,
          sampleText: item.sampleText,
          sources: [...item.sources],
          sourceDetails: [...item.sourceUrls.values()].map((s) => ({ path: s.path, url: s.url, section: s.section, sectionTag: s.sectionTag }))
        });
        crawl.linkCheck.checked = results.length;
        this.#setCheckProgress(crawlId, 'links', {
          status: 'running',
          checked: results.length,
          total: targets.length,
          phase: 'Prüfe Links…'
        });
      };

      const workers = Array.from({ length: Math.min(40, Math.max(1, targets.length)) }, async () => {
        while (idx < targets.length) {
          const current = targets[idx++];
          if (current) await checkOne(current);
        }
      });
      await Promise.all(workers);

      results.sort((a, b) => Number(b.broken) - Number(a.broken) || b.status - a.status);

      const brokenBySource = new Map();
      for (const r of results) {
        if (!r.broken) continue;
        for (const srcPath of r.sources) {
          brokenBySource.set(srcPath, (brokenBySource.get(srcPath) || 0) + 1);
        }
      }
      for (const p of crawl.pages || []) {
        p.brokenLinksCount = brokenBySource.get(p.path) || 0;
        p.audit = scorePage(p);
      }
      crawl.auditSummary = summarizeCrawlAudit(crawl);

      crawl.linkCheck = {
        status: 'completed',
        scope,
        checkedAt: new Date().toISOString(),
        total: targets.length,
        checked: results.length,
        brokenCount: results.filter((r) => r.broken).length,
        results
      };

      await saveCrawl(crawl);
      this.#setCheckProgress(crawlId, 'links', {
        status: 'completed',
        checked: results.length,
        total: targets.length,
        phase: 'Fertig',
        error: null
      });
      return crawl.linkCheck;
    } catch (err) {
      this.#setCheckProgress(crawlId, 'links', {
        status: 'error',
        phase: 'Fehler',
        error: err.message || 'Link-Check fehlgeschlagen'
      });
      throw err;
    }
  }

  async runRedirectCheck(crawlId, { entries = [], auth = null } = {}) {
    const crawl = await this.getCrawl(crawlId);
    if (!crawl) throw new Error('Crawl nicht gefunden.');
    auth = await this.resolveAuthAsync(crawlId, auth);

    this.#setCheckProgress(crawlId, 'redirects', {
      status: 'running',
      checked: 0,
      total: 0,
      phase: 'Bereite URLs vor…',
      error: null
    });

    try {
      const cleanEntries = entries
        .map((e) => {
          let oldUrl = String(e.oldUrl || '').trim();
          let expectedUrl = String(e.expectedUrl || '').trim();
          if (!oldUrl) return null;
          if (oldUrl.startsWith('/')) {
            oldUrl = `${crawl.origin}${oldUrl}`;
          } else if (!/^https?:\/\//i.test(oldUrl)) {
            oldUrl = `https://${oldUrl}`;
          }
          if (expectedUrl) {
            if (expectedUrl.startsWith('/')) {
              expectedUrl = `${crawl.origin}${expectedUrl}`;
            } else if (!/^https?:\/\//i.test(expectedUrl)) {
              expectedUrl = `https://${expectedUrl}`;
            }
          }
          return { oldUrl, expectedUrl: expectedUrl || null };
        })
        .filter(Boolean);

      const dedupedTargets = new Map();
      const resolvedResults = new Array(cleanEntries.length);
      for (let i = 0; i < cleanEntries.length; i++) {
        const entry = cleanEntries[i];
        const key = canonicalCompareKey(entry.oldUrl);
        if (!dedupedTargets.has(key)) {
          dedupedTargets.set(key, {
            entry,
            canonicalKey: key,
            positions: []
          });
        }
        dedupedTargets.get(key).positions.push(i);
      }

      const targets = [...dedupedTargets.values()];
      const results = new Array(targets.length);
      let idx = 0;
      let checkedCount = 0;
      const startedAt = Date.now();
      const recentLatencies = [];
      const isAutoSpeed = true;
      const maxWorkers = Math.min(120, Math.max(8, targets.length));
      let activeLimit = Math.min(maxWorkers, 24);
      let learnedCeiling = maxWorkers;
      let inSlowStart = true;
      let consecutiveOk = 0;
      let backoffUntil = 0;

      this.#setCheckProgress(crawlId, 'redirects', {
        status: 'running',
        checked: 0,
        total: cleanEntries.length,
        phase: cleanEntries.length ? 'Prüfe Weiterleitungen…' : 'Keine URLs',
        error: null
      });

      const updateRedirectPhase = () => {
        const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
        const rate = checkedCount / elapsedSec;
        const phase = targets.length
          ? `Prüfe Weiterleitungen… ${activeLimit}x parallel${rate >= 1 ? ` · ${rate.toFixed(rate >= 10 ? 0 : 1)} URLs/s` : ''}`
          : 'Keine URLs';
        this.#setCheckProgress(crawlId, 'redirects', {
          status: 'running',
          checked: Math.min(cleanEntries.length, checkedCount),
          total: cleanEntries.length,
          phase,
          error: null
        });
      };

      const onServerOverload = (retryAfterSec = 0) => {
        consecutiveOk = 0;
        inSlowStart = false;
        const prev = activeLimit;
        if (prev > 8) {
          learnedCeiling = Math.max(8, Math.min(learnedCeiling, Math.floor(prev * 0.8)));
        }
        activeLimit = Math.max(6, Math.floor(prev / 2));
        const pauseMs = Math.min(Math.max(retryAfterSec * 1000, 400), 2200);
        backoffUntil = Math.max(backoffUntil, Date.now() + pauseMs);
      };

      const onServerHealthy = (responseTimeMs = 0) => {
        recentLatencies.push(responseTimeMs);
        if (recentLatencies.length > 20) recentLatencies.shift();
        const avgLatency = recentLatencies.reduce((sum, value) => sum + value, 0) / recentLatencies.length;
        if (isAutoSpeed && avgLatency > 1800 && activeLimit > 12) {
          consecutiveOk = 0;
          inSlowStart = false;
          activeLimit = Math.max(10, Math.floor(activeLimit * 0.85));
          return;
        }

        consecutiveOk += 1;
        const rampThreshold = inSlowStart ? 8 : 12;
        if (activeLimit < learnedCeiling && consecutiveOk >= rampThreshold) {
          consecutiveOk = 0;
          if (inSlowStart && avgLatency < 350) {
            activeLimit = Math.min(learnedCeiling, activeLimit * 2);
          } else {
            const step = avgLatency < 250 ? 16 : avgLatency < 700 ? 8 : 3;
            activeLimit = Math.min(learnedCeiling, activeLimit + step);
          }
        }
      };

      const isTransientFailure = (fetched) =>
        fetched.finalStatus === 429 ||
        fetched.finalStatus === 503 ||
        fetched.finalStatus === 502 ||
        isTimeoutErrorMessage(fetched.error) ||
        (fetched.finalStatus === 0 && fetched.error);

      updateRedirectPhase();

      const checkOne = async (target, position) => {
        const waitMs = backoffUntil - Date.now();
        if (waitMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, waitMs));
        }

        const fetched = await traceRedirectsLite(target.entry.oldUrl, auth, 12000);
        const hops = fetched.redirectChain.length;
        const firstStatus = fetched.initialStatus;
        const finalStatus = fetched.finalStatus;
        const finalUrl = fetched.finalUrl;

        let verdict = 'ok';
        let verdictLabel = 'OK';

        if (fetched.error || finalStatus === 0 || finalStatus >= 400) {
          verdict = 'broken';
          verdictLabel = hops > 0 ? `Redirect auf ${finalStatus || 'Fehler'}` : `${finalStatus || 'Fehler'} (Ohne Seite)`;
        } else if (target.entry.expectedUrl && canonicalCompareKey(finalUrl) !== canonicalCompareKey(target.entry.expectedUrl)) {
          verdict = 'wrong_target';
          verdictLabel = 'Abweichendes Ziel';
        } else if (hops > 1) {
          verdict = 'chain';
          verdictLabel = `Redirect-Kette (${hops} Hops)`;
        } else if (hops === 1 && (firstStatus === 302 || firstStatus === 307)) {
          verdict = 'temp_redirect';
          verdictLabel = `Temporär (${firstStatus})`;
        } else if (hops === 1 && (firstStatus === 301 || firstStatus === 308)) {
          verdict = 'ok_redirect';
          verdictLabel = `${firstStatus} OK`;
        } else if (hops === 0 && finalStatus >= 200 && finalStatus < 300) {
          verdict = 'no_redirect';
          verdictLabel = '200 Direkt';
        }

        if (isTransientFailure(fetched)) onServerOverload(Number(fetched.headers?.['retry-after']) || 0);
        else if (finalStatus >= 200 && finalStatus < 400) onServerHealthy(fetched.responseTimeMs);

        results[position] = {
          oldUrl: target.entry.oldUrl,
          expectedUrl: target.entry.expectedUrl,
          initialStatus: firstStatus,
          finalStatus,
          finalUrl,
          hops,
          redirectChain: fetched.redirectChain,
          verdict,
          verdictLabel,
          responseTimeMs: fetched.responseTimeMs,
          error: fetched.error
        };

        for (const originalPosition of target.positions) {
          resolvedResults[originalPosition] = {
            ...results[position],
            oldUrl: cleanEntries[originalPosition].oldUrl,
            expectedUrl: cleanEntries[originalPosition].expectedUrl
          };
          checkedCount += 1;
        }

        updateRedirectPhase();
      };

      const workers = Array.from({ length: maxWorkers }, async (_unused, workerIdx) => {
        while (idx < targets.length) {
          if (workerIdx >= activeLimit) {
            await new Promise((resolve) => setTimeout(resolve, 120));
            continue;
          }
          const i = idx++;
          if (targets[i]) await checkOne(targets[i], i);
        }
      });
      await Promise.all(workers);

      crawl.redirectChecks = resolvedResults;
      await saveCrawl(crawl);
      this.#setCheckProgress(crawlId, 'redirects', {
        status: 'completed',
        checked: cleanEntries.length,
        total: cleanEntries.length,
        phase: 'Fertig',
        error: null
      });
      return resolvedResults;
    } catch (err) {
      this.#setCheckProgress(crawlId, 'redirects', {
        status: 'error',
        phase: 'Fehler',
        error: err.message || 'Redirect-Check fehlgeschlagen'
      });
      throw err;
    }
  }

  async shutdown() {
    for (const state of this.activeCrawls.values()) {
      state.stopRequested = true;
      await state.renderer.close().catch(() => {});
    }
    await parsePool.shutdown();
    await closeHttpPool();
  }
}

export const crawlManager = new CrawlManager();
