# 🐐 GoatCounter Dashboard

> ## This fork
>
> This fork serves the dashboard from a Cloudflare Worker at its own origin, with no connect screen.
>
> - **What changed:** a Worker (`src/worker.js`) proxies `GET /api/v0/stats/*` to GoatCounter and adds the API token on the server. The page (`public/index.html`, `public/js/app.js`) talks to its own origin and loads all its scripts from its own origin. `public/metro.css` restyles the page.
> - **Data stays server-side:** the token lives in a Cloudflare Secrets Store binding (`GOATCOUNTER_TOKEN`) and never reaches the browser. Only read-only stats paths are allowed. Responses are cached at the edge for 1 hour (browsers get `no-store`). Each IP gets 60 calls per minute, and uncached calls to GoatCounter are capped at 240 per minute overall. The Worker retries an upstream 404 once, because hosted GoatCounter sometimes returns a stray 404 on `/stats/total`. The client asks for page referrers at `/stats/refs/{id}`, and the Worker maps that to `/stats/hits/{id}`, because the EasyPrivacy rule `://analytics.*/hits/` blocks the original path. `GET /api/site` returns only `{tz, gcTz, city}`. The Worker reads `tz` and `city` from the public `place.json` (`PLACE_URL` in `wrangler.jsonc`). The Worker reads `gcTz` from the GoatCounter user settings (`/api/v0/me`) and drops every other field of that answer. The browser cannot call `/api/v0/me`. A failed source gives `null` for its fields, and the endpoint still returns 200. The edge keeps the answer for 1 hour. It does not keep an answer with `gcTz: null`, so the next call asks GoatCounter again. The Worker log shows each failed `/api/v0/me` call (`npx wrangler tail analytics`).
> - **Client:** the page sends plain GET requests to its own origin. Each load tier sends its requests in parallel, with no queue and no gap. The Worker does the rate limiting and the caching, so the page keeps no response cache. The page tries a request again once only after a network error. The page calculates the date presets in the site time zone. The page gets this zone from `GET /api/site` before the first stats request: the place zone (`tz`) first, then the GoatCounter zone (`gcTz`), then UTC. The page waits at most 1.5 s for this answer. When `tz` and `gcTz` differ, a line in the top bar links to the GoatCounter preferences, because GoatCounter counts days in its own zone. The page sends `start` and `end` as UTC instants of the site-zone day boundaries. A custom range that crosses a calendar year shows the year on both dates. The page cuts a custom end date after today back to today. **Custom** starts with the range on the screen. A wrong date shows an error under its field, and with a start date after the end date the page shows the last 7 days. The address keeps the range (`?range=30d`, `?range=custom&from=2026-12-01&to=2026-12-20`), so a reload or a bookmark opens the same view. The connect screen, the API key entry and demo mode are removed. Upstream notes below about these features do not apply to this fork.
> - **Year view:** below the other rows, a yellow tile shows the best day, the current and longest streaks, the active days and the visitors since the first day with data. A white tile shows one calendar per month from that first day. Months before it fold into one line. The row loads its code (`public/js/year.js`) and its data (one `/stats/total` call for the last 365 days) when it comes into view.
> - **Busy days:** above the year view, a ridgeline shows each of the last 30 days with 5 or more visitors, one line per day, hours from left to right. The quiet days add up into one dashed line at the back. A navy tile shows the busiest hour and the number of busy days. The row uses the same `/stats/total` answer as the year view.
> - **Find:** a search button in the top bar (on a phone, a floating button at the bottom right) opens a jump sheet: a search field, the date ranges, one tile per section and the top pages of the range. The search ignores capitals and accents, accepts the words in any order, and shows the number of results. A page in the list opens its referrers in Top pages. On a desktop, `/` opens the sheet. Esc closes it. The sheet is a modal `<dialog>`, and its code (`public/js/find.js`) loads when it opens.
> - **Recap image:** **Share recap…** in the **More** menu or in Find opens a square 1080 × 1080 yellow card of the last 30 days: visitors, the trend, 30 daily bars, the top page, referrer and country, and the best day. Facts with a count under 5 stay off the card. The top referrer skips the owner's own hosts (`*.ts.net`, `htunteza.com` and its subdomains, `localhost`, and no referrer). The top page shows the page title without the " | Htun Teza" or " — Htun Teza" suffix, else the path. The browser draws the card on a canvas after the fonts load. **Share…** uses the Web Share API with the PNG file, where the browser supports it. **Download PNG** saves the file. The code (`public/js/recap.js`) loads only when the dialog opens.
> - **Design:** the page uses the Metro system: flat navy, yellow, light-grey and white tiles that touch, a yellow top bar, red only for errors, and self-hosted Atkinson Hyperlegible Next and Mono fonts (`public/fonts/`). Each tile colour comes from the tile's grid position in `metro.css`. Light and dark follow the OS setting. There is no switch and no saved theme. The first block of `metro.css` holds all colours for both schemes, and the charts are SVG that reads them. Upstream notes below about Inter, JetBrains Mono and Google Fonts do not apply to this fork.
> - **Chart findings:** a sentence above each chart gives the main fact, built from the data ("Busiest day: 25 Dec, with 176 pageviews"). **Show the numbers as a table** opens the values of the traffic chart.
> - **Deploy:** Workers Builds deploys from `main`. To deploy by hand, run `npx wrangler deploy`. Run the tests with `npm test`.

An open-source alternative dashboard for [GoatCounter](https://www.goatcounter.com/) analytics. Dark mode by default, interactive charts, fully responsive, and zero servers, zero build step, zero cost. It's a single `index.html` file that you can host anywhere (GitHub Pages, Netlify, your local disk).

![Dashboard Screenshot](assets/screenshot.png)

## ✨ Features

- **Interactive charts:** area chart for traffic, donut charts for browsers/OS/devices, horizontal bars for countries and languages.
- **Choropleth world map:** countries shaded by visitor count (square-root scale so small markets stay visible), with hover tooltips and a gradient legend.
- **Demo mode:** one click on the connect screen loads the full dashboard with realistic sample data. No API key, no account, no setup. Useful for trying before connecting and for sharing on social/forums.
- **Dark and light mode:** follows your system preference (this fork has no toggle).
- **Flexible date ranges:** Today, 7d, 30d, 90d, All, or a custom range (yyyy-mm-dd).
- **Period-over-period trends:** every KPI card compares against the previous equivalent window.
- **Drill-down everywhere:** click any page for its referrers, any browser/OS/device for version details, any country for region breakdown, or any campaign for referrer URLs. World map highlights the selected country.
- **Smart loading:** KPIs and the traffic chart load first; donut, geo, and campaign breakdowns lazy-fetch only when you scroll to them.
- **Per-card retry:** if a card fails, one click loads that card again. The error banner names the failed cards and has a **Retry all** button.
- **Loading indicator:** "Loading X of Y..." while fetching, "Updated Xs ago" when idle.
- **Fully responsive:** single column on mobile, two-column on tablet, full grid on desktop.
- **Zero build step:** Preact and htm, served from `public/vendor/`. The browser runs the files as they are. No CDN.
- **Privacy-first:** your API key is stored only in your browser's localStorage. Nothing is sent anywhere except the GoatCounter API directly.
- **Accessible:** proper ARIA roles, keyboard navigation, focus indicators, and skeleton loading states.

## 🚀 Quick Start

1. Visit **[abhishekhsingh.github.io/goatcounter-dashboard](https://abhishekhsingh.github.io/goatcounter-dashboard)**.
2. Enter your GoatCounter URL (e.g. `https://yoursite.goatcounter.com`) and an API key, or click **Try Demo** to explore with realistic sample data, no account needed.
3. That's it, your dashboard is live.

## 🏠 Self-Hosting

You don't need to trust someone else's hosting. Run your own copy in two minutes:

1. **Fork** this repo (or just download `index.html`).
2. Enable **GitHub Pages** for the repo (Settings > Pages > Source: `main` branch, root).
3. Visit `https://<your-username>.github.io/goatcounter-dashboard`. Done.

Or just drop `index.html` into any static host (Netlify, Cloudflare Pages, S3, your own server), there's no build step.

### Running locally

```bash
git clone https://github.com/abhishekhsingh/goatcounter-dashboard.git
cd goatcounter-dashboard
# Open directly:
open index.html
# Or serve it with anything that serves static files:
python3 -m http.server 8000
# → visit http://localhost:8000
```

## 🔑 Getting a GoatCounter API Key

1. Log into your GoatCounter site.
2. Click your username (top right) > **Settings** > **API** tab.
3. Click **Create key**.
4. Grant the **Count** and **Read statistics** permissions.
5. Copy the key and paste it into the connect screen.

## 📡 API Endpoints Used

The dashboard reads GoatCounter's REST API (`/api/v0`) through the Worker on its own origin. The requests of one tier go out in parallel. The Worker limits the rate and caches each answer at the edge.

| Endpoint | Purpose | Tier |
|----------|---------|------|
| `GET /api/v0/stats/total` | Total-visitors KPI + previous-period total for trend | 1 (immediate) |
| `GET /api/v0/stats/hits` | Traffic time-series + top pages list | 1 (immediate) |
| `GET /api/v0/stats/hits/{path_id}` | Per-page referrer drill-down (on click) | on-demand |
| `GET /api/v0/stats/browsers` | Browser donut chart | 2 (lazy) |
| `GET /api/v0/stats/browsers/{id}` | Browser version drill-down (on click) | on-demand |
| `GET /api/v0/stats/systems` | OS donut chart | 2 (lazy) |
| `GET /api/v0/stats/systems/{id}` | OS version drill-down (on click) | on-demand |
| `GET /api/v0/stats/sizes` | Device breakdown | 2 (lazy) |
| `GET /api/v0/stats/sizes/{id}` | Device size drill-down (on click) | on-demand |
| `GET /api/v0/stats/locations` | Countries chart | 3 (lazy) |
| `GET /api/v0/stats/locations/{id}` | Country region drill-down (on click) | on-demand |
| `GET /api/v0/stats/languages` | Languages chart | 3 (lazy) |
| `GET /api/v0/stats/campaigns` | Campaigns table (when present) | 4 (lazy) |
| `GET /api/v0/stats/campaigns/{id}` | Campaign referrer drill-down (on click) | on-demand |
| `GET /api/v0/stats/total` (last 365 days) | Year view and Busy days (one call for both) | lazy (row in view) |
| `GET /api/v0/stats/toprefs` | Top referrer on the recap image | on-demand (recap) |
| `GET /api/site` (Worker, not GoatCounter) | Time zone for the date presets: `tz`, `gcTz`, `city` | 0 (before tier 1) |

**Tiering:** Tier 1 fires on initial load. Tiers 2/3/4 lazy-fetch via `IntersectionObserver` when their section enters the viewport, so the initial network burst is just 3 requests regardless of how many breakdowns the dashboard renders.

**Caching:** the Worker caches each successful answer at the edge for 1 hour. The page keeps no cache of its own. **Refresh data** in the **More** menu loads all cards again.

## 🛠️ Tech Stack

This fork serves every file from its own origin. The page has no build step and loads no script from a CDN.

| File | What it does |
|---|---|
| `public/vendor/preact.js`, `hooks.js` | [Preact](https://preactjs.com/) 10 with hooks, MIT (`vendor/LICENSE-preact.txt`) |
| `public/vendor/htm.js` | [htm](https://github.com/developit/htm) 3: JSX-like tagged templates, no compile step, Apache-2.0 (`vendor/LICENSE-htm.txt`) |
| `public/js/app.js` | The dashboard: one ES module. It draws the area chart and the donut charts as plain SVG. |
| `public/js/year.js` | Year view and Busy days. `app.js` imports it when the row comes into view. |
| `public/js/find.js` | Find sheet. `app.js` imports it when the sheet opens. |
| `public/js/recap.js` | Recap image. `app.js` imports it when the recap dialog opens. |
| `public/assets/world-map.js` | Country paths for the map. The page loads it when the Countries row comes into view. |
| `public/index.html` | Base CSS, the import map and the module preloads |
| `public/metro.css` | The Metro theme |

The vendor files are the same files that upstream ships in `vendor/`. An import map in `index.html` maps `preact`, `preact/hooks` and `htm` to them. The browser needs import map support (Chrome 89, Firefox 108, Safari 16.4 or later). The **More** menu needs the Popover API (Chrome 114, Firefox 125, Safari 17 or later).

`assets/world-map.js` is generated by `scripts/build-world-map.js`. Run the script only when the country dataset changes.

## 📊 Project Status

Working today:

- Connect / disconnect with persisted credentials
- Demo mode with realistic sample data (no account needed)
- All 9 GoatCounter stat endpoints integrated
- Period-over-period trend on the visitors KPI
- Drill-down on every card: pages (referrers), browsers/OS/devices (versions), countries (regions), campaigns (referrer URLs)
- Choropleth world map with hover tooltips (sqrt color scale)
- Dark / light theme from the system preference
- Today / 7d / 30d / 90d / All / Custom date ranges
- Parallel requests in each tier, edge cache in the Worker
- Lazy-loaded breakdowns via `IntersectionObserver`
- Per-card retry button on failed endpoints
- "Loading X of Y..." / "Updated Xs ago" freshness indicator
- Skeleton loading states, fault-tolerant error handling

Ideas for the future: CSV export, multi-site switcher, real-time mode, stale-while-revalidate cache.

## 🤝 Contributing

PRs welcome. For most changes the flow is:

1. Fork and clone.
2. Edit `public/js/app.js` (or `public/index.html` for base CSS).
3. Open it in a browser to test.
4. Open a PR.

The only piece of the repo that needs Node is `scripts/`, which regenerates `assets/world-map.js` from pinned source data. You only run it when the country dataset itself needs updating; see [`scripts/README.md`](scripts/README.md) for the recipe. Touching the dashboard never requires it.

### Project rules

These keep the dashboard simple and trustworthy. PRs that violate them are unlikely to be merged:

- **No runtime build step.** The dashboard runs in the browser as-is. The single static asset that's "built" (`assets/world-map.js`) is regenerated only when the underlying country dataset needs updating, via `scripts/build-world-map.js`. Routine code changes don't need npm. The dashboard itself never sees Node.
- **No new runtime dependencies** beyond Preact, Preact hooks and htm in `public/vendor/`. Do not load scripts from a CDN. Adding another script needs a strong reason and an issue to discuss it first.
- **No analytics, telemetry, or tracking.** This is a privacy-friendly dashboard for a privacy-friendly analytics tool, it cannot phone home. The only network calls allowed are to the user's GoatCounter instance.
- **No backend.** No server-side proxy, no serverless function, no edge worker. Everything must run in the browser against the GoatCounter API directly.
- **Credentials stay local.** API keys live in `localStorage` and only travel to the user's GoatCounter site over HTTPS. Never log them, never send them anywhere else.
- **Keep it deployable to GitHub Pages.** Anything that breaks plain static hosting (relative paths, framework conventions, etc.) is out of scope.
- **Match the existing style.** Plain CSS with custom properties, no Tailwind / styled-components / CSS-in-JS. Preact function components with hooks and htm templates. No class components.

Bug reports and feature ideas: [GitHub Issues](https://github.com/abhishekhsingh/goatcounter-dashboard/issues).

## 🔧 Troubleshooting

Having issues connecting? See the [Troubleshooting Guide](TROUBLESHOOTING.md).

## 📄 License

MIT. See [LICENSE](LICENSE).

## Author

**Abhishekh Singh**
- Portfolio: [abhishekhsingh.github.io](https://abhishekhsingh.github.io)
- GitHub: [@abhishekhsingh](https://github.com/abhishekhsingh)

GoatCounter itself is built by [Martin Tournoij](https://github.com/arp242) and is great. Go [support the project](https://www.goatcounter.com/) if you find it useful.
