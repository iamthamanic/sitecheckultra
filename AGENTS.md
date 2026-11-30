# AGENTS.md — Site Check Ultra

## Stack
- Node.js ≥18, Express (`server.js`), Vanilla JS SPA (`public/`)
- Cheerio crawl/analyze, Playwright-core for JS-render / Session-Login / PageSpeed
- Local data under `data/` (gitignored)

## Ports
- Default: `http://127.0.0.1:3456` (`PORT` env override)
- Keepalive: local `scu-server` launchctl may respawn killed listeners — kill and wait ~2s after API changes

## Validation
```bash
npm run verify          # syntax + unit asserts
node --check server.js
```

## Non-negotiables
- No secrets in repo; crawl credentials stay in RAM (session TTL ~2h) or request body
- Rate-limit `/api/*`; validate crawl modes (`site`|`single`|`path`) and session IDs
- Passwords never logged or persisted in crawl JSON
- Do not commit `data/` crawl dumps

## Branch / release
- Feature work: branch off `main`, PR preferred
- npm package: `sitecheckultra` — bump `package.json` version before publish
- After server API changes: restart process on :3456; UI cache-bust via `?v=` on CSS/JS

## QA workflow
- Acceptance: `.qa/acceptance/`
- Project config: `.qa/project.yaml`
- Ship gate: `@ecc-check` before publish
