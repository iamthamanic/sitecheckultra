# Composition Gate: pagespeed-image-weight

- HEAD_SHA: e3794d070420c9c061b618ed271166393d244a97
- Verdict: CLEAR
- Date: 2026-11-30

## Producer → consumer hops

1. `measureOnce` (Playwright viewport) → image responses + Performance `img` entries → `summarizeImageBytes` → fields on `mobile` / `desktop`
2. `measurePageSpeed` → `page.pageSpeed` (one object per measured page) → `scorePage` issues (`heavy_images_mobile`, …)
3. Crawl loop → `psResults` (once per measured URL) → `pageSpeedSummary` averages (`mobileImageKb`, `desktopImageKb`, `heavyImagePages`) once
4. Consumers (same source of truth): Audit banner, drawer SEO „Bild-Gewicht“, table columns, CSV/Excel export, HTML report

## Cardinality

- Image-weight facts: **once per measured page per viewport** (not per srcset candidate)
- Summary averages: **once per crawl** after PageSpeed phase
- No bulk fan-out / webhook / mail side-effects

## Simulations

- N-actors: single local crawl process; no shared mutable image queue
- Invalid/missing: empty/null entries → `imageKbTotal: 0`; Sample pages without measurement stay without weight fields; UI shows Sample/Hinweis
- Dual consumers: Scorer + UI + Export read `page.pageSpeed.mobile.imageKbTotal` / `heavyImages` — same fields, no alternate shadow totals

## Notes

Crawl HTML renderer still aborts images (unchanged). Only PageSpeed phase loads images for weight. Cross-origin without Content-Length may under-count (best effort) — fail-soft, no crash.
