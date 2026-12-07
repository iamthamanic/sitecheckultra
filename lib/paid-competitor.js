/**
 * Paid Competitor — live Ad Library lookups via Playwright (no paid APIs).
 * Channels: Google Ads Transparency, Meta Ad Library, TikTok Commercial Content Library.
 * Multi-domain + own-domain overlap; creative previewUrl from public CDN/DOM (no iframes).
 */
import { findLocalBrowserPath } from './renderer.js';

const CHANNELS = new Set(['google', 'meta', 'tiktok']);
const MAX_COMPETITORS = 5;
const MAX_SUGGESTIONS = 8;
const MAX_SUGGEST_KEYWORDS = 3;
const OVERLAP_THRESHOLD = 0.15;
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** Hosts that never count as paid competitors (libraries / social / infra). */
const BLOCKED_SUGGEST_HOSTS = new Set([
  'facebook.com',
  'fb.com',
  'instagram.com',
  'meta.com',
  'tiktok.com',
  'bytedance.com',
  'google.com',
  'googleadservices.com',
  'doubleclick.net',
  'youtube.com',
  'linkedin.com',
  'twitter.com',
  'x.com',
  'whatsapp.com',
  'apple.com',
  'microsoft.com',
  'amazon.com',
  'amazonaws.com'
]);

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'your', 'you', 'are', 'our', 'bei', 'und', 'der',
  'die', 'das', 'ein', 'eine', 'einer', 'einem', 'den', 'dem', 'des', 'mit', 'auf', 'für', 'von', 'zum',
  'zur', 'oder', 'auch', 'sich', 'nicht', 'wir', 'ihr', 'ist', 'im', 'in', 'am', 'an', 'als', 'wie',
  'mehr', 'alle', 'oder', 'www', 'http', 'https', 'com', 'de', 'html', 'home', 'seite', 'website',
  'startseite', 'impressum', 'kontakt', 'datenschutz', 'cookie', 'cookies', 'login', 'gratis', 'jetzt',
  'hier', 'over', 'into', 'about', 'page', 'site'
]);

/** Strip protocol/path → bare hostname without www. */
export function normalizeDomain(input) {
  let raw = String(input || '').trim().toLowerCase();
  if (!raw) return '';
  raw = raw.replace(/^https?:\/\//, '').replace(/^\/\//, '');
  raw = raw.split('/')[0].split('?')[0].split('#')[0];
  raw = raw.replace(/^www\./, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(raw)) return '';
  return raw;
}

/** Parse comma/whitespace/newline lists → unique normalized domains (max). */
export function normalizeDomainList(input, max = MAX_COMPETITORS) {
  const raw = Array.isArray(input)
    ? input
    : String(input || '').split(/[\s,;]+/);
  const out = [];
  const seen = new Set();
  for (const part of raw) {
    const d = normalizeDomain(part);
    if (!d || seen.has(d)) continue;
    seen.add(d);
    out.push(d);
    if (out.length >= max) break;
  }
  return out;
}

/** Brand-ish keyword for Meta/TikTok search (hostname without public suffix guess). */
export function brandKeywordFromDomain(domain) {
  const host = normalizeDomain(domain);
  if (!host) return '';
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 1) return parts[0] || host;
  const multi = new Set(['co.uk', 'com.au', 'co.at', 'or.at', 'com.br']);
  const lastTwo = parts.slice(-2).join('.');
  if (multi.has(lastTwo) && parts.length >= 3) return parts[parts.length - 3];
  return parts[parts.length - 2] || parts[0];
}

export function tokenizeAdText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}

/** True when host (or parent) is a blocked social/infra domain. */
export function isBlockedSuggestHost(domain) {
  const host = normalizeDomain(domain);
  if (!host) return true;
  if (BLOCKED_SUGGEST_HOSTS.has(host)) return true;
  for (const blocked of BLOCKED_SUGGEST_HOSTS) {
    if (host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

/**
 * Rank topical keywords from free text (crawl titles/H1/meta, ad topics).
 * @param {string|string[]} texts
 * @param {{ ownDomain?: string, max?: number }} [opts]
 * @returns {string[]}
 */
export function extractSuggestKeywords(texts, opts = {}) {
  const max = Math.min(12, Math.max(1, Number(opts.max) || MAX_SUGGEST_KEYWORDS));
  const brand = brandKeywordFromDomain(opts.ownDomain || '').toLowerCase();
  const bag = new Map();
  const list = Array.isArray(texts) ? texts : [texts];
  for (const raw of list) {
    for (const token of tokenizeAdText(raw)) {
      if (token.length < 4) continue;
      if (brand && (token === brand || token.includes(brand) || brand.includes(token))) continue;
      bag.set(token, (bag.get(token) || 0) + 1);
    }
  }
  return [...bag.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, max)
    .map(([t]) => t);
}

/**
 * Pull keyword seeds from a stored crawl (homepage + shallow pages).
 * @param {object|null|undefined} crawl
 * @param {string} [ownDomain]
 * @returns {string[]}
 */
export function extractSuggestKeywordsFromCrawl(crawl, ownDomain = '') {
  const pages = Array.isArray(crawl?.pages) ? crawl.pages : [];
  const ranked = [...pages].sort((a, b) => {
    const da = String(a?.path || '/').split('/').filter(Boolean).length;
    const db = String(b?.path || '/').split('/').filter(Boolean).length;
    return da - db;
  });
  const texts = [];
  for (const page of ranked.slice(0, 20)) {
    if (page?.title) texts.push(page.title);
    if (page?.h1Text) texts.push(page.h1Text);
    if (page?.metaDescription) texts.push(page.metaDescription);
    if (page?.og?.title) texts.push(page.og.title);
    if (page?.og?.description) texts.push(page.og.description);
  }
  if (crawl?.startUrl) texts.push(String(crawl.startUrl));
  return extractSuggestKeywords(texts, { ownDomain, max: 6 });
}

/** Extract hostname candidates from ad landing/text fields. */
export function domainsFromAdRecord(ad) {
  const out = [];
  const seen = new Set();
  const push = (raw) => {
    const d = normalizeDomain(raw);
    if (!d || seen.has(d) || isBlockedSuggestHost(d)) return;
    seen.add(d);
    out.push(d);
  };
  push(ad?.landingPage);
  const blob = [ad?.landingPage, ad?.text, ad?.headline, ad?.topic, ad?.advertiser]
    .filter(Boolean)
    .join(' ');
  const re = /\b(?:https?:\/\/)?(?:www\.)?([a-z0-9][a-z0-9.-]{1,60}\.[a-z]{2,})\b/gi;
  let m;
  while ((m = re.exec(blob))) {
    push(m[1]);
  }
  return out;
}

/**
 * Merge channel hit counts into ranked suggestions.
 * @param {Map<string, { count: number, sources: Set<string>, sample?: string }>} bag
 * @param {string} ownDomain
 * @param {number} [max]
 */
export function rankCompetitorSuggestions(bag, ownDomain = '', max = MAX_SUGGESTIONS) {
  const own = normalizeDomain(ownDomain);
  const ownBrand = brandKeywordFromDomain(own);
  const rows = [];
  for (const [domain, info] of bag.entries()) {
    if (!domain || domain === own) continue;
    if (ownBrand && brandKeywordFromDomain(domain) === ownBrand) continue;
    if (isBlockedSuggestHost(domain)) continue;
    const sources = [...(info.sources || [])];
    const count = Number(info.count) || 0;
    const score = Math.min(1, count * 0.18 + sources.length * 0.12);
    rows.push({
      domain,
      score: Number(score.toFixed(2)),
      count,
      sources,
      reason: info.sample || sources.join('+') || 'library'
    });
  }
  rows.sort((a, b) => b.score - a.score || b.count - a.count || a.domain.localeCompare(b.domain));
  return rows.slice(0, Math.min(MAX_SUGGESTIONS, Math.max(1, max)));
}

function addSuggestionHit(bag, domain, source, sample) {
  const d = normalizeDomain(domain);
  if (!d || isBlockedSuggestHost(d)) return;
  let row = bag.get(d);
  if (!row) {
    row = { count: 0, sources: new Set(), sample: '' };
    bag.set(d, row);
  }
  row.count += 1;
  row.sources.add(source);
  if (!row.sample && sample) row.sample = String(sample).slice(0, 120);
}

/**
 * Jaccard-ish overlap on tokens; boost if own brand keyword appears in competitor text.
 * @returns {{ score: number, reason: string }}
 */
export function scoreAdOverlap(ownText, competitorText, ownBrandKeyword = '') {
  const a = new Set(tokenizeAdText(ownText));
  const b = new Set(tokenizeAdText(competitorText));
  if (!a.size || !b.size) {
    const brand = String(ownBrandKeyword || '').toLowerCase();
    const hay = String(competitorText || '').toLowerCase();
    if (brand && brand.length >= 3 && hay.includes(brand)) {
      return { score: 0.35, reason: 'brand_in_competitor' };
    }
    return { score: 0, reason: 'no_tokens' };
  }
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  const union = a.size + b.size - inter;
  let score = union > 0 ? inter / union : 0;
  const brand = String(ownBrandKeyword || '').toLowerCase();
  const hay = String(competitorText || '').toLowerCase();
  let reason = inter > 0 ? 'token_overlap' : 'no_overlap';
  if (brand && brand.length >= 3 && hay.includes(brand)) {
    score = Math.min(1, score + 0.25);
    reason = inter > 0 ? 'token_and_brand' : 'brand_in_competitor';
  }
  return { score, reason };
}

/** True when scraped “ad text” is library chrome, not creative copy. */
export function isJunkAdText(text) {
  const t = String(text || '').trim();
  if (t.length < 24) return true;
  if (/Bibliotheks-ID|Library ID|Kategorien|Dropdown|Anzeigendetails|Werbeanzeigen verwenden|mehrere Versionen|EU-Transparenz/i.test(t)) {
    return true;
  }
  // Google listing often only has "Brand Bestätigt"
  if (/^[\wÄÖÜäöüß .&-]+\s+Bestätigt$/i.test(t)) return true;
  return false;
}

function adOverlapBlob(ad, domain) {
  if (isJunkAdText(ad?.text)) {
    return [ad?.headline, ad?.advertiser, ad?.topic, ad?.format].filter(Boolean).join(' ');
  }
  return [ad?.headline, ad?.text, ad?.advertiser, ad?.topic, domain].filter(Boolean).join(' ');
}

/**
 * Compare own-domain ads vs competitor ads per channel.
 * Skips junk library chrome; prefers real creative copy for scoring/display.
 */
export function computeOverlap(ownDomain, results, threshold = OVERLAP_THRESHOLD) {
  if (!ownDomain || !results?.[ownDomain]) return [];
  const brand = brandKeywordFromDomain(ownDomain);
  const hits = [];
  const channels = ['google', 'meta', 'tiktok'];
  const seenPair = new Set();

  for (const [domain, channelMap] of Object.entries(results)) {
    if (domain === ownDomain) continue;
    for (const channel of channels) {
      const ownChannel = results[ownDomain]?.[channel];
      const compChannel = channelMap?.[channel];
      if (!ownChannel?.ok || !compChannel?.ok) continue;
      const ownList = (Array.isArray(ownChannel.ads) ? ownChannel.ads : []).filter(
        (a) => !isJunkAdText(a.text) || a.previewUrl || a.headline || a.topic
      );
      const compList = (Array.isArray(compChannel.ads) ? compChannel.ads : []).filter(
        (a) => !isJunkAdText(a.text) || a.previewUrl || a.headline || a.topic
      );
      for (const ownAd of ownList.slice(0, 25)) {
        const ownBlob = adOverlapBlob(ownAd, ownDomain);
        if (tokenizeAdText(ownBlob).length < 2 && !ownAd.previewUrl) continue;
        for (const compAd of compList.slice(0, 25)) {
          const compBlob = adOverlapBlob(compAd, domain);
          if (tokenizeAdText(compBlob).length < 2 && !compAd.previewUrl) continue;
          const { score, reason } = scoreAdOverlap(ownBlob, compBlob, brand);
          if (score < threshold) continue;
          // Dedupe near-identical pairs (same creatives / same junk)
          const dedupeKey = [
            channel,
            domain,
            (ownAd.text || ownAd.headline || ownAd.id || '').slice(0, 80),
            (compAd.text || compAd.headline || compAd.id || '').slice(0, 80)
          ].join('|');
          if (seenPair.has(dedupeKey)) continue;
          seenPair.add(dedupeKey);

          const ownDisplay =
            (!isJunkAdText(ownAd.text) && ownAd.text) ||
            ownAd.headline ||
            [ownAd.topic, ownAd.format].filter(Boolean).join(' · ') ||
            null;
          const compDisplay =
            (!isJunkAdText(compAd.text) && compAd.text) ||
            compAd.headline ||
            [compAd.topic, compAd.format].filter(Boolean).join(' · ') ||
            null;

          hits.push({
            channel,
            competitor: domain,
            ownAdId: ownAd.id || null,
            competitorAdId: compAd.id || null,
            score: Math.round(score * 100) / 100,
            reason,
            ownPreviewUrl: ownAd.previewUrl || null,
            competitorPreviewUrl: compAd.previewUrl || null,
            ownAdvertiser: ownAd.advertiser || null,
            competitorAdvertiser: compAd.advertiser || null,
            ownText: (ownDisplay || '').slice(0, 220) || null,
            competitorText: (compDisplay || '').slice(0, 220) || null,
            ownDetailUrl: ownAd.detailUrl || null,
            competitorDetailUrl: compAd.detailUrl || null
          });
        }
      }
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, 24);
}

function emptyChannel(channel, sourceUrl, error, warnings = []) {
  return {
    channel,
    ok: false,
    error: error || null,
    sourceUrl: sourceUrl || null,
    summary: { adCountApprox: null, advertiserCount: 0, note: null },
    advertisers: [],
    ads: [],
    warnings
  };
}

async function dismissCookieBanners(page) {
  try {
    const labels = [
      /alle cookies erlauben/i,
      /alle zulassen/i,
      /allow all/i,
      /accept all/i,
      /nur erforderliche/i,
      /essential only/i,
      /ablehnen/i,
      /decline/i
    ];
    const buttons = await page.$$('button, [role="button"], [aria-label]');
    for (const btn of buttons.slice(0, 40)) {
      const text = ((await btn.innerText().catch(() => '')) || (await btn.getAttribute('aria-label').catch(() => '')) || '').trim();
      if (!text || text.length > 80) continue;
      if (labels.some((re) => re.test(text))) {
        await btn.click({ timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(800);
        break;
      }
    }
  } catch {
    // ignore
  }
}

async function enrichGoogleCreative(page, ad) {
  if (!ad?.detailUrl) return ad;
  try {
    await page.goto(ad.detailUrl, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForTimeout(2800);
    const detail = await page.evaluate(() => {
      const text = document.body?.innerText || '';
      const format = (text.match(/Format:\s*([^\n]+)/i) || [])[1]?.trim() || null;
      const topic =
        (text.match(/Thema\s*\([^)]*\):\s*([^\n]+)/i) || [])[1]?.trim() ||
        (text.match(/Thema[^\n]*:\s*([^\n]+)/i) || [])[1]?.trim() ||
        null;
      const startedAt =
        (text.match(/Erste Auslieferung[^\n]*:\s*([^\n]+)/i) || [])[1]?.trim() || null;
      const lastSeen =
        (text.match(/Zuletzt ausgeliefert:\s*([^\n]+)/i) || [])[1]?.trim() || null;
      const advertiser =
        (text.match(/keyboard_arrow_right\n([^\n]+)\nkeyboard_arrow_right/i) || [])[1]?.trim() ||
        (text.match(/Anzeigendetails\n([^\n]+)/i) || [])[1]?.trim() ||
        null;
      const imgs = [...document.querySelectorAll('img[src*="simgad"]')]
        .map((img) => img.currentSrc || img.src)
        .filter(Boolean);
      // Prefer largest-looking creative (skip tiny UI)
      let previewUrl = imgs[0] || null;
      let bestArea = 0;
      for (const img of document.querySelectorAll('img[src*="simgad"]')) {
        const area = (img.naturalWidth || img.width || 0) * (img.naturalHeight || img.height || 0);
        if (area > bestArea) {
          bestArea = area;
          previewUrl = img.currentSrc || img.src;
        }
      }
      return { format, topic, startedAt, lastSeen, advertiser, previewUrl };
    });
    const headlineParts = [detail.format, detail.topic].filter(Boolean);
    const headline = headlineParts.length ? headlineParts.join(' · ') : null;
    const textParts = [];
    if (detail.topic) textParts.push(detail.topic);
    if (detail.format) textParts.push(`Format: ${detail.format}`);
    if (detail.lastSeen) textParts.push(`Zuletzt: ${detail.lastSeen}`);
    return {
      ...ad,
      advertiser: detail.advertiser && detail.advertiser !== 'FAQ' ? detail.advertiser : ad.advertiser,
      headline,
      topic: detail.topic,
      format: detail.format,
      startedAt: detail.startedAt || ad.startedAt,
      text: textParts.join(' · ') || headline || ad.text,
      previewUrl: detail.previewUrl || ad.previewUrl
    };
  } catch {
    return ad;
  }
}

async function scrapeGoogle(page, { domain, region }) {
  const sourceUrl = `https://adstransparency.google.com/?region=${encodeURIComponent(region)}&domain=${encodeURIComponent(domain)}`;
  try {
    await page.goto(sourceUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(4200);
    const data = await page.evaluate(() => {
      const text = document.body?.innerText || '';
      const countMatch =
        text.match(/~\s*([\d.,]+)\s*Anzeigen/i) ||
        text.match(/~\s*([\d.,]+)\s*ads?/i) ||
        text.match(/([\d.,]+)\s*Anzeigen/i);
      const parseCount = (raw) => {
        if (!raw) return null;
        const n = Number(String(raw).replace(/\./g, '').replace(/,/g, ''));
        return Number.isFinite(n) ? n : null;
      };
      const confirmedNames = [
        ...new Set(
          [...text.matchAll(/([A-Za-zÄÖÜäöüß0-9][^\n]{1,70})\nBestätigt/g)].map((m) => m[1].trim())
        )
      ].slice(0, 20);

      const creatives = [];
      const seenCr = new Set();
      for (const a of document.querySelectorAll('a[href*="/creative/"]')) {
        const m = a.href.match(/\/advertiser\/(AR\d+)\/creative\/(CR\d+)/);
        if (!m || seenCr.has(m[2])) continue;
        seenCr.add(m[2]);
        const root = a.closest('[role="listitem"]') || a.parentElement || a;
        const img =
          a.querySelector('img[src*="simgad"], img[src*="googlesyndication"]') ||
          root.querySelector?.('img[src*="simgad"], img[src*="googlesyndication"]');
        const previewUrl = img?.currentSrc || img?.src || null;
        creatives.push({
          id: m[2],
          advertiserId: m[1],
          detailUrl: a.href.split('#')[0],
          previewUrl
        });
      }

      if (creatives.some((c) => !c.previewUrl)) {
        const thumbs = [...document.querySelectorAll('img[src*="simgad"]')]
          .map((img) => img.currentSrc || img.src)
          .filter(Boolean);
        let ti = 0;
        for (const c of creatives) {
          if (!c.previewUrl && thumbs[ti]) {
            c.previewUrl = thumbs[ti];
            ti += 1;
          }
        }
      }

      const advertiserIds = [...new Set(creatives.map((c) => c.advertiserId))];
      const advertisers = advertiserIds.map((id, i) => ({
        id,
        name: confirmedNames[i] || confirmedNames[0] || null,
        url: `https://adstransparency.google.com/advertiser/${id}?region=${new URL(location.href).searchParams.get('region') || 'DE'}`
      }));
      if (confirmedNames.length && advertisers.length === 1) {
        advertisers[0].name = confirmedNames[0];
      }

      return {
        adCountApprox: parseCount(countMatch?.[1]),
        advertisers,
        creatives: creatives.slice(0, 24),
        confirmedNames,
        noResults: /keine ergebnisse|no results|0\s*anzeigen/i.test(text.slice(0, 2500))
      };
    });

    let ads = data.creatives.map((c) => ({
      id: c.id,
      advertiser: data.advertisers.find((a) => a.id === c.advertiserId)?.name || c.advertiserId,
      advertiserId: c.advertiserId,
      headline: null,
      topic: null,
      format: null,
      text: null,
      startedAt: null,
      platforms: null,
      landingPage: domain,
      detailUrl: c.detailUrl,
      previewUrl: c.previewUrl || null,
      spend: null
    }));

    // Enrich first creatives with detail page (real format/topic + better preview)
    const enrichN = Math.min(8, ads.length);
    for (let i = 0; i < enrichN; i++) {
      ads[i] = await enrichGoogleCreative(page, ads[i]);
    }

    return {
      channel: 'google',
      ok: true,
      error: null,
      sourceUrl,
      summary: {
        adCountApprox: data.adCountApprox,
        advertiserCount: data.advertisers.length || data.confirmedNames.length,
        note: data.noResults && !ads.length ? 'no_results' : null
      },
      advertisers: data.advertisers.length
        ? data.advertisers
        : data.confirmedNames.map((name, i) => ({ id: `name-${i}`, name, url: sourceUrl })),
      ads,
      warnings: []
    };
  } catch (err) {
    return emptyChannel('google', sourceUrl, err?.message || String(err));
  }
}

async function scrapeMeta(page, { keyword, region }) {
  const country = String(region || 'DE').toUpperCase();
  const sourceUrl =
    `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=${encodeURIComponent(country)}` +
    `&q=${encodeURIComponent(keyword)}&search_type=keyword_unordered&media_type=all`;
  try {
    await page.goto(sourceUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(3000);
    await dismissCookieBanners(page);
    await page.waitForTimeout(2000);
    for (let i = 0; i < 3; i++) {
      await page.mouse.wheel(0, 1100);
      await page.waitForTimeout(700);
    }

    const data = await page.evaluate(() => {
      const bodyText = document.body?.innerText || '';
      const countMatch =
        bodyText.match(/~\s*([\d.,]+)\s*(?:Ergebnis|Ergebnisse|result|results)/i) ||
        bodyText.match(/([\d.,]+)\s*(?:Ergebnis|Ergebnisse|result|results)/i);
      const parseCount = (raw) => {
        if (!raw) return null;
        const n = Number(String(raw).replace(/\./g, '').replace(/,/g, ''));
        return Number.isFinite(n) ? n : null;
      };

      const chromeRe =
        /Bibliotheks-ID|Library ID|Kategorien|Plattformen|EU-Transparenz|Dropdown|Anzeigendetails|Werbeanzeigen verwenden|mehrere Versionen|Sortieren|Filter|Details ansehen|Aktiv-Status|Diese Ergebnisse|Keyword|Jetzt bewerben|Apply Now|Zum Instagram|Zum Facebook/i;

      const idEls = [...document.querySelectorAll('*')].filter((el) => {
        for (const n of el.childNodes) {
          if (n.nodeType === 3 && /Bibliotheks-ID:|Library ID:/i.test(n.textContent || '')) return true;
        }
        return false;
      });

      const ads = [];
      const seen = new Set();
      for (const el of idEls) {
        let card = el;
        for (let i = 0; i < 12 && card.parentElement; i++) {
          card = card.parentElement;
          const t = card.innerText || '';
          if (t.length > 200 && t.length < 5000 && /Anzeigendetails|See ad details|Anzeige|Sponsored|Gesponsert/i.test(t)) {
            break;
          }
        }
        const text = card.innerText || '';
        const id = (text.match(/(?:Bibliotheks-ID:|Library ID:)\s*(\d+)/i) || [])[1];
        if (!id || seen.has(id)) continue;
        seen.add(id);

        const startedAt =
          (text.match(/Seit dem\s+([^\n]+?)\s+ausgeliefert/i) || [])[1] ||
          (text.match(/Started running on\s+([^\n]+)/i) || [])[1] ||
          null;

        const imgs = [...card.querySelectorAll('img')]
          .map((img) => ({
            src: img.currentSrc || img.src || '',
            w: img.naturalWidth || img.width || 0,
            h: img.naturalHeight || img.height || 0
          }))
          .filter(
            (i) =>
              i.src.startsWith('http') &&
              i.w >= 100 &&
              !/emoji|rsrc\.php|static\.xx|s150x150|s50x50|s60x60/i.test(i.src)
          );
        let previewUrl = imgs.sort((a, b) => b.w * b.h - a.w * a.h)[0]?.src || null;
        if (!previewUrl) {
          const video = card.querySelector('video');
          previewUrl = video?.getAttribute('poster') || video?.currentSrc || null;
        }
        if (previewUrl && /rsrc\.php|static\.xx\.fbcdn\.net\/rsrc/i.test(previewUrl)) {
          previewUrl = null;
        }

        const lines = text
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l && l !== '​');
        let advertiser = null;
        const sponsoredIdx = lines.findIndex((l) => /^(Anzeige|Sponsored|Gesponsert)$/i.test(l));
        if (sponsoredIdx > 0) advertiser = lines[sponsoredIdx - 1];

        const start = Math.max(
          sponsoredIdx,
          lines.findIndex((l) => /Anzeigendetails ansehen|See ad details/i.test(l))
        );
        const copy = [];
        for (let i = start + 1; i < lines.length; i++) {
          const l = lines[i];
          if (chromeRe.test(l)) continue;
          if (/^(Aktiv|Active|Plattformen|Platforms|EU-Transparenz)$/i.test(l)) continue;
          if (l === advertiser) continue;
          if (/^\d+:\d+/.test(l)) continue;
          if (/\.(COM|DE|AT|ME|NET)$/i.test(l) && l.length < 40) continue;
          if (l.length < 8) continue;
          copy.push(l);
          if (copy.join(' ').length > 360) break;
        }

        const headline = copy[0] || null;
        const body = copy.join(' ').replace(/\s+/g, ' ').trim().slice(0, 360) || null;
        const landing =
          (text.match(/\b([A-Z0-9-]+\.(?:COM|DE|AT|CH|NET|ORG|IO|ME))\b/i) || [])[1]?.toLowerCase() || null;

        ads.push({
          id,
          advertiser,
          advertiserId: id,
          headline,
          text: body,
          startedAt: startedAt?.trim() || null,
          platforms: null,
          landingPage: landing,
          detailUrl: `https://www.facebook.com/ads/library/?id=${id}`,
          previewUrl,
          spend: null
        });
        if (ads.length >= 30) break;
      }

      return {
        adCountApprox: parseCount(countMatch?.[1]) ?? (ads.length || null),
        ads,
        captcha: /Sicherheitscheck|security check|confirm you.?re human/i.test(bodyText.slice(0, 2000))
      };
    });

    if (data.captcha && !data.ads.length) {
      return emptyChannel('meta', sourceUrl, 'captcha_or_block', ['Meta showed a security check; retry later.']);
    }

    const advertisersMap = new Map();
    for (const ad of data.ads) {
      const key = ad.advertiser || ad.id;
      if (!advertisersMap.has(key)) {
        advertisersMap.set(key, {
          id: ad.id,
          name: ad.advertiser,
          url: ad.detailUrl
        });
      }
    }

    return {
      channel: 'meta',
      ok: true,
      error: null,
      sourceUrl,
      summary: {
        adCountApprox: data.adCountApprox,
        advertiserCount: advertisersMap.size,
        note: data.ads.length ? null : 'no_results'
      },
      advertisers: [...advertisersMap.values()],
      ads: data.ads,
      warnings: data.captcha ? ['Partial results; security check may limit depth.'] : []
    };
  } catch (err) {
    return emptyChannel('meta', sourceUrl, err?.message || String(err));
  }
}

async function scrapeTiktok(page, { keyword, region }) {
  const sourceUrl = `https://library.tiktok.com/ads?region=${encodeURIComponent(region)}&q=${encodeURIComponent(keyword)}`;
  try {
    await page.goto(sourceUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(5000);

    const data = await page.evaluate(() => {
      const text = document.body?.innerText || '';
      const captcha =
        /dieselbe Form|same shape|Wähle zwei|select two|captcha|verify you are human/i.test(text);
      const totalMatch =
        text.match(/Anzeigen gesamt:\s*([\d.,]+)/i) ||
        text.match(/Total ads:\s*([\d.,]+)/i) ||
        text.match(/Ads?\s*total:\s*([\d.,]+)/i);
      const parseCount = (raw) => {
        if (raw == null) return null;
        const n = Number(String(raw).replace(/\./g, '').replace(/,/g, ''));
        return Number.isFinite(n) ? n : null;
      };

      const ads = [];
      const cards = [...document.querySelectorAll('[class*="ad"], [class*="Card"], article, li')];
      for (const el of cards.slice(0, 50)) {
        const t = (el.innerText || '').trim().replace(/\s+/g, ' ');
        if (t.length < 40 || t.length > 800) continue;
        if (/Hilfecenter|Nutzungsbedingungen|Datenschutz/i.test(t)) continue;
        const img = el.querySelector?.('img[src^="http"], video');
        const previewUrl =
          img?.tagName === 'VIDEO'
            ? img.getAttribute('poster') || img.currentSrc || null
            : img?.currentSrc || img?.src || null;
        ads.push({
          id: null,
          advertiser: null,
          text: t.slice(0, 280),
          startedAt: null,
          platforms: 'tiktok',
          landingPage: null,
          detailUrl: location.href,
          previewUrl: previewUrl || null,
          spend: null
        });
      }

      return {
        captcha,
        adCountApprox: parseCount(totalMatch?.[1]),
        ads: ads.slice(0, 20)
      };
    });

    if (data.captcha) {
      return emptyChannel('tiktok', sourceUrl, 'captcha', [
        'TikTok Commercial Content Library showed a captcha. Open the source URL in a browser or retry later.'
      ]);
    }

    return {
      channel: 'tiktok',
      ok: true,
      error: null,
      sourceUrl,
      summary: {
        adCountApprox: data.adCountApprox,
        advertiserCount: 0,
        note: data.adCountApprox === 0 || !data.ads.length ? 'no_results_or_empty' : null
      },
      advertisers: [],
      ads: data.ads,
      warnings: []
    };
  } catch (err) {
    return emptyChannel('tiktok', sourceUrl, err?.message || String(err));
  }
}

/**
 * Multi-domain paid analyze.
 * @param {{
 *   ownDomain?: string,
 *   domains?: string[]|string,
 *   domain?: string,
 *   channels?: string[],
 *   region?: string,
 *   onProgress?: (p: { domain: string, channel: string, done: number, total: number }) => void
 * }} opts
 */
export async function analyzePaidCompetitor(opts = {}) {
  const ownDomain = normalizeDomain(opts.ownDomain || '');
  let domains = normalizeDomainList(opts.domains ?? opts.domain, MAX_COMPETITORS);
  if (ownDomain && !domains.includes(ownDomain)) {
    domains = [ownDomain, ...domains].slice(0, MAX_COMPETITORS + 1);
  }
  // Legacy single-domain callers
  if (!domains.length && opts.domain) {
    const d = normalizeDomain(opts.domain);
    if (d) domains = [d];
  }
  if (!domains.length) {
    const err = new Error('invalid_domain');
    err.code = 'invalid_domain';
    throw err;
  }

  const region = String(opts.region || 'DE').toUpperCase().slice(0, 8) || 'DE';
  let wanted = Array.isArray(opts.channels)
    ? opts.channels.map((c) => String(c).toLowerCase())
    : ['google', 'meta', 'tiktok'];
  wanted = [...new Set(wanted.filter((c) => CHANNELS.has(c)))];
  if (!wanted.length) wanted = ['google', 'meta', 'tiktok'];

  const chromePath = findLocalBrowserPath();
  if (!chromePath) {
    const err = new Error('chrome_unavailable');
    err.code = 'chrome_unavailable';
    throw err;
  }

  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });

  const context = await browser.newContext({
    userAgent: USER_AGENT,
    locale: 'de-DE',
    viewport: { width: 1400, height: 1000 },
    ignoreHTTPSErrors: true
  });
  const page = await context.newPage();

  /** @type {Record<string, Record<string, object>>} */
  const results = {};
  const total = domains.length * wanted.length;
  let done = 0;

  try {
    for (const domain of domains) {
      results[domain] = {};
      const keyword = brandKeywordFromDomain(domain) || domain;
      for (const ch of wanted) {
        if (typeof opts.onProgress === 'function') {
          try {
            opts.onProgress({ domain, channel: ch, done, total });
          } catch {
            // ignore
          }
        }
        if (ch === 'google') results[domain].google = await scrapeGoogle(page, { domain, region });
        else if (ch === 'meta') results[domain].meta = await scrapeMeta(page, { keyword, region });
        else if (ch === 'tiktok') results[domain].tiktok = await scrapeTiktok(page, { keyword, region });
        done += 1;
      }
    }
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }

  const competitors = domains.filter((d) => d !== ownDomain);
  const overlap = ownDomain ? computeOverlap(ownDomain, results) : [];

  // Legacy-compatible single-domain shape when only one domain and no ownDomain flag usage
  const primary = ownDomain || domains[0];
  const primaryChannels = results[primary] || {};

  return {
    ownDomain: ownDomain || null,
    domains: competitors.length ? competitors : domains.filter((d) => d !== ownDomain),
    allDomains: domains,
    region,
    fetchedAt: new Date().toISOString(),
    results,
    overlap,
    // Back-compat for older UI that expected { domain, keyword, channels }
    domain: primary,
    keyword: brandKeywordFromDomain(primary) || primary,
    channels: primaryChannels
  };
}

/**
 * Suggest competitor domains via Ad Libraries only (no SERP).
 * Seeds queries from crawl keywords + own-domain Google ad topics, then Meta/TikTok keyword search.
 * @param {{
 *   ownDomain: string,
 *   crawl?: object|null,
 *   keywords?: string[],
 *   region?: string,
 *   channels?: string[],
 *   max?: number,
 *   onProgress?: (p: object) => void
 * }} opts
 */
export async function suggestPaidCompetitors(opts = {}) {
  const ownDomain = normalizeDomain(opts.ownDomain || '');
  if (!ownDomain) {
    const err = new Error('invalid_domain');
    err.code = 'invalid_domain';
    throw err;
  }

  const region = String(opts.region || 'DE').toUpperCase().slice(0, 8) || 'DE';
  let wanted = Array.isArray(opts.channels)
    ? opts.channels.map((c) => String(c).toLowerCase())
    : ['google', 'meta', 'tiktok'];
  wanted = [...new Set(wanted.filter((c) => CHANNELS.has(c)))];
  if (!wanted.length) wanted = ['google', 'meta', 'tiktok'];

  const crawlKeywords = extractSuggestKeywordsFromCrawl(opts.crawl, ownDomain);
  const manualKeywords = extractSuggestKeywords(opts.keywords || [], { ownDomain, max: 6 });
  /** @type {string[]} */
  let keywords = [];
  const seenKw = new Set();
  for (const kw of [...manualKeywords, ...crawlKeywords, brandKeywordFromDomain(ownDomain)]) {
    const k = String(kw || '').trim().toLowerCase();
    if (!k || k.length < 3 || seenKw.has(k)) continue;
    seenKw.add(k);
    keywords.push(k);
  }

  const chromePath = findLocalBrowserPath();
  if (!chromePath) {
    const err = new Error('chrome_unavailable');
    err.code = 'chrome_unavailable';
    throw err;
  }

  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });
  const context = await browser.newContext({
    userAgent: USER_AGENT,
    locale: 'de-DE',
    viewport: { width: 1400, height: 1000 },
    ignoreHTTPSErrors: true
  });
  const page = await context.newPage();

  /** @type {Map<string, { count: number, sources: Set<string>, sample?: string }>} */
  const bag = new Map();
  /** @type {string[]} */
  const warnings = [];
  /** @type {object[]} */
  const steps = [];

  const emit = (payload) => {
    if (typeof opts.onProgress === 'function') {
      try {
        opts.onProgress(payload);
      } catch {
        // ignore
      }
    }
  };

  try {
    // 1) Own-domain Google topics → extra keyword seeds + never treat self as competitor
    if (wanted.includes('google')) {
      emit({ phase: 'google_own', keyword: ownDomain });
      const googleOwn = await scrapeGoogle(page, { domain: ownDomain, region });
      steps.push({ channel: 'google', query: ownDomain, ok: googleOwn.ok, adCount: googleOwn.ads?.length || 0 });
      if (googleOwn.warnings?.length) warnings.push(...googleOwn.warnings);
      if (!googleOwn.ok && googleOwn.error) warnings.push(`google:${googleOwn.error}`);
      const topicTexts = (googleOwn.ads || []).flatMap((ad) => [ad.topic, ad.headline, ad.text]);
      for (const kw of extractSuggestKeywords(topicTexts, { ownDomain, max: 4 })) {
        if (!seenKw.has(kw)) {
          seenKw.add(kw);
          keywords.push(kw);
        }
      }
    }

    keywords = keywords.slice(0, MAX_SUGGEST_KEYWORDS);
    if (!keywords.length) keywords = [brandKeywordFromDomain(ownDomain) || ownDomain];

    // 2) Meta / TikTok keyword library search → landing domains
    for (const keyword of keywords) {
      if (wanted.includes('meta')) {
        emit({ phase: 'meta', keyword });
        const meta = await scrapeMeta(page, { keyword, region });
        steps.push({ channel: 'meta', query: keyword, ok: meta.ok, adCount: meta.ads?.length || 0 });
        if (meta.warnings?.length) warnings.push(...meta.warnings);
        if (!meta.ok && meta.error) warnings.push(`meta:${meta.error}`);
        for (const ad of meta.ads || []) {
          for (const d of domainsFromAdRecord(ad)) {
            addSuggestionHit(bag, d, 'meta', ad.advertiser || ad.headline || keyword);
          }
        }
      }
      if (wanted.includes('tiktok')) {
        emit({ phase: 'tiktok', keyword });
        const tiktok = await scrapeTiktok(page, { keyword, region });
        steps.push({ channel: 'tiktok', query: keyword, ok: tiktok.ok, adCount: tiktok.ads?.length || 0 });
        if (tiktok.warnings?.length) warnings.push(...tiktok.warnings);
        if (!tiktok.ok && tiktok.error) warnings.push(`tiktok:${tiktok.error}`);
        for (const ad of tiktok.ads || []) {
          for (const d of domainsFromAdRecord(ad)) {
            addSuggestionHit(bag, d, 'tiktok', ad.text || keyword);
          }
        }
      }
    }
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }

  const max = Number(opts.max) > 0 ? Number(opts.max) : MAX_SUGGESTIONS;
  const suggestions = rankCompetitorSuggestions(bag, ownDomain, max);

  return {
    ownDomain,
    keywords,
    region,
    fetchedAt: new Date().toISOString(),
    suggestions,
    steps,
    warnings: [...new Set(warnings)].slice(0, 12)
  };
}

export { MAX_COMPETITORS, MAX_SUGGESTIONS, OVERLAP_THRESHOLD };
