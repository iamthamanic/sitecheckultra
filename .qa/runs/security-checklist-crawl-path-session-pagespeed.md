# Security Checklist (diff) — crawl-path-session-pagespeed

- HEAD_SHA: pending-release-2.1.3
- Mode: diff
- Date: 2026-11-30

| ID | Result | Notes |
|----|--------|-------|
| SC-01 | PASS | Session IDs opaque, server-side Map |
| SC-02 | PASS | URL http(s) validation; length limits |
| SC-03 | PASS | Global API rate limit + login 10/min |
| SC-04 | PASS | No open redirect from login |
| SC-06 | PASS | Passwords not logged/persisted in crawl JSON |
