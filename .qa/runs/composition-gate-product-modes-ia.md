# Composition Gate: product-modes-ia

- Verdict: CLEAR
- Date: 2026-12-04

## Producer → consumer hops

1. Hash route / mode button → `state.appMode` (+ link/paid sub-view)
2. `renderAll` → one visible shell (audit | link analyzer | paid)
3. Disavow stub → client-only Blob download (no server fan-out)

## Cardinality

- One active app mode; one link/paid sub-view
- No new API producers; placeholders only

## Notes

Outbound reuses existing link-check tab renderer when a crawl is loaded. Backlinks/Paid have no external data producers yet.
