# Architecture — Site Check Ultra

**Status:** binding  
**Stack:** Node/Express + Vanilla JS SPA (no Next/React)

## Layers

```
Browser (public/)  →  Express API (server.js)  →  CrawlManager (lib/crawler.js)
                                                 →  store (data/crawls/*.json + *.summary.json)
                                                 →  analyzer / scorer / exporter / pagespeed / session-login
```

## Crawl pipeline
1. `POST /api/crawls` validates URL, mode, session, PageSpeed options
2. `CrawlManager` discovers sitemap, enqueues URLs (site | single | path-prefix)
3. Workers fetch/analyze pages; optional Playwright render
4. Post-crawl: PageSpeed sample/all (Playwright mobile+desktop, 60/40 overall)
5. Persist full crawl JSON + lightweight `.summary.json` for list views
6. SSE stream + optional link/redirect checks

## Auth
- Basic Auth: per-request credentials on crawl
- Session: `POST /api/session/login` → Playwright form login → cookies in RAM Map (TTL 2h)

## PageSpeed
- Local metrics only (no Google PSI API)
- Shared browser; mobile+desktop measured in parallel per URL

## UI
- Single-page `public/index.html` + `app.js` / `styles.css`
- Views: Welcome, Seiten, Audit, Links, Redirects, drawer deep-links
