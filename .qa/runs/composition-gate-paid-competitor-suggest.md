# Composition gate — paid-competitor-suggest

## Verdict
CLEAR

## Hop chain
1. UI `runPaidSuggest` → `POST /api/paid/suggest-competitors` (ownDomain + optional crawlId)
2. Server validates domain, loads crawl by sanitized id, sets `paidAnalyzeBusy`
3. `suggestPaidCompetitors` → keywords (crawl/manual) → Google own topics → Meta/TikTok ads → domain bag → ranked suggestions
4. UI shows checkboxes → `applyPaidSuggestions` → existing chip list → unchanged `runPaidAnalyze`

## Simulations
- N-actors: single in-flight Playwright via shared busy flag; second call → 429
- Invalid/missing: empty ownDomain → 400; unknown crawlId → 404; blocked hosts filtered
- Two consumers: suggest does not mutate analyze results; apply only writes competitor chips

## Notes
No SERP API; empty library results are a valid empty suggestion list with warnings.
