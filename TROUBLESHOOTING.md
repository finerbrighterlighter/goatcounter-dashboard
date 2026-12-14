# Troubleshooting

This guide covers the most common issues people run into when connecting the GoatCounter Dashboard to their analytics instance. If your problem isn't listed here, please [open an issue](https://github.com/abhishekhsingh/goatcounter-dashboard/issues).

**Quick sanity check:** click **Try Demo** on the connect screen first. If the dashboard loads fine in demo mode but fails with your real credentials, the dashboard itself is working. The issue is between your browser and your GoatCounter instance. Work through the sections below.

---

## Connection Issues

### "Could not reach [URL] … If you have an ad blocker … try disabling it"

This is the most common error, and it can have several causes. The error message itself hints at ad blockers; work through the causes in order:

#### 1. Ad blocker interference (most common cause)

**uBlock Origin, AdBlock Plus, Brave Shields, Pi-hole, and DNS-level blockers** maintain filter lists that include `*.goatcounter.com`. When the dashboard (served from a different domain) makes API requests to your GoatCounter instance, the ad blocker silently intercepts and kills the requests *before they leave your browser*. The browser reports this as a network error or CORS failure. The error message is misleading because the request never actually reached the server.

**Fix:** Disable your ad blocker for the page running the dashboard, or add an exception for your GoatCounter domain. In uBlock Origin, click the extension icon and toggle the big power button off for the dashboard site.

**How to tell it's the ad blocker:** Open your browser's Developer Tools (F12) → Network tab, then click Connect. If blocked requests show as `(blocked:other)` or never appear at all, an extension is intercepting them.

#### 2. URL format

Enter just the base URL of your GoatCounter instance, no trailing slash, no path segments:

| Correct | Incorrect |
|---------|-----------|
| `https://mysite.goatcounter.com` | `https://mysite.goatcounter.com/` |
| `https://stats.example.com` | `https://mysite.goatcounter.com/settings` |
| `https://stats.example.com:8080` | `https://mysite.goatcounter.com/api/v0/stats` |

The dashboard does strip trailing slashes and path segments automatically, but entering the simplest form avoids surprises.

#### 3. CORS headers missing (self-hosted instances)

GoatCounter sets `Access-Control-Allow-Origin` on its API endpoints out of the box. However, if your instance is behind a reverse proxy (nginx, Caddy, Apache), the proxy may strip these headers. See the [Self-Hosted Instances](#self-hosted-goatcounter-instances) section below.

---

### "API key not recognized" (HTTP 401)

The dashboard reached your GoatCounter instance, but the server doesn't recognize the API key.

- **Whitespace or truncation:** Make sure you copied the full API key with no leading/trailing spaces, line breaks, or truncation. The dashboard trims whitespace, but clipboard issues can introduce invisible characters.
- **Expired or deleted key:** If you regenerated your API key in GoatCounter, the old one stops working immediately.
- **Wrong site:** If you have multiple GoatCounter sites, make sure the key belongs to the site URL you entered.

### "API key lacks read permission" (HTTP 403)

The API key is valid but doesn't have permission to read stats. The dashboard shows this specific message to help you fix it.

GoatCounter API keys have permission levels:

| Permission | Can read stats? | Works with dashboard? |
|---|---|---|
| **Read only** | Yes | Yes |
| **Count and read** | Yes | Yes |
| **Count only** | No | **No**, returns 403 on every stats endpoint |

If you created a **"Count only"** key, the connection test (`/api/v0/me`) may succeed, but every subsequent stats call will fail with 403, which bounces you back to the connect screen.

**Fix:** Go to your GoatCounter site → click your username (top right) → **Settings** → **API** tab → create a new key with **"Read only"** or **"Count & Read"** permission.

---

### "Not found: [endpoint]. Check that the URL points to your GoatCounter site (not a sub-path)."

The dashboard reached a server, but it returned 404 for an API endpoint. This usually means the URL points to something that isn't a GoatCounter instance. Double-check you entered the right hostname.

---

### Connection works but some cards show "Failed to load" with a Retry button

Each failed card shows the cause of the failure:

| Card text | Cause |
|---|---|
| `Error 404` | GoatCounter returned "not found". Hosted GoatCounter sometimes does this for a short time. |
| `Busy, try in a minute` | The Worker rate limit stopped the request (HTTP 429). The limit resets after 60 seconds. |
| `Upstream unavailable` | GoatCounter did not answer, or the Worker token failed (HTTP 502). |
| `Network error` | The browser could not reach the Worker. The page tried once more. |

**What to do:**
1. Read the banner at the top. It names the cards that did not load.
2. Click **Retry** on a failed card to load that card again.
3. Click **Retry all** in the banner to load all failed cards again.

---

## Self-Hosted GoatCounter Instances

### CORS not working through a reverse proxy

GoatCounter itself sets CORS headers on its API responses. If your reverse proxy strips or overwrites these headers, the browser will block the dashboard's requests.

**nginx:** make sure your proxy configuration forwards CORS headers:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    # Ensure CORS headers from GoatCounter are not stripped
    proxy_pass_header Access-Control-Allow-Origin;
    proxy_pass_header Access-Control-Allow-Methods;
    proxy_pass_header Access-Control-Allow-Headers;
}
```

**Alternative:** if GoatCounter's built-in CORS headers aren't making it through your proxy, add them directly in nginx:

```nginx
add_header Access-Control-Allow-Origin "*" always;
add_header Access-Control-Allow-Methods "GET, OPTIONS" always;
add_header Access-Control-Allow-Headers "Authorization, Content-Type" always;
```

Use a specific origin instead of `*` in production if possible (e.g., `https://yourusername.github.io`).

**Caddy:** Caddy generally proxies all response headers by default. If you've overridden headers, ensure CORS headers pass through:

```caddy
stats.example.com {
    reverse_proxy localhost:8080
}
```

### Custom port or base path

- **Non-standard port:** Include the port in the URL, e.g. `https://stats.example.com:8080`.
- **`-base-path` flag:** If you run GoatCounter with `-base-path` (e.g., `example.com/stats`), enter the full base URL: `https://example.com/stats`.

### Rate limit configuration

Self-hosted instances can adjust rate limits with the `-ratelimit` flag on `goatcounter serve`. If the dashboard consistently hits rate limits on your self-hosted instance, you may want to raise this value.

---

## Data Display Issues

### Traffic chart shows wrong timezone / shifted hours

GoatCounter puts hours and days in the time zone of the site, not in UTC. The dashboard shows this data as it comes.

The dashboard calculates Today, 7d, 30d, 90d, All and Custom in the site time zone. The browser time zone has no effect. The page gets the zone from `GET /api/site`:

| Field | Source | Used when |
|---|---|---|
| `tz` | `place.json` at `PLACE_URL` (`zone`, then the latest `moves` entry whose `from` date has come, as a UTC date) | always, if valid |
| `gcTz` | GoatCounter user settings (`/api/v0/me`, read by the Worker) | `tz` is `null` |
| `UTC` | fixed | both are `null`, or `/api/site` does not answer in 1.5 s |

If hours look shifted, or a day starts at the wrong hour:

1. Open `https://analytics.htunteza.com/api/site` and read `tz` and `gcTz`.
2. If `tz` is wrong, correct `zone` or `moves` in `place.json`.
3. If `gcTz` differs from `tz`, open the GoatCounter preferences (`/user/pref`) and set Timezone to the `tz` zone.
4. Wait up to 1 hour, because the edge keeps the `/api/site` answer for 1 hour. The edge does not keep an answer with `gcTz: null`. The Worker tries `/me` 2 times. If `gcTz` stays `null`, read the `gc /me` lines in the Worker logs (Cloudflare dashboard → Workers → analytics → Logs) or run `npx wrangler tail analytics`.

GoatCounter counts days and hours in `gcTz`. When `tz` and `gcTz` differ, the top bar shows a line with a link to the preferences.

### Year view says "site not live yet" for months with visitors

The year view starts at the first day with visitors in the last 365 days. It does not know the real launch date. If the site had visitors more than 365 days ago, the row shows no "not live" line and counts "visitors in 12 months".

### The "/" key does not open Find

The `/` key opens Find only when the focus is not in a text field. Click an empty part of the page, then press `/`. On a phone, tap the square search button at the bottom right.

### The recap dialog has no Share button

The **Share…** button shows only when the browser can share a file (Web Share API level 2, for example Safari on iOS and Chrome on Android). Desktop browsers often cannot. Use **Download PNG**, then attach the file.

### World map doesn't show small countries (Singapore, Monaco, Vatican, etc.)

The choropleth uses Natural Earth 110m resolution for fast loading. Microstate boundaries don't exist at this scale. These countries still appear in the **country list** below the map with their flag and visitor count.

### Campaign card doesn't appear

The campaigns card only renders when your GoatCounter instance has collected UTM-tagged traffic (`utm_source`, `utm_medium`, `utm_campaign`). If no campaign data exists, the card is intentionally hidden; it's not a bug.

### Devices card shows "Unknown" for all entries

This was a bug in earlier versions that has been fixed. If you still see it, clear your browser's localStorage for the dashboard domain. The dashboard caches API responses and the stale cached response may be the problem.

**How to clear:** Open Developer Tools (F12) → Application/Storage tab → Local Storage → delete all entries for the dashboard's domain. Or use the dashboard's **Refresh** button in the settings menu (gear icon, top right), which clears the response cache.

---

## Browser and Environment Issues

### Dashboard looks broken or won't load at all

The dashboard needs a browser with ES modules and import maps:

| Browser | Minimum version |
|---------|----------------|
| Chrome / Edge | 89+ |
| Firefox | 108+ |
| Safari | 16.4+ |

If using **Brave**, Brave Shields may block GoatCounter domains by default, same issue as ad blockers. Disable shields for the dashboard page.

### localStorage errors or credentials not persisting

The dashboard stores your credentials and response cache in `localStorage`. Some environments restrict this:

- **Private/incognito browsing:** some browsers limit or disable localStorage in private mode.
- **Aggressive privacy settings:** certain Firefox configurations (`dom.storage.enabled = false`) disable it entirely.
- **Storage quota exceeded:** extremely rare, but possible if localStorage is nearly full from other sites.

**Symptoms:** The dashboard may fail to save credentials (you have to re-enter them each visit) or fail to cache responses (every page load makes fresh API calls).

**Fix:** Try clearing localStorage for the dashboard domain, then reconnect. If localStorage is completely unavailable, the dashboard will still work, it just won't persist credentials or cache responses between page loads.

### Demo mode works but real connection doesn't

This confirms the dashboard code is working correctly. Demo mode uses in-memory sample data and makes zero network requests. The issue is between your browser and your GoatCounter instance. Work through the [Connection Issues](#connection-issues) section above.

---

## Performance

### Dashboard loads slowly on first visit

The initial load makes up to 13 API calls spread across 4 lazy-load tiers:
1. **Tier 1 (immediate):** Total visitors + traffic chart, 3 requests
2. **Tier 2 (scroll):** Browsers, OS, Devices, 3 requests
3. **Tier 3 (scroll):** Countries, Languages, 2 requests
4. **Tier 4 (scroll):** Campaigns, 1 request
5. **Previous-period comparisons:** additional requests for trend arrows

Tiers 2-4 only fire when their cards scroll into view (`IntersectionObserver`), so the initial visible load is just 3 requests. On slow connections or heavily loaded GoatCounter instances, the full load can take 15-30 seconds.

The Worker caches each answer at the edge for 1 hour, so later loads are faster.

### Persistent rate limit errors (429)

The Worker allows 60 requests per minute for each IP address. A full page load sends 10 requests, the year view included. The Worker answers a request over the limit with HTTP 429 and `Retry-After: 60`. The page does not try a 429 again by itself, because a short wait does not help.

- **Many reloads in one minute:** wait one minute, then click **Retry all**.
- **Self-hosted GoatCounter:** increase the rate limit with the `-ratelimit` flag on `goatcounter serve`.

---

## Still stuck?

1. Open Developer Tools (F12) → **Console** tab and look for red error messages.
2. Check the **Network** tab for blocked or failed requests.
3. Try a different browser or disable all extensions to rule out interference.
4. [Open an issue](https://github.com/abhishekhsingh/goatcounter-dashboard/issues) with your browser, GoatCounter setup (hosted vs. self-hosted), and any error messages you see.
