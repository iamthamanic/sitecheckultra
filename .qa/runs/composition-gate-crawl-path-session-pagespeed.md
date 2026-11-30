# Composition Gate: crawl-path-session-pagespeed

- HEAD_SHA: fa4212c058d880c5ce862ad7b79a596cd6c91c3d (updated at commit)
- Verdict: CLEAR
- Date: 2026-11-30

## Producer → consumer hops

1. UI `sessionId` → `POST /api/crawls` → `getSession` → auth cookies (one session, one crawl)
2. Crawl pages → `pickPageSpeedSamples` → `measurePageSpeed` (mobile∥desktop) → `page.pageSpeed` → `scorePage`
3. `pageSpeedSummary` averages once; Audit UI + columns read same fields
4. `saveCrawl` → full JSON + `.summary.json` → `listCrawls` / `GET /api/crawls` (no full-page parse)

## Simulations

- N-actors: single local user; session map keyed by opaque id
- Invalid/missing: bad sessionId fails closed; login rate-limited (10/min/IP)
- Dual consumers: Link/Redirect checks use resolveAuthAsync; list view does not load pages[]

## Notes

Passwords not persisted; cookies RAM-only (TTL 2h). Summary sidecars for list performance.
