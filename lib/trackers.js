/* Tracker Detection Engine — lib/trackers.js
 * Two-layer detection:
 *   Layer 1 (automatic): vendored Wappalyzer fingerprint DB (lib/trackers-db.json,
 *     1600+ tracking techs: analytics, ads, tag managers, consent, CRM, retargeting, chat).
 *     Scans raw HTML + external script-src URLs against compiled regexes (~13ms/45KB page).
 *   Layer 2 (manual): user-defined rules from Settings (DEFAULT_TRACKERS), same API as before.
 * Returns detected tools with icon identifiers for the UI badge renderer.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

/* ---------- Supplement fingerprints ----------
 * Trackers whose Wappalyzer signature relies on JS globals/DOM instead of script URLs
 * (we dropped js/dom patterns to keep the DB lean). These use the distinctive CDN hosts. */
const SUPPLEMENTS = [
  { n: 'TikTok Pixel', c: 10, i: 'tiktok', p: ['analytics\\.tiktok\\.com', 'tiktok\\.com/i18n/pixel'] },
  { n: 'Google Ads Conversion Tracking', c: 36, i: 'googleads', p: ['googleadservices\\.com/pagead/conversion|googlesyndication\\.com/pagead|www\\.google(?:adservices)?\\.com/pagead/1p-user-list|googleads\\.g\\.doubleclick\\.net'] },
  { n: 'Google Ads Remarketing', c: 36, i: 'googleads', p: ['doubleclick\\.net|googlesyndication\\.com'] },
  { n: 'Bing / Microsoft UET', c: 36, i: 'bing', p: ['bat\\.bing\\.com/bat\\.js'] },
  { n: 'Google Analytics 4', c: 10, i: 'googleanalytics', p: ['googletagmanager\\.com/gtag/js|google-analytics\\.com|analytics\\.google\\.com'] },
  { n: 'Meta Pixel', c: 10, i: 'meta', p: ['connect\\.facebook\\.net'] },
  { n: 'Pinterest Conversion Tag', c: 10, i: 'pinterest', p: ['ct\\.pinterest\\.com|pintrk'] },
  { n: 'Twitter/X Pixel', c: 36, i: 'x', p: ['static\\.ads-twitter\\.com/uwt\\.js|twq\\('] },
  { n: 'Snap Pixel', c: 36, i: 'snapchat', p: ['intg\\.snapchat\\.com|sc-static\\.net'] },
  { n: 'Microsoft Clarity', c: 10, i: 'microsoftclarify', p: ['clarity\\.ms'] },
  { n: 'Matomo Analytics', c: 10, i: 'matomo', p: ['matomo\\.(?:cloud|js|org)|piwik'] },
  { n: 'Intercom', c: 52, i: 'intercom', p: ['widget\\.intercom\\.io|api\\.intercom\\.io'] }
];

/* ---------- Fingerprint DB (vendored Wappalyzer tracking subset) ---------- */
/* DB entry shape: { n: name, c: wappalyzer categoryId, i: icon base name, p: [regex source strings] } */
let DB_RAW = null;
const DB_CACHE = { compiled: null };

function loadDb() {
  if (DB_RAW) return DB_RAW;
  try {
    DB_RAW = JSON.parse(readFileSync(join(__dirname, 'trackers-db.json'), 'utf8'));
  } catch (err) {
    console.error('[trackers] Failed to load trackers-db.json:', err.message);
    DB_RAW = [];
  }
  return DB_RAW;
}

/* Wappalyzer category ids relevant for tracking/privacy (see categories.json). */
const CAT_LABELS = {
  10: 'Analytics',
  32: 'Marketing',
  36: 'Werbung',
  42: 'Tag Manager',
  53: 'CRM',
  67: 'Consent',
  71: 'Affiliate',
  75: 'E-Mail',
  77: 'Retargeting',
  94: 'Referral',
  52: 'Chat-Widget'
};

/* Brand icon mapping — matches SVG files in public/trackers/*.svg */
const ICON_MAP = {
  'Google Tag Manager': 'googletagmanager',
  'Google Analytics': 'googleanalytics',
  'Google Analytics 4': 'googleanalytics',
  'Google Analytics Enhanced Link Attribution': 'googleanalytics',
  'Google Ads Conversion Tracking': 'googleads',
  'Google Ads Conversion Tracking (gtag.js)': 'googleads',
  'Google Ads Remarketing': 'googleads',
  'Google Remarketing Tag': 'googleads',
  'Google Publisher Tag': 'googleads',
  'Google Optimize': 'googleads',
  'Facebook Pixel': 'meta',
  'Meta Pixel (former Facebook Pixel)': 'meta',
  'Meta Pixel': 'meta',
  Bing: 'bing',
  'Bing / Microsoft UET': 'bing',
  'Bing Ads': 'bing',
  'Microsoft Advertising': 'bing',
  'Microsoft Clarity': 'microsoftclarify',
  'TikTok Pixel': 'tiktok',
  'Linkedin Insight Tag': 'linkedin',
  'Linkedin Ads': 'linkedin',
  'Pinterest Conversion Tag': 'pinterest',
  'Pinterest Ads': 'pinterest',
  'Matomo Analytics': 'matomo',
  'Matomo': 'matomo',
  'HubSpot Analytics': 'hubspot',
  'HubSpot': 'hubspot',
  'DoubleClick Floodlight': 'googleads',
  'DoubleClick Campaign Manager (DCM)': 'googleads',
  'DoubleClick Ad Exchange (AdX)': 'googleads',
  'Quantcast Measure': 'quantcast',
  'Quantcast Choice. Consent Manager': 'quantcast',
  'Cloudflare Browser Insights': 'cloudflarebeacon',
  'Plausible': 'plausibleanalytics',
  'Plausible Analytics': 'plausibleanalytics',
  'Snap Pixel': 'snapchat',
  'Twitter Ads': 'x',
  'X (Twitter) Ads': 'x',
  'Twitter/X Pixel': 'x',
  'Twitter universal website tag': 'x',
  'Zendesk Widget': 'zendesk',
  'Zendesk Chat': 'zendesk',
  Intercom: 'intercom',
  'Crisp Live Chat': 'crisp',
  'Cookiebot': 'cookiebot',
  'Cookiebot by Usercentrics': 'cookiebot',
  'Usercentrics': 'usercentrics',
  'OneTrust': 'usercentrics',
  'OneTrust Cookie Consent': 'usercentrics'
};

/* Icon fallback chain: exact name → slugified name → null (letter badge) */
function iconFor(name) {
  if (ICON_MAP[name]) return ICON_MAP[name];
  const slug = name.toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .replace(/^-|-$/g, '');
  return slug || null;
}

function catLabel(catId) {
  return CAT_LABELS[catId] || 'Tracking';
}

/* Compile all DB regexes once (module-level cache; ~1600 compiled patterns). */
function getCompiledDb() {
  if (DB_CACHE.compiled) return DB_CACHE.compiled;
  const t0 = Date.now();
  const all = [...SUPPLEMENTS.map((e) => ({ n: e.n, c: e.c, i: e.i, p: e.p })), ...loadDb()];
  const seen = new Set();
  DB_CACHE.compiled = all.map((entry) => ({
    name: entry.n,
    cat: entry.c,
    icon: ICON_MAP[entry.n] || iconFor(entry.n),
    regexes: (entry.p || []).map((src) => {
      try {
        return new RegExp(src, 'i');
      } catch {
        return null;
      }
    }).filter(Boolean)
  })).filter((e) => e.regexes.length > 0);
  if (process.env.SC_DEBUG_TRACKERS) {
    console.log(`[trackers] compiled ${DB_CACHE.compiled.length} fingerprint entries in ${Date.now() - t0}ms`);
  }
  return DB_CACHE.compiled;
}

/* ---------- Manual rules (user-configurable, kept for backward compat) ---------- */
export const DEFAULT_TRACKERS = [
  {
    id: 'bing',
    badge: 'B',
    name: 'Bing / Microsoft UET',
    icon: 'bing',
    patterns: ['bat.bing.com', 'uetq', 'bing.com/action']
  },
  {
    id: 'google',
    badge: 'G',
    name: 'Google (GTM / GA4 / Ads)',
    icon: 'googletagmanager',
    patterns: [
      'googletagmanager.com',
      'google-analytics.com',
      'gtag(',
      'googleadservices.com',
      'googlesyndication.com',
      'G-',
      'GTM-'
    ]
  },
  {
    id: 'meta',
    badge: 'M',
    name: 'Meta / Facebook Pixel',
    icon: 'meta',
    patterns: ['connect.facebook.net', 'fbq(', 'facebook.com/tr']
  },
  {
    id: 'consent_analytics',
    badge: 'Z',
    name: 'Consent / Analytics / Chat',
    icon: 'matomo',
    patterns: [
      'matomo',
      'piwik',
      'clarity.ms',
      'hotjar.com',
      'plausible.io',
      'cookiebot.com',
      'usercentrics',
      'borlabs',
      'consentmanager',
      'cookieyes',
      'real-cookie-banner',
      'zdassets.com',
      'zendesk',
      'hs-scripts.com',
      'crisp.chat',
      'intercom'
    ]
  },
  {
    id: 'social',
    badge: 'T',
    name: 'TikTok / LinkedIn / Tracking',
    icon: 'tiktok',
    patterns: [
      'analytics.tiktok.com',
      'snap.licdn.com',
      'px.ads.linkedin.com',
      'static.ads-twitter.com',
      'pintrk(',
      'taboola',
      'outbrain'
    ]
  }
];

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const compiledCache = new WeakMap();

function compileRules(rules) {
  if (compiledCache.has(rules)) return compiledCache.get(rules);
  const compiled = rules.map((rule) => ({
    id: rule.id,
    badge: rule.badge,
    name: rule.name,
    icon: rule.icon || null,
    matchers: (rule.patterns || [])
      .filter(Boolean)
      .map((rawPattern) => {
        if (rawPattern === 'GTM-') {
          return { raw: rawPattern, regex: /GTM-[A-Z0-9]{4,}/ };
        }
        if (rawPattern === 'G-') {
          return { raw: rawPattern, regex: /['"`]G-[A-Z0-9]{6,}['"`]/ };
        }
        return { raw: rawPattern, regex: new RegExp(escapeRegex(rawPattern), 'i') };
      })
  }));
  compiledCache.set(rules, compiled);
  return compiled;
}

/* ---------- Detection ---------- */
const MAX_HITS = 40; // cap rendering cost per page

/* Layer 1: automatic Wappalyzer fingerprint scan (deduped by tool name) */
function detectAuto(html, srcsJoined) {
  if (!html && !srcsJoined) return [];
  const compiled = getCompiledDb();
  const hits = [];
  const seenNames = new Set();
  for (const entry of compiled) {
    if (seenNames.has(entry.name)) continue;
    let matched = null;
    // Prefer script-src matches (cheap, precise): test joined srcs first.
    for (const rx of entry.regexes) {
      if (srcsJoined && rx.test(srcsJoined)) { matched = rx.source; break; }
      if (html && rx.test(html)) { matched = rx.source; break; }
    }
    if (matched) {
      seenNames.add(entry.name);
      // Deduplication aliases: keep first hit only (e.g. "Facebook Pixel" vs "Meta Pixel")
      if ((entry.name === 'Facebook Pixel' && seenNames.has('Meta Pixel')) ||
          (entry.name === 'Meta Pixel' && seenNames.has('Facebook Pixel'))) {
        continue;
      }
      hits.push({
        name: entry.name,
        category: catLabel(entry.cat),
        icon: entry.icon,
        matchedPattern: matched.length > 80 ? matched.slice(0, 80) : matched
      });
      if (hits.length >= MAX_HITS) break;
    }
  }
  return hits;
}

export function detectTrackers(html, scriptSrcs = [], rules = DEFAULT_TRACKERS) {
  const text = html || '';
  const srcsJoined = scriptSrcs.length ? scriptSrcs.join('\n') : '';
  const activeRules = Array.isArray(rules) && rules.length > 0 ? rules : DEFAULT_TRACKERS;
  const compiled = compileRules(activeRules);

  /* Layer 1: automatic fingerprint detection */
  const autoHits = detectAuto(text, srcsJoined);

  /* Layer 2: manual rule detection (badgeMap, same structure as before) */
  const detected = [];
  const badgeMap = {};

  for (let i = 0; i < compiled.length; i++) {
    const rule = compiled[i];
    const matchedPatterns = [];
    for (let j = 0; j < rule.matchers.length; j++) {
      const m = rule.matchers[j];
      if ((srcsJoined && m.regex.test(srcsJoined)) || (text && m.regex.test(text))) {
        matchedPatterns.push(m.raw);
      }
    }

    const active = matchedPatterns.length > 0;
    badgeMap[rule.id] = {
      id: rule.id,
      badge: rule.badge,
      name: rule.name,
      icon: rule.icon,
      active,
      matchedPatterns
    };
    if (active) {
      detected.push({
        id: rule.id,
        badge: rule.badge,
        name: rule.name,
        icon: rule.icon,
        matchedPatterns
      });
    }
  }

  return {
    detected,
    detectedIds: detected.map((d) => d.id),
    badgeMap,
    /* New: full automatic tool list for logo badges + detail drawer */
    tools: autoHits,
    toolCount: autoHits.length,
    hasAnyTracking: detected.length > 0 || autoHits.length > 0
  };
}
