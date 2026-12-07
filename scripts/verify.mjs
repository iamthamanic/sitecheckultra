/**
 * Deterministic smoke + unit checks for Site Check Ultra (test-gate / npm run verify).
 */
import { pathMatchesPrefix } from '../lib/crawler.js';
import { parseSrcsetUrls } from '../lib/analyzer.js';
import { classifyImageSizes } from '../lib/image-sizes.js';
import {
  brandKeywordFromDomain,
  computeOverlap,
  domainsFromAdRecord,
  extractSuggestKeywords,
  extractSuggestKeywordsFromCrawl,
  isBlockedSuggestHost,
  isJunkAdText,
  normalizeDomain,
  normalizeDomainList,
  rankCompetitorSuggestions,
  scoreAdOverlap
} from '../lib/paid-competitor.js';
import { combinePageSpeedScores, pickPageSpeedSamples, summarizeImageBytes } from '../lib/pagespeed.js';
import { buildCrawlSummary } from '../lib/store.js';

let failed = 0;

function assert(cond, msg) {
  if (!cond) {
    failed += 1;
    console.error('FAIL:', msg);
  } else {
    console.log('ok:', msg);
  }
}

assert(pathMatchesPrefix('/kundenportal/x', '/kundenportal') === true, 'path prefix match');
assert(pathMatchesPrefix('/kundenportal', '/kundenportal') === true, 'path exact match');
assert(pathMatchesPrefix('/kundenportal-alt', '/kundenportal') === false, 'path prefix no false positive');
assert(pathMatchesPrefix('/other', '/kundenportal') === false, 'path unrelated');

assert(combinePageSpeedScores(80, 100) === 88, 'pagespeed 60/40 combine');
assert(combinePageSpeedScores(null, 50) === 50, 'pagespeed desktop-only');
assert(combinePageSpeedScores(70, null) === 70, 'pagespeed mobile-only');

const imgSum = summarizeImageBytes([
  { url: 'https://ex.de/a-small.webp', bytes: 40 * 1024 },
  { url: 'https://ex.de/b-heavy.jpg', bytes: 280 * 1024 },
  { url: 'https://ex.de/c-heavy.jpg', bytes: 120 * 1024 },
  { url: 'https://ex.de/d-zero.png', bytes: 0 }
]);
assert(imgSum.imageCount === 4, 'image weight count');
assert(imgSum.imageKbTotal === 440, 'image weight total kb');
assert(imgSum.heavyImages.length === 2, 'heavy images >=100kb only');
assert(imgSum.heavyImages[0].url.includes('b-heavy'), 'heavy sorted desc');
assert(summarizeImageBytes([]).imageKbTotal === 0, 'empty image weight');
assert(summarizeImageBytes(null).imageCount === 0, 'null image weight');

assert(JSON.stringify(parseSrcsetUrls('a.webp 1x, b.webp 2x')) === JSON.stringify(['a.webp', 'b.webp']), 'srcset parse');
const inv = classifyImageSizes([
  { url: 'https://ex.de/small.webp', kb: 40 },
  { url: 'https://ex.de/big.jpg', kb: 180 },
  { url: 'https://ex.de/unknown.png', kb: null }
]);
assert(inv.imagesHeavyCount === 1, 'inventory heavy >=100kb');
assert(inv.images[0].url.includes('big'), 'inventory sorted desc');
assert(inv.imagesKbTotal === 220, 'inventory kb total known only');
assert(classifyImageSizes([]).imagesHeavyCount === 0, 'empty inventory');

const pages = Array.from({ length: 50 }, (_, i) => ({
  url: `https://ex.de/p${i}`,
  status: 200,
  contentType: 'text/html',
  path: `/p${i}`
}));
const sample = pickPageSpeedSamples(pages, 10);
assert(sample.length === 10, 'sample size 10');
assert(sample[0].url === pages[0].url, 'sample keeps start page');

const summary = buildCrawlSummary({
  id: 'crawl_x',
  startUrl: 'https://ex.de/',
  origin: 'https://ex.de',
  siteIcon: 'https://ex.de/i.png',
  mode: 'path',
  status: 'done',
  createdAt: '2026-01-01T00:00:00.000Z',
  pages: [{}, {}, {}],
  progress: { done: 3 },
  linkCheck: { brokenCount: 1 },
  redirectChecks: [{}, {}],
  pageSpeedMode: 'sample',
  pageSpeedSampleSize: 10
});
assert(summary.pageCount === 3, 'summary pageCount');
assert(summary.brokenLinkCount === 1, 'summary broken links');
assert(!('pages' in summary), 'summary has no pages array');

assert(normalizeDomain('https://www.Platzda.de/path') === 'platzda.de', 'paid normalize domain');
assert(normalizeDomain('') === '', 'paid empty domain');
assert(brandKeywordFromDomain('platzda.de') === 'platzda', 'paid brand keyword');
assert(brandKeywordFromDomain('shop.example.co.uk') === 'example', 'paid brand multi-tld');
assert(
  JSON.stringify(normalizeDomainList('a.de, b.de b.de\nc.de')) === JSON.stringify(['a.de', 'b.de', 'c.de']),
  'paid domain list unique'
);
assert(normalizeDomainList('a.de,b.de,c.de,d.de,e.de,f.de').length === 5, 'paid domain list max 5');
const ovBrand = scoreAdOverlap('wir verkaufen räder', 'platzda sommeraktion jetzt buchen', 'platzda');
assert(ovBrand.score >= 0.15, 'paid overlap brand boost');
const ovTokens = scoreAdOverlap('günstige umzugskartons berlin', 'umzugskartons günstig in berlin bestellen', '');
assert(ovTokens.score >= 0.15, 'paid overlap token match');
const ovNone = scoreAdOverlap('versicherung auto', 'hundefutter premium bio', '');
assert(ovNone.score < 0.15, 'paid overlap unrelated low');
const overlapHits = computeOverlap('own.de', {
  'own.de': {
    google: {
      ok: true,
      ads: [{ id: '1', text: 'günstige umzugskartons berlin', previewUrl: null }]
    }
  },
  'rival.de': {
    google: {
      ok: true,
      ads: [{ id: '2', text: 'umzugskartons günstig berlin liefern', previewUrl: null }]
    }
  }
});
assert(overlapHits.length >= 1, 'paid computeOverlap hits');
assert(isJunkAdText('Bibliotheks-ID: 123 Kategorien Dropdown') === true, 'paid junk library chrome');
assert(isJunkAdText('platzda GmbH Bestätigt') === true, 'paid junk google confirmed');
assert(isJunkAdText('Wir suchen Fahrer für Verkehrssicherung in Berlin ab sofort') === false, 'paid real ad copy');

assert(isBlockedSuggestHost('facebook.com') === true, 'paid suggest blocks facebook');
assert(isBlockedSuggestHost('m.facebook.com') === true, 'paid suggest blocks fb subdomain');
assert(isBlockedSuggestHost('rival-shop.de') === false, 'paid suggest allows normal domain');
const kw = extractSuggestKeywords(
  ['Günstige Hörgeräte Berlin Beratung', 'Hörgeräte Anpassung in Berlin und Brandenburg'],
  { ownDomain: 'meine-hoerakustik.de', max: 4 }
);
assert(kw.includes('hörgeräte') || kw.includes('berlin'), 'paid suggest keywords from text');
assert(!kw.includes('meine'), 'paid suggest drops own brand token');
const crawlKw = extractSuggestKeywordsFromCrawl(
  {
    pages: [
      { path: '/', title: 'Umzugskartons online kaufen', h1Text: 'Umzugskartons', metaDescription: 'Günstige Umzugskartons Berlin' },
      { path: '/preise', title: 'Preise Umzugskartons' }
    ]
  },
  'kartonheld.de'
);
assert(crawlKw.length >= 1, 'paid suggest crawl keywords');
assert(domainsFromAdRecord({ landingPage: 'RIVAL.DE', text: 'Besuche https://www.other-rival.com/jetzt' }).includes('rival.de'), 'paid suggest domain from landing');
assert(domainsFromAdRecord({ text: 'Nur facebook.com Link' }).length === 0, 'paid suggest filters social landing');
const bag = new Map([
  ['alpha.de', { count: 3, sources: new Set(['meta', 'tiktok']), sample: 'Alpha' }],
  ['beta.de', { count: 1, sources: new Set(['meta']), sample: 'Beta' }],
  ['facebook.com', { count: 9, sources: new Set(['meta']), sample: 'FB' }]
]);
const ranked = rankCompetitorSuggestions(bag, 'own.de', 5);
assert(ranked[0].domain === 'alpha.de', 'paid suggest ranks by score');
assert(ranked.every((r) => r.domain !== 'facebook.com'), 'paid suggest rank filters blocked');

if (failed) {
  console.error(`\n${failed} assertion(s) failed`);
  process.exit(1);
}
console.log('\nverify: all checks passed');
