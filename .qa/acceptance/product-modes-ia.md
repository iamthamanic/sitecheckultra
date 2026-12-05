# Feature: Product modes IA (Site Audit / Link Analyzer / Paid Competitor)

## Intent
Introduce three top-level product modes with routes and placeholder views so Site Audit stays crawl-centric while Link Analyzer (outbound + backlinks + disavow) and Paid Competitor (Google/Meta/TikTok) get their own shells for later data wiring.

## Preconditions
- App loads at localhost:3456
- Existing crawl tabs continue to work under Site Audit

## Happy Path
- [ ] Top mode switcher: Site Audit | Link Analyzer | Paid Competitor
- [ ] Site Audit shows existing crawl subnav + tabs when a crawl is open
- [ ] Link Analyzer shows sub-tabs Outbound | Backlinks | Disavow; Outbound reuses current link check when crawl loaded
- [ ] Paid Competitor shows sub-tabs Google | Meta | TikTok with placeholder copy
- [ ] Hash routes deep-link modes (`#/links/backlinks`, `#/paid/meta`, …)
- [ ] Language switcher updates new chrome strings

## Edge Cases
- [ ] No crawl open: Link Analyzer Outbound shows prompt to open/start a crawl
- [ ] Switching mode does not wipe currentCrawl
- [ ] Brand home returns to Site Audit welcome

## Assumptions
- No live Ads/Backlink APIs in this ticket — placeholders + Disavow export stub only
- Tracker detection of Ads pixels remains under Site Audit Scripts

## Implementation Notes
- Files: `public/index.html`, `public/app.js`, `public/styles.css`, `public/i18n.js`
- Mode bar + hash routes (`#/links/*`, `#/paid/*`); Site Audit keeps existing crawl tabs
- Outbound panel moves between `#linksAuditSlot` and `#linkOutboundMount`
- Disavow: download stub `disavow.txt` when selection empty (header comment only)
- Cache-bust `dark-tech-28`

## Composition Gate
- Verdict: CLEAR — UI mode state only; no new producer fan-out
