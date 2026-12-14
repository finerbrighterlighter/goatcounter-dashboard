import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker, { handleApi } from "../src/worker.js";

const BASE = "https://analytics.htunteza.com";
const UP = "https://finerbrighterlighter.goatcounter.com";
let calls, upstream, limitOk, limitKeys, globalOk, globalKeys, store;

const PLACE = "https://htunteza.com/data/place.json";
const env = () => ({
  GOATCOUNTER_URL: UP,
  PLACE_URL: PLACE,
  GOATCOUNTER_TOKEN: { get: async () => "tok" },
  API_LIMITER: { limit: async ({ key }) => (limitKeys.push(key), { success: limitOk }) },
  API_LIMITER_GLOBAL: { limit: async ({ key }) => (globalKeys.push(key), { success: globalOk }) },
});
const cache = {
  match: async (r) => store.get(r.url)?.clone(),
  put: async (r, res) => void store.set(r.url, res.clone()),
};
const get = (path, init) => handleApi(new Request(BASE + path, init), env(), {}, cache);

beforeEach(() => {
  calls = []; limitOk = true; limitKeys = []; globalOk = true; globalKeys = []; store = new Map();
  upstream = () => new Response('{"ok":1}', { status: 200, headers: { "Content-Type": "application/json" } });
  globalThis.fetch = async (url, init) => {
    const req = new Request(url, init);
    calls.push(req);
    return upstream(req);
  };
});

test("forwards stats GET with query", async () => {
  const res = await get("/api/v0/stats/total?start=2026-10-01&end=2026-10-20");
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '{"ok":1}');
  assert.equal(calls[0].url, `${UP}/api/v0/stats/total?start=2026-10-01&end=2026-10-20`);
});

test("uses secret token, not client header", async () => {
  const res = await get("/api/v0/stats/total", { headers: { Authorization: "Bearer evil" } });
  assert.equal(calls[0].headers.get("Authorization"), "Bearer tok");
  assert.ok(!(await res.text()).includes("tok"));
  for (const [k, v] of res.headers) assert.ok(!k.includes("tok") && !v.includes("tok"), k);
});

test("blocks non-stats paths", async () => {
  for (const p of ["/api/v0/me", "/api/v0/sites", "/api/v0/export/1", "/api/v0/stats"]) {
    assert.equal((await get(p)).status, 404, p);
  }
  assert.equal(calls.length, 0);
});

test("rejects encoded traversal", async () => {
  for (const p of ["/api/v0/stats/..%2Fme", "/api/v0/stats/%2e%2e/me", "/api/v0/stats/hits/..", "/api/v0/stats/%E0%A4%A"]) {
    assert.equal((await get(p)).status, 404, p);
  }
  assert.equal(calls.length, 0);
});

test("allows drill-down ids with spaces", async () => {
  const res = await get("/api/v0/stats/browsers/Mobile%20Safari");
  assert.equal(res.status, 200);
  assert.equal(calls[0].url, `${UP}/api/v0/stats/browsers/Mobile%20Safari`);
});

// EasyPrivacy blocks ://analytics.*/hits/, so referrers use /stats/refs/{id}.
test("maps refs/{id} to upstream hits/{id}", async () => {
  const res = await get("/api/v0/stats/refs/131926808?limit=10");
  assert.equal(res.status, 200);
  assert.equal(calls[0].url, `${UP}/api/v0/stats/hits/131926808?limit=10`);
});

test("refs without an id is not found", async () => {
  assert.equal((await get("/api/v0/stats/refs")).status, 404);
  assert.equal(calls.length, 0);
});

test("only GET", async () => {
  const res = await get("/api/v0/stats/total", { method: "POST" });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("Allow"), "GET");
  assert.equal(calls.length, 0);
});

test("caches 200 for an hour", async () => {
  const a = await get("/api/v0/stats/total");
  const b = await get("/api/v0/stats/total");
  assert.equal(calls.length, 1);
  assert.equal(a.headers.get("X-Analytics-Cache"), "MISS");
  assert.equal(b.headers.get("X-Analytics-Cache"), "HIT");
  assert.match(store.get(BASE + "/api/v0/stats/total").headers.get("Cache-Control"), /public, max-age=3600/);
  assert.equal(a.headers.get("Cache-Control"), "no-store");
  assert.equal(b.headers.get("Cache-Control"), "no-store");
});

test("errors are no-store", async () => {
  assert.equal((await get("/api/v0/me")).headers.get("Cache-Control"), "no-store");
  assert.equal((await get("/api/v0/stats/total", { method: "POST" })).headers.get("Cache-Control"), "no-store");
});

test("upstream 401/403 become uncached 502", async () => {
  for (const status of [401, 403]) {
    store.clear();
    upstream = () => new Response("bad token", { status });
    const res = await get("/api/v0/stats/total");
    assert.equal(res.status, 502, String(status));
    assert.equal(res.headers.get("Content-Type"), "application/json");
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await res.json(), { error: "upstream unavailable" });
    assert.equal(store.size, 0);
  }
});

test("upstream network error becomes uncached 502", async () => {
  upstream = () => { throw new TypeError("network down"); };
  const res = await get("/api/v0/stats/total");
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { error: "upstream unavailable" });
  assert.equal(store.size, 0);
});

test("global limit on miss returns 429 without upstream call", async () => {
  globalOk = false;
  const res = await get("/api/v0/stats/total");
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("Retry-After"), "60");
  assert.equal(calls.length, 0);
  assert.deepEqual(globalKeys, ["global"]);
});

test("global limit does not apply to cache hits", async () => {
  await get("/api/v0/stats/total");
  globalOk = false;
  const res = await get("/api/v0/stats/total");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("X-Analytics-Cache"), "HIT");
  assert.equal(calls.length, 1);
  assert.equal(globalKeys.length, 1);
});

test("does not cache upstream errors", async () => {
  let n = 0;
  upstream = () => new Response("{}", { status: ++n === 1 ? 429 : 200 });
  const a = await get("/api/v0/stats/total");
  await get("/api/v0/stats/total");
  assert.equal(a.status, 429);
  assert.equal(calls.length, 2);
});

// Hosted GoatCounter sometimes answers 404 on /stats/total for a valid range;
// the same request succeeds a moment later.
test("retries a stray upstream 404 once", async () => {
  let n = 0;
  upstream = () => new Response('{"ok":1}', { status: ++n === 1 ? 404 : 200 });
  const res = await get("/api/v0/stats/total");
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '{"ok":1}');
  assert.equal(calls.length, 2);
});

test("persistent upstream 404 passes through after one retry", async () => {
  upstream = () => new Response('{"error":"nope"}', { status: 404 });
  const res = await get("/api/v0/stats/total");
  assert.equal(res.status, 404);
  assert.equal(calls.length, 2);
});

test("rate limits per ip", async () => {
  limitOk = false;
  const res = await get("/api/v0/stats/total", { headers: { "CF-Connecting-IP": "203.0.113.5" } });
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("Retry-After"), "60");
  assert.equal(calls.length, 0);
  await get("/api/v0/stats/total");
  assert.deepEqual(limitKeys, ["203.0.113.5", "unknown"]);
});

test("fetch falls back to assets outside /api/", async () => {
  const e = { ...env(), ASSETS: { fetch: async () => new Response("asset") } };
  const res = await worker.fetch(new Request(BASE + "/"), e, {});
  assert.equal(await res.text(), "asset");
});

// ---- /api/site: the place time zone (place.json) and GoatCounter's own zone (/me) ----
const ME = { user: { id: 1, email: "owner@example.com", settings: { timezone: "TH.Asia/Bangkok", api_token: "secret" } }, token: "tok2" };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
const today = () => new Date().toISOString().slice(0, 10);
const shift = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const route = ({ place = { zone: "Asia/Bangkok", city: "Bangkok" }, me = ME } = {}) => (req) => {
  if (req.url === PLACE) return typeof place === "function" ? place() : json(place);
  if (req.url === `${UP}/api/v0/me`) return typeof me === "function" ? me() : json(me);
  return new Response("?", { status: 500 });
};

test("site returns place zone, city and GoatCounter zone", async () => {
  upstream = route();
  const res = await get("/api/site");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.match(res.headers.get("Content-Type"), /application\/json/);
  assert.deepEqual(await res.json(), { tz: "Asia/Bangkok", gcTz: "Asia/Bangkok", city: "Bangkok" });
  const me = calls.find((c) => c.url === `${UP}/api/v0/me`);
  assert.equal(me.headers.get("Authorization"), "Bearer tok");
});

test("site never leaks /me fields", async () => {
  upstream = route();
  const res = await get("/api/site");
  const body = await res.text();
  assert.deepEqual(Object.keys(JSON.parse(body)).sort(), ["city", "gcTz", "tz"]);
  for (const s of ["owner@example.com", "secret", "tok2", "TH."]) assert.ok(!body.includes(s), s);
});

test("site applies a move whose date has come", async () => {
  upstream = route({ place: { zone: "Asia/Bangkok", city: "Bangkok", moves: [
    { from: shift(-30), zone: "Europe/Berlin", city: "Berlin" },
    { from: today(), zone: "Europe/Oslo", city: "Trondheim" },
    { from: shift(400), zone: "America/New_York", city: "New York" },
  ] } });
  const r = await (await get("/api/site")).json();
  assert.equal(r.tz, "Europe/Oslo");
  assert.equal(r.city, "Trondheim");
});

test("site ignores a move in the future", async () => {
  upstream = route({ place: { zone: "Asia/Bangkok", city: "Bangkok", moves: [{ from: shift(1), zone: "Europe/Oslo", city: "Trondheim" }] } });
  const r = await (await get("/api/site")).json();
  assert.equal(r.tz, "Asia/Bangkok");
  assert.equal(r.city, "Bangkok");
});

test("site drops invalid zones", async () => {
  upstream = route({ place: { zone: "Mars/Olympus", city: "Olympus" }, me: { user: { settings: { timezone: "XX.Not/AZone" } } } });
  const r = await (await get("/api/site")).json();
  assert.deepEqual(r, { tz: null, gcTz: null, city: "Olympus" });
});

test("site skips a move with an invalid zone", async () => {
  upstream = route({ place: { zone: "Asia/Bangkok", city: "Bangkok", moves: [{ from: shift(-1), zone: "Nowhere/Land", city: "Nowhere" }] } });
  const r = await (await get("/api/site")).json();
  assert.equal(r.tz, "Asia/Bangkok");
  assert.equal(r.city, "Bangkok");
});

test("site accepts a GoatCounter zone without country prefix", async () => {
  upstream = route({ me: { user: { settings: { timezone: "Europe/Oslo" } } } });
  assert.equal((await (await get("/api/site")).json()).gcTz, "Europe/Oslo");
});

test("site: place failure gives null place fields", async () => {
  for (const place of [() => { throw new TypeError("down"); }, () => new Response("x", { status: 500 }), () => new Response("not json")]) {
    store.clear();
    upstream = route({ place });
    const res = await get("/api/site");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { tz: null, gcTz: "Asia/Bangkok", city: null });
  }
});

test("site: GoatCounter failure gives null gcTz", async () => {
  for (const me of [() => { throw new TypeError("down"); }, () => new Response("bad token", { status: 401 }), () => json({})]) {
    store.clear();
    upstream = route({ me });
    const res = await get("/api/site");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { tz: "Asia/Bangkok", gcTz: null, city: "Bangkok" });
  }
});

test("site retries a failed GoatCounter lookup once", async () => {
  for (const first of [() => { throw new TypeError("down"); }, () => new Response("busy", { status: 503 })]) {
    store.clear();
    let n = 0;
    upstream = route({ me: () => (++n === 1 ? first() : json(ME)) });
    assert.equal((await (await get("/api/site")).json()).gcTz, "Asia/Bangkok");
    assert.equal(n, 2);
  }
});

test("site does not retry a rejected token", async () => {
  store.clear();
  let n = 0;
  upstream = route({ me: () => (++n, new Response("bad token", { status: 401 })) });
  assert.equal((await (await get("/api/site")).json()).gcTz, null);
  assert.equal(n, 1);
});

test("site: a failed GoatCounter lookup is not cached", async () => {
  store.clear();
  upstream = route({ me: () => new Response("busy", { status: 503 }) });
  assert.equal((await (await get("/api/site")).json()).gcTz, null);
  assert.equal(store.size, 0);
  upstream = route();
  const res = await get("/api/site");
  assert.equal(res.headers.get("X-Analytics-Cache"), "MISS");
  assert.equal((await res.json()).gcTz, "Asia/Bangkok");
});

test("site is edge-cached for an hour", async () => {
  upstream = route();
  const a = await get("/api/site");
  const n = calls.length;
  const b = await get("/api/site?x=1");
  assert.equal(n, 2);
  assert.equal(calls.length, n);
  assert.equal(a.headers.get("X-Analytics-Cache"), "MISS");
  assert.equal(b.headers.get("X-Analytics-Cache"), "HIT");
  assert.equal(b.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await b.json(), await a.json());
  assert.match(store.get(BASE + "/api/site?v=2").headers.get("Cache-Control"), /public, max-age=3600/);
});

test("site uses the per-ip limiter", async () => {
  limitOk = false;
  upstream = route();
  const res = await get("/api/site", { headers: { "CF-Connecting-IP": "203.0.113.9" } });
  assert.equal(res.status, 429);
  assert.equal(calls.length, 0);
  assert.deepEqual(limitKeys, ["203.0.113.9"]);
});

test("site only answers GET; /api/v0/me stays 404", async () => {
  assert.equal((await get("/api/site", { method: "POST" })).status, 405);
  assert.equal((await get("/api/v0/me")).status, 404);
  assert.equal((await get("/api/site/x")).status, 404);
  assert.equal(calls.length, 0);
});
