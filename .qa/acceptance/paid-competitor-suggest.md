# Feature: Paid competitor suggestions (Ad Libraries only)

## Intent
User enters own domain (optionally with an open crawl). Site Check Ultra suggests competitor domains by deriving topic keywords from crawl content (and own-domain Google ad topics), then scraping Meta/TikTok Ad Libraries for advertiser landing domains. No SERP API. User confirms suggestions before Analyze.

## Preconditions
- Chrome/Chromium available for Playwright
- Own domain entered (required)
- Optional: current crawl loaded for richer keywords

## Happy Path
- [ ] „Vorschläge“ with own domain returns scored competitor domain list (or empty with clear message)
- [ ] Crawl keywords feed Meta/TikTok library queries when a crawl is open
- [ ] User selects suggestions → chips filled (max 5) → existing Analyze unchanged
- [ ] Concurrent suggest/analyze blocked with 429 while Playwright busy

## Edge Cases
- Invalid / missing ownDomain → 400
- No crawl → brand keyword + Google own-domain topics only
- Library captcha / empty → suggestions may be empty; warnings returned
- Own domain and social CDNs filtered out of suggestions

## Security Coverage
- SC-01: N/A (local tool, no multi-tenant IDs beyond crawl id sanitize)
- SC-02: ownDomain/crawlId/region/channels validated server-side
- SC-03: shares paid Playwright busy guard + existing `/api/*` rate limit
- SC-06: no client secrets; crawl loaded only by sanitized id from local `data/`

## Implementation Notes
- Endpoint: `POST /api/paid/suggest-competitors` (shares `paidAnalyzeBusy` with analyze)
- Helpers: `extractSuggestKeywords*`, `domainsFromAdRecord`, `rankCompetitorSuggestions`, `suggestPaidCompetitors` in `lib/paid-competitor.js`
- UI: `#btnPaidSuggest` + `#paidSuggestPanel` → chips via existing `addPaidCompetitorChip`
- Pure helpers unit-tested in `scripts/verify.mjs` (`npm run verify` PASS)
- No SERP/LLM dependency — Meta/TikTok keyword library + Google own-domain topics only
