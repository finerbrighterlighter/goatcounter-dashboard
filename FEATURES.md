# Feature map: goatcounter-dashboard (analytics.htunteza.com)

As of 2026-12-19. Live at: https://analytics.htunteza.com (public, no login). Runs on: Cloudflare (Worker `analytics`, Workers Builds deploys from `main`).

## How to check

| Step | Command | Expected result |
|---|---|---|
| 1 | `curl -s -o /dev/null -w '%{http_code}' https://analytics.htunteza.com/` | `200` |
| 2 | `curl -s https://analytics.htunteza.com/api/site` | `200` and JSON with only `tz`, `gcTz`, `city` |
| 3 | `curl -s -o /dev/null -w '%{http_code}' https://analytics.htunteza.com/api/v0/stats/total` | `200` |
| 4 | `curl -s -o /dev/null -w '%{http_code}' https://analytics.htunteza.com/api/v0/me` | `404` (the browser cannot reach account data) |
| 5 | `chromium --headless=new --window-size=1440,3600 --virtual-time-budget=15000 --screenshot=/tmp/analytics.png https://analytics.htunteza.com/` | KPI row, traffic chart, Top pages, donuts, map, Busy days, Year view |
| 6 | `npm test` | Worker tests pass |

## Features

### Dashboard

| ID | Feature (user words) | Where | Works when | Code |
|---|---|---|---|---|
| F01 | See visitors, pageviews, top page and tracked paths, with a trend against the period before | `/`, KPI row | Four tiles show numbers | `public/js/app.js` |
| F02 | Pick the date range: Today, 7d, 30d, 90d, All or Custom | top bar | Tiles and charts change; the address keeps the range; a wrong date shows an error under its field | `public/js/app.js` |
| F03 | See visitors over time as a chart, with the busiest point in words and the numbers as a table | "Visitors over time" | Sentence and area chart show; "Show the numbers as a table" opens | `public/js/app.js` |
| F04 | See top pages and click a page to see where its visitors came from | "Top pages", "Show all" | List shows; a click opens the referrers | `public/js/app.js`, `src/worker.js` (`/stats/refs/{id}`) |
| F05 | See browsers, operating systems and devices, and click one for versions or sizes | donut row | Three donuts show; a click opens the details | `public/js/app.js` |
| F06 | See countries on a world map and click a country for its regions | "Countries" | Map shades countries; list shows; a click opens regions | `public/js/app.js`, `public/assets/world-map.js` |
| F07 | See languages | "Languages" | List shows | `public/js/app.js` |
| F08 | See campaigns, only when there are any | "Campaigns" | Table shows when campaign data exists | `public/js/app.js` |
| F09 | See busy days of the last 30 days as a ridgeline, and the busiest hour | "Busy days", "Busiest hour" | Ridgeline and hour tile show | `public/js/year.js` |
| F10 | See my year: best day, streaks, active days, and one calendar per month | "Best day", "Your year" | Tiles and month calendars show | `public/js/year.js` |
| F11 | Find a section, range or page fast | search button in the top bar (phone: floating button bottom right), `/` key | Sheet opens; a search shows the number of results; Esc closes it | `public/js/find.js` |
| F12 | Make a square recap image of the last 30 days, and share or download it | "More" menu or Find, "Share recap…" | Card shows; "Share…" or "Download PNG" works | `public/js/recap.js` |
| F13 | Load all cards again, or one failed card | "More" menu "Refresh data", banner "Retry all", card "Retry" | Cards load again | `public/js/app.js` |
| F14 | See how fresh the data is | top bar "Updated … ago" | Text shows an age | `public/js/app.js` |
| F15 | See the page in light or dark, as my device is set | every page, no button | Page, charts and map change when the OS changes its scheme | `public/metro.css` |
| F16 | See a note when the site time zone and the GoatCounter time zone differ | top bar line with link to GoatCounter preferences | Line shows only when they differ | `public/js/app.js`, `src/worker.js` (`/api/site`) |
| F17 | Go to GoatCounter's own public stats page | footer "stats.htunteza.com" | Link opens (HTTP 200) | `public/js/app.js` |

### API (Worker)

| ID | Feature (user words) | Where | Works when | Code |
|---|---|---|---|---|
| F18 | Read-only public stats with the key kept on the server | `GET /api/v0/stats/*` | HTTP 200 JSON; no key in the page or the answer; edge cache 1 hour; 60 calls per minute per IP | `src/worker.js`, `wrangler.jsonc` |
| F19 | Site time zone and city for the date ranges | `GET /api/site` | HTTP 200 with `tz`, `gcTz`, `city` only | `src/worker.js` |

## Rows not checked live on 2026-12-19

| Rows | Reason |
|---|---|
| F04 to F06 drill-downs, F11, F12, F13, F16 | Need clicks. Only headless screenshots were taken |
| F05 Devices, F09, F10 | In two headless loads some cards showed "Busy, try in a minute". The same endpoints gave 200 by curl 30 s later. Probably rate limiting on a cold load; cause not confirmed |

## Not in scope

| Item | Note |
|---|---|
| Connect screen, API key entry, demo mode | Removed in this fork. Upstream README notes about them do not apply |
| Login or private data | The page is public and shows only what `stats.htunteza.com` already shows |
| Account data (`/api/v0/me`) and write calls | The Worker answers 404 |
| Other sites | One site only |
| Live data | Answers are cached at the edge for 1 hour |
