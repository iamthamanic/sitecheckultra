# PRD — Site Check Ultra

**Status:** binding (product intent)

## Problem
Teams need a fast local audit of SEO, AEO, speed, mobile, WCAG 2.2, headings, redirects, schema, tracking, and links — without shipping site credentials to a SaaS.

## Product
Local CLI/desktop-style web UI (`npx sitecheckultra`) that crawls a site and produces scored tables, exports (CSV/XLSX/HTML), and live progress.

## Core capabilities
- Crawl modes: whole site, single URL, path + subpages
- Auth: Basic Auth and form-login session cookies
- Scoring across SEO / AEO / Hygiene / Speed / Mobile / WCAG 2.2
- PageSpeed mobile + desktop (sample sizes 5/10/20 or all pages)
- Link & redirect checks with progress
- Ultra Check modal (redirect list upload XLS/CSV/PDF/TXT)
- Version badge vs npm latest

## Non-goals
- Hosted multi-tenant SaaS
- Full Lighthouse/Google PSI replacement
- Arbitrary custom login flows beyond generic form selectors

## Success
- Crawl + audit usable on staging with Basic Auth or portal login
- List of past crawls stays responsive even when crawl JSON files are large
- Releases publishable as `sitecheckultra` on npm
