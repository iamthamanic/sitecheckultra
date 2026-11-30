# Composition Gate: i18n-lang-switcher

- HEAD_SHA: 46a5ca9113027d07da5fb601978996348f59b86d
- Verdict: CLEAR
- Date: 2026-11-30

## Producer → consumer hops

1. `setLanguage(code)` → localStorage `scu_ui_lang` + in-memory locale
2. `t(key)` / `applyDomI18n` → DOM text / aria / placeholders (single consumer path)
3. `syncLangSwitcher` → flag dropdown trigger + selected option (same language source)

## Cardinality

- Active UI language: **once per session** (one localStorage key)
- No server fan-out; no crawl mutation; no multi-actor side effects

## Simulations

- N-actors: single browser tab; switcher is local UI state only
- Invalid/missing: unknown code → falls back to `de`; missing key → EN then key
- Dual consumers: static DOM + dynamic JS strings both call `t()` — same catalog

## Notes

UI-only feature. No new API routes, no secrets, no crawl JSON schema change.
