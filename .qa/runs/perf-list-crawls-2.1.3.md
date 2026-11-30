# Performance Investigation (quick) — Site Check Ultra 2.1.3

## Verdict
`GET /api/crawls` was the dominant UI stall (p50 ~1.0–1.5s) because listCrawls parsed full crawl JSON files (up to ~45MB each). Summary sidecars cut warm list to ~1.5ms. PageSpeed per-URL mobile+desktop now runs in parallel (~2× wall-clock saving per URL).

## Test Environment
- Local macOS, Node server :3456, 6 crawl files (~87MB data/), no throttle

## Slowest Interactions
| Rank | Interaction | p50 before | p50 after | Bottleneck | Confidence | Priority |
|------|-------------|------------|-----------|------------|------------|----------|
| 1 | GET /api/crawls (welcome list) | ~1168ms | ~1.5ms | Full JSON parse | PROVEN | P0 |
| 2 | PageSpeed per URL (M+D serial) | ~2× measureOnce | ~1× (parallel) | Serial contexts | STRONG | P1 |
| 3 | GET /api/health | ~1–7ms | ~1ms | n/a | PROVEN | — |

## Scaling Behaviour
not in scope (no load mode)

## Recommended Optimizations
- DONE: `.summary.json` sidecars on save + migrate on list
- DONE: Promise.all mobile/desktop PageSpeed
- P2 later: document streaming for huge single-crawl drawer opens (out of this release)

## Rejected Optimizations
- In-memory only cache without sidecars — lost on restart, still cold-parses 45MB files
- Skipping list entirely — UX needs crawl history

## Validation Plan
`npm run verify`; timed urllib samples of /api/crawls before/after restart with existing data/
