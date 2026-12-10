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

export async function handleApi(request, env, ctx, cache) {
  if (request.method !== "GET") return text("Method not allowed", 405, { Allow: "GET" });

  const url = new URL(request.url);
  const path = allowedPath(url.pathname);
  if (!path) return text("Not found", 404);

  const key = request.headers.get("CF-Connecting-IP") || "unknown";
  const { success } = await env.API_LIMITER.limit({ key });
  if (!success) return text("Too many requests", 429, { "Retry-After": "60" });

  const cacheKey = new Request(request.url);
  const hit = await cache.match(cacheKey);
  if (hit) {
    const res = new Response(hit.body, hit);
    res.headers.set("Cache-Control", "no-store");
    res.headers.set("X-Analytics-Cache", "HIT");
    return res;
  }

  // Global cap on upstream calls; cached hits above are never limited here.
  const global = await env.API_LIMITER_GLOBAL.limit({ key: "global" });
  if (!global.success) return text("Too many requests", 429, { "Retry-After": "60" });

  let upstream;
  try {
    const call = async () =>
      fetch(env.GOATCOUNTER_URL + path + url.search, {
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
