# Feature: UI i18n English + Turkish (+ German)

<!-- updated for release 2.1.5 -->

## Intent
Make the Site Check Ultra UI available in German (default), English, and Turkish with a polished flag dropdown language switcher in the topbar. Persist choice in localStorage (`scu_ui_lang`).

## Preconditions
- App loads at localhost:3456
- No crawl required for switcher / welcome UI

## Happy Path
- [x] Topbar shows flag dropdown (🇩🇪 DE / 🇬🇧 EN / 🇹🇷 TR) next to Ultra Check
- [x] Default language is German when no localStorage choice
- [x] Switching language updates static UI (welcome, options, tabs, buttons, placeholders) immediately
- [x] Dynamic labels (Sample (N), setting tips, crawl count) follow the active language
- [x] Choice persists across reload
- [x] Dropdown closes on outside click / Escape

## Edge Cases
- [x] Missing translation key falls back to English, then key
- [x] Switching language mid-crawl does not break progress UI
- [x] Keyboard: trigger focusable; aria-expanded / aria-selected reflect state

## Regression
- [x] Crawl start / table / export still work
- [x] PageSpeed Sample (N) cells still render

## Assumptions
- Scorer issue titles stored in crawl JSON stay as generated language; display layer translates known issue IDs when present
- Server API messages may remain DE until a later pass

## Implementation Notes
- Files: `public/i18n.js` (EN/TR/DE), `public/index.html` (data-i18n + flag dropdown), `public/app.js`, `public/styles.css`
- Default: German (`de`); override via localStorage / switcher
- Coverage: topbar, welcome form, options modal, tabs/actions, PageSpeed Sample labels, setting tips
- Follow-up: remaining dynamic German strings (drawer details, error modals, table column defs, scorer issue text) can use same `t()` keys incrementally

## Composition Gate
- Verdict: CLEAR (single-hop UI locale; no producer fan-out)
- Skip reason: n/a — UI-only locale switch, no multi-actor side effects
