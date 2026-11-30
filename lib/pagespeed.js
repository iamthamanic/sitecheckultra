/**
 * Lokale PageSpeed-Messung (Desktop + Mobile) via Playwright Performance Timing.
 * Kein Google-PSI-API-Key nötig. Gesamtscore = 60% Mobile + 40% Desktop.
 */
import { findLocalBrowserPath } from './renderer.js';

const DESKTOP = { viewport: { width: 1365, height: 900 }, isMobile: false, hasTouch: false };
const MOBILE = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
};

function clamp(n, min = 0, max = 100) {
  return Math.max(min, Math.min(max, Math.round(n)));
}

function scoreFromMetrics({ fcpMs, lcpMs, loadMs, ttfbMs }) {
  let score = 100;
  const ttfb = ttfbMs || 0;
  const fcp = fcpMs || loadMs || 0;
  const lcp = lcpMs || fcp || loadMs || 0;
  const load = loadMs || lcp || 0;

  if (ttfb > 1800) score -= 30;
  else if (ttfb > 800) score -= 18;
  else if (ttfb > 400) score -= 8;

  if (fcp > 3000) score -= 25;
  else if (fcp > 1800) score -= 15;
  else if (fcp > 1000) score -= 7;

  if (lcp > 4000) score -= 30;
  else if (lcp > 2500) score -= 18;
  else if (lcp > 1500) score -= 8;

  if (load > 6000) score -= 15;
  else if (load > 3500) score -= 8;

  return clamp(score);
}

async function measureOnce(browser, url, device, { httpCredentials, cookies } = {}) {
  const context = await browser.newContext({
    ...device,
    ignoreHTTPSErrors: true,
    locale: 'de-DE',
    httpCredentials: httpCredentials || undefined
  });
  try {
    if (cookies?.length) {
      await context.addCookies(cookies);
    }
    const page = await context.newPage();
    const started = Date.now();
    const response = await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    await page.waitForTimeout(500);

    const metrics = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const paints = performance.getEntriesByType('paint') || [];
      const fcp = paints.find((p) => p.name === 'first-contentful-paint')?.startTime || 0;
      let lcp = 0;
      try {
        const lcpEntries = performance.getEntriesByType('largest-contentful-paint');
        if (lcpEntries?.length) lcp = lcpEntries[lcpEntries.length - 1].startTime || 0;
      } catch {
        /* ignore */
      }
      return {
        ttfbMs: nav ? Math.round(nav.responseStart) : 0,
        fcpMs: Math.round(fcp),
        lcpMs: Math.round(lcp),
        loadMs: nav ? Math.round(nav.loadEventEnd || nav.duration) : 0,
        domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : 0
      };
    });

    const status = response ? response.status() : 0;
    const score = scoreFromMetrics(metrics);
    await page.close().catch(() => {});
    return {
      score,
      status,
      responseTimeMs: Date.now() - started,
      ...metrics
    };
  } finally {
    await context.close().catch(() => {});
  }
}

function toScore(value) {
  if (value == null || value === '') return NaN;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

export function combinePageSpeedScores(mobileScore, desktopScore) {
  const m = toScore(mobileScore);
  const d = toScore(desktopScore);
  if (!Number.isFinite(m) && !Number.isFinite(d)) return null;
  if (!Number.isFinite(m)) return clamp(d);
  if (!Number.isFinite(d)) return clamp(m);
  return clamp(m * 0.6 + d * 0.4);
}

function authToHttpCredentials(auth) {
  if (auth && (auth.username || auth.password)) {
    return { username: auth.username || '', password: auth.password || '' };
  }
  return null;
}

export async function openPageSpeedBrowser() {
  const executablePath = findLocalBrowserPath();
  if (!executablePath) {
    throw new Error('Kein Chrome/Chromium für PageSpeed gefunden.');
  }
  const { chromium } = await import('playwright-core');
  return chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });
}

/**
 * Misst Desktop + Mobile für eine URL (optional mit geteiltem Browser).
 * @returns {{ desktop: object, mobile: object, overall: number }}
 */
export async function measurePageSpeed(url, { auth = null, cookies = null, browser = null } = {}) {
  const ownsBrowser = !browser;
  const active = browser || (await openPageSpeedBrowser());
  const httpCredentials = authToHttpCredentials(auth);

  try {
    // Mobile + Desktop parallel in getrennten Contexts (≈ 2× schneller pro URL)
    const [desktop, mobile] = await Promise.all([
      measureOnce(active, url, DESKTOP, { httpCredentials, cookies }),
      measureOnce(active, url, MOBILE, { httpCredentials, cookies })
    ]);
    const overall = combinePageSpeedScores(mobile.score, desktop.score);
    return { desktop, mobile, overall };
  } finally {
    if (ownsBrowser) await active.close().catch(() => {});
  }
}

/** Alle crawlbaren HTML-Seiten für PageSpeed. */
export function pickPageSpeedTargets(pages) {
  const list = Array.isArray(pages) ? pages : [];
  return list.filter((p) => {
    if (!p || p.error) return false;
    const status = p.finalStatus ?? p.status;
    if (!(status >= 200 && status < 400)) return false;
    const ct = String(p.contentType || '');
    return !ct || ct.includes('html');
  });
}

/** Repräsentatives Sample: Startseite + gleichmäßig verteilte weitere URLs. */
export function pickPageSpeedSamples(pages, limit = 10) {
  const ok = pickPageSpeedTargets(pages);
  const max = Math.max(1, Number(limit) || 5);
  if (ok.length <= max) return ok;
  const out = [ok[0]];
  const step = Math.max(1, Math.floor((ok.length - 1) / (max - 1)));
  for (let i = step; i < ok.length && out.length < max; i += step) {
    out.push(ok[i]);
  }
  if (out.length < max && ok[ok.length - 1] !== out[out.length - 1]) {
    out.push(ok[ok.length - 1]);
  }
  return out.slice(0, max);
}
