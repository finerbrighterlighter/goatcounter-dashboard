// Proxies GoatCounter stats API calls with a server-side token.
// Static assets are served by the assets binding; only /api/* reaches here.

const TTL = 3600;
const PAGE = /^[A-Za-z0-9_]+$/;
const ID = /^[A-Za-z0-9 _.,:+-]+$/;

const NO_STORE = { "Cache-Control": "no-store" };
const text = (body, status, headers = {}) =>
  new Response(body, { status, headers: { ...NO_STORE, ...headers } });
const unavailable = () =>
  text('{"error":"upstream unavailable"}', 502, { "Content-Type": "application/json" });

// Returns the upstream path for an allowed stats request, else null.
function allowedPath(pathname) {
  let segs;
  try {
    segs = pathname.split("/").map(decodeURIComponent);
  } catch {
    return null;
  }
  // ["", "api", "v0", "stats", page, id?]
  if (segs.length < 5 || segs.length > 6) return null;
  const [lead, api, v0, stats, page, id] = segs;
  if (lead !== "" || api !== "api" || v0 !== "v0" || stats !== "stats") return null;
  if (!PAGE.test(page)) return null;
  // EasyPrivacy blocks ://analytics.*/hits/, so the client asks for a page's
  // referrers as refs/{id}; upstream still calls it hits/{id}.
  if (page === "refs" && id === undefined) return null;
  const up = page === "refs" ? "hits" : page;
  if (id === undefined) return `/api/v0/stats/${up}`;
  if (!ID.test(id) || id === "." || id === "..") return null;
  return `/api/v0/stats/${up}/${encodeURIComponent(id)}`;
}

// ---- /api/site: which time zone the page counts days in ----
// tz and city come from the public place.json (PLACE_URL); gcTz is the zone in the
// GoatCounter user settings. Only these three fields leave the Worker.

// An IANA zone name the runtime knows, else null.
function validZone(z) {
  if (typeof z !== "string" || !z) return null;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: z });
    return z;
  } catch {
    return null;
  }
}

async function getJSONOrNull(url, init) {
  try {
    const res = await fetch(url, init);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

// Base zone, then each move whose `from` date (UTC calendar date, YYYY-MM-DD) is
// today or earlier; the latest such move wins. A move with an invalid zone is skipped.
async function placeZone(env) {
  const p = env.PLACE_URL ? await getJSONOrNull(env.PLACE_URL) : null;
  if (!p || typeof p !== "object") return { tz: null, city: null };
  const today = new Date().toISOString().slice(0, 10);
  let tz = validZone(p.zone), city = typeof p.city === "string" ? p.city : null;
  const moves = (Array.isArray(p.moves) ? p.moves : [])
    .filter((m) => m && /^\d{4}-\d{2}-\d{2}$/.test(m.from) && m.from <= today && validZone(m.zone))
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const last = moves[moves.length - 1];
  if (last) {
    tz = last.zone;
    city = typeof last.city === "string" ? last.city : null;
  }
  return { tz, city };
}

// GoatCounter stores the zone as "TH.Asia/Bangkok"; strip the country code
// as upstream js/util.js validTZ does.
// The first /me call after a quiet spell sometimes fails (cron saw gcTz null at
// 09:13 on 2026-12-13 and 12-14; a rerun minutes later passed): try once more,
// except for a rejected token.
async function goatcounterZone(env) {
  const call = async () =>
    fetch(env.GOATCOUNTER_URL + "/api/v0/me", {
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${await env.GOATCOUNTER_TOKEN.get()}` },
    });
  let res;
  try {
    res = await call();
  } catch (e) {
    console.log("gc /me threw, retrying", String(e));
  }
  if (!res || (!res.ok && res.status !== 401 && res.status !== 403)) {
    if (res) console.log("gc /me status, retrying", res.status, res.headers.get("retry-after"));
    res = await call();
  }
  if (!res.ok) {
    console.log("gc /me status", res.status, res.headers.get("retry-after"), (await res.text()).slice(0, 200));
    return null;
  }
  const me = await res.json().catch(() => null);
  const raw = me && me.user && me.user.settings && me.user.settings.timezone;
  return validZone(typeof raw === "string" ? raw.replace(/^[A-Za-z]{2}\./, "") : null);
}

async function siteInfo(env) {
  const [place, gcTz] = await Promise.all([placeZone(env), goatcounterZone(env).catch((e) => (console.log("gc /me threw", String(e)), null))]);
  return { tz: place.tz, gcTz, city: place.city };
}

// Edge copy lives an hour; browsers always get no-store.
async function cached(cache, cacheKey, make) {
  const hit = await cache.match(cacheKey);
  if (hit) {
    const res = new Response(hit.body, hit);
    res.headers.set("Cache-Control", "no-store");
    res.headers.set("X-Analytics-Cache", "HIT");
    return res;
  }
  return make();
}

export async function handleApi(request, env, ctx, cache) {
  if (request.method !== "GET") return text("Method not allowed", 405, { Allow: "GET" });

  const url = new URL(request.url);
  const site = url.pathname === "/api/site";
  const path = site ? null : allowedPath(url.pathname);
  if (!site && !path) return text("Not found", 404);

  const key = request.headers.get("CF-Connecting-IP") || "unknown";
  const { success } = await env.API_LIMITER.limit({ key });
  if (!success) return text("Too many requests", 429, { "Retry-After": "60" });

  if (site) {
    // One cache entry, whatever the query string. Bump v= to drop old edge copies.
    const cacheKey = new Request(new URL("/api/site?v=2", url).toString());
    return cached(cache, cacheKey, async () => {
      const global = await env.API_LIMITER_GLOBAL.limit({ key: "global" });
      if (!global.success) return text("Too many requests", 429, { "Retry-After": "60" });
      const info = await siteInfo(env);
      const body = JSON.stringify(info);
      // A failed GoatCounter lookup (gcTz null) is not cached: the next request tries again.
      if (info.gcTz) {
        const stored = new Response(body, {
          headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${TTL}` },
        });
        await cache.put(cacheKey, stored);
      }
      return text(body, 200, { "Content-Type": "application/json", "X-Analytics-Cache": "MISS" });
    });
  }

  const cacheKey = new Request(request.url);
  return cached(cache, cacheKey, () => proxy(env, path + url.search, cache, cacheKey));
}

async function proxy(env, upPath, cache, cacheKey) {
  // Global cap on upstream calls; cached hits above are never limited here.
  const global = await env.API_LIMITER_GLOBAL.limit({ key: "global" });
  if (!global.success) return text("Too many requests", 429, { "Retry-After": "60" });

  let upstream;
  try {
    const call = async () =>
      fetch(env.GOATCOUNTER_URL + upPath, {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${await env.GOATCOUNTER_TOKEN.get()}`,
        },
      });
    upstream = await call();
    // Hosted GoatCounter sometimes answers 404 on /stats/total for a valid
    // range; the same call succeeds a moment later. The path is already
    // allowlisted, so try once more before the client sees a hard 404.
    if (upstream.status === 404) upstream = await call();
  } catch {
    return unavailable();
  }
  // A rejected token is our problem, not the visitor's: hide it as a 502.
  if (upstream.status === 401 || upstream.status === 403) return unavailable();

  const res = new Response(upstream.body, {
    status: upstream.status,
    headers: { "Content-Type": upstream.headers.get("Content-Type") || "application/json" },
  });
  if (upstream.status === 200) {
    // Edge copy lives an hour; browsers always get no-store (the zone's
    // Browser Cache TTL would otherwise stretch HITs to 4 h).
    const stored = res.clone();
    stored.headers.set("Cache-Control", `public, max-age=${TTL}`);
    await cache.put(cacheKey, stored);
  }
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("X-Analytics-Cache", "MISS");
  return res;
}

export default {
  fetch(request, env, ctx) {
    if (new URL(request.url).pathname.startsWith("/api/")) {
      return handleApi(request, env, ctx, caches.default);
    }
    return env.ASSETS.fetch(request);
  },
};
