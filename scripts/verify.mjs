/**
 * Deterministic smoke + unit checks for Site Check Ultra (test-gate / npm run verify).
 */
import { pathMatchesPrefix } from '../lib/crawler.js';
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

if (failed) {
  console.error(`\n${failed} assertion(s) failed`);
  process.exit(1);
}
console.log('\nverify: all checks passed');
