// Analytics dashboard client: Preact + htm, no build step. Vendor files and the
// time zone helpers come from upstream (MIT); see public/vendor/LICENSE-*.txt.
import { h, render, Fragment } from 'preact';
import { useState, useEffect, useMemo, useRef, useCallback } from 'preact/hooks';
import htm from 'htm';
const html = htm.bind(h);

// ============================================================
// CONSTANTS / HELPERS
// ============================================================
// Presets and day boundaries use the site zone from /api/site (see loadSite), not the browser's.
const GC_PREF = 'https://finerbrighterlighter.goatcounter.com/user/pref';
const ALL_TIME_START = '2026-03-01';
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CHART_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)'];

function fmtNum(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const num = Number(n);
  if (num >= 1_000_000) return (num / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (num >= 1_000) return (num / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  return num.toLocaleString();
}
const plural = (n, word) => `${fmtNum(n)} ${word}${n === 1 ? '' : 's'}`;
const fmtPct = (n) => Number.isFinite(n) ? (n > 0 ? '+' : '') + n.toFixed(1) + '%' : '—';

// ---- site time zone (zoned/startOfDay after upstream js/util.js) ----
let dtf;
const setZone = (tz) => {
  dtf = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric',
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
};
setZone('UTC');

// The zone is the place zone (place.json), else GoatCounter's own zone, else UTC.
// The request is small and edge-cached; after 1.5 s the page goes on without it.
// The time shows as the "site" measure in the browser's performance panel.
async function loadSite() {
  performance.mark('site-start');
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 1500);
  let s = {};
  try {
    const r = await fetch('/api/site', { signal: ctl.signal });
    if (r.ok) s = await r.json();
  } catch (e) {}
  clearTimeout(timer);
  performance.measure('site', 'site-start');
  let zone = 'UTC';
  for (const z of [s.tz, s.gcTz]) {
    try { if (z) { setZone(z); zone = z; break; } } catch (e) {} // a zone this browser does not know
  }
  return { tz: s.tz || null, gcTz: s.gcTz || null, zone };
}
const sitePromise = loadSite();
function zoned(date) {
  const o = {};
  for (const p of dtf.formatToParts(date)) if (p.type !== 'literal') o[p.type] = +p.value;
  return o;
}
const pad2 = (n) => String(n).padStart(2, '0');
const ymdOf = (date) => { const z = zoned(date); return `${z.year}-${pad2(z.month)}-${pad2(z.day)}`; };
const parseYMD = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const addDays = (ymd, n) => new Date(parseYMD(ymd) + n * 864e5).toISOString().slice(0, 10);
// The instant at which a calendar day starts in the site zone.
function dayStart(ymd) {
  const guess = parseYMD(ymd);
  let t = guess;
  for (let i = 0; i < 3; i++) {
    const z = zoned(new Date(t));
    t += guess - Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, z.second);
  }
  return new Date(t);
}

// One set of short names for every label ("Sep", never "Sept", whatever the browser's ICU says).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// "Dec"; with year "Dec 2025".
const fmtMonth = (ymd, year) => MONTHS[+ymd.slice(5, 7) - 1] + (year ? ' ' + ymd.slice(0, 4) : '');
// "5 Dec"; with year "5 Dec 2025".
const fmtDay = (ymd, year) => `${+ymd.slice(8, 10)} ${fmtMonth(ymd, year)}`;
// "Thu"; a ymd is a calendar day, so read the weekday in UTC.
const fmtWeekday = (ymd) => WEEKDAYS[new Date(parseYMD(ymd)).getUTCDay()];
// The start carries its year only when the range crosses a calendar year.
const fmtRange = (a, b) => a === b ? fmtDay(b, true)
  : `${fmtDay(a, a.slice(0, 4) !== b.slice(0, 4))} – ${fmtDay(b, true)}`;

// A custom range needs both dates and a start on or before the (capped) end.
const customOk = (a, b, today) => !!(a && b) && a <= (b < today ? b : today);

// N-day presets cover N calendar days in the site zone, today included. The API gets
// the instants of the site-zone day boundaries; the end is the current hour.
const SPAN = { '7d': 7, '30d': 30, '90d': 90, '365d': 365 };
function getDateRange(preset, customStart, customEnd) {
  const now = new Date();
  now.setUTCMinutes(0, 0, 0);
  const today = ymdOf(now);
  let from = addDays(today, 1 - (SPAN[preset] || 7)), to = today, end = now;
  if (preset === 'today') from = today;
  else if (preset === 'all') from = ALL_TIME_START;
  else if (preset === 'custom' && customOk(customStart, customEnd, today)) {
    from = customStart;
    // An end date in the future is cut back to today (the current hour).
    if (customEnd < today) { to = customEnd; end = new Date(dayStart(addDays(to, 1)) - 3600e3); } // 23:00 on the last day
  }
  const start = dayStart(from);
  return { start: start.toISOString(), end: end.toISOString(), from, to,
    days: Math.max(1, Math.round((end - start) / 864e5)) };
}

function getPreviousRange(start, end) {
  const s = new Date(start), span = new Date(end) - s;
  return { start: new Date(s - span).toISOString(), end: s.toISOString() };
}

function pickGroup(days) {
  if (days <= 1) return 'hour';
  if (days <= 60) return 'day';
  if (days <= 365) return 'week';
  return 'month';
}

// GoatCounter's hits payload uses site-local time, so read the components directly.
function formatDateLabel(iso, group, withYear) {
  if (group === 'hour') {
    const m = iso.match(/T(\d{2})/);
    const h = m ? parseInt(m[1], 10) : 0;
    return `${(h + 11) % 12 + 1} ${h < 12 ? 'AM' : 'PM'}`;
  }
  return ISO_DATE.test(iso.slice(0, 10)) ? fmtDay(iso.slice(0, 10), withYear) : iso;
}

// Country name → flag emoji. Falls back to 🌐 for unmapped names.
const COUNTRY_FLAGS = {
  'India':'🇮🇳','United States':'🇺🇸','United Kingdom':'🇬🇧','Germany':'🇩🇪','France':'🇫🇷','Japan':'🇯🇵',
  'Canada':'🇨🇦','Australia':'🇦🇺','Brazil':'🇧🇷','China':'🇨🇳','Russia':'🇷🇺','Spain':'🇪🇸','Italy':'🇮🇹',
  'Netherlands':'🇳🇱','Sweden':'🇸🇪','Norway':'🇳🇴','Switzerland':'🇨🇭','Singapore':'🇸🇬','Mexico':'🇲🇽',
  'United Arab Emirates':'🇦🇪','Pakistan':'🇵🇰','Bangladesh':'🇧🇩','Indonesia':'🇮🇩','Turkey':'🇹🇷',
  'South Korea':'🇰🇷','Vietnam':'🇻🇳','Poland':'🇵🇱','Argentina':'🇦🇷','Saudi Arabia':'🇸🇦',
  'South Africa':'🇿🇦','Egypt':'🇪🇬','Israel':'🇮🇱','Ireland':'🇮🇪','Belgium':'🇧🇪','Denmark':'🇩🇰',
  'Finland':'🇫🇮','Portugal':'🇵🇹','Greece':'🇬🇷','Czech Republic':'🇨🇿','Czechia':'🇨🇿','Romania':'🇷🇴',
  'Ukraine':'🇺🇦','New Zealand':'🇳🇿','Hong Kong':'🇭🇰','Taiwan':'🇹🇼','Thailand':'🇹🇭','Philippines':'🇵🇭',
  'Malaysia':'🇲🇾','Chile':'🇨🇱','Colombia':'🇨🇴','Austria':'🇦🇹','Hungary':'🇭🇺',
};
function flagFor(name, id) {
  if (typeof id === 'string' && /^[A-Z]{2}$/.test(id)) {
    return String.fromCodePoint(...[...id].map(c => 0x1F1E6 + c.charCodeAt(0) - 65));
  }
  return COUNTRY_FLAGS[name] || '🌐';
}

// Country name → ISO 3166-1 alpha-2, for the paths in assets/world-map.js.
// Names not found here fall back to window.WORLD_MAP_NAMES.
const COUNTRY_NAME_TO_CODE = {
  'United States':'US','United States of America':'US',
  'United Kingdom':'GB','Great Britain':'GB','England':'GB',
  'Russia':'RU','Russian Federation':'RU',
  'South Korea':'KR','Korea, Republic of':'KR','Republic of Korea':'KR',
  'North Korea':'KP','Korea, Democratic People’s Republic of':'KP',
  'Czech Republic':'CZ','Czechia':'CZ',
  'Vietnam':'VN','Viet Nam':'VN',
  'Iran':'IR','Iran, Islamic Republic of':'IR',
  'Syria':'SY','Syrian Arab Republic':'SY',
  'Tanzania':'TZ','Tanzania, United Republic of':'TZ',
  'Bolivia':'BO','Bolivia (Plurinational State of)':'BO',
  'Venezuela':'VE','Venezuela (Bolivarian Republic of)':'VE',
  'Moldova':'MD','Republic of Moldova':'MD',
  'Laos':'LA','Lao People’s Democratic Republic':'LA',
  'Brunei':'BN','Brunei Darussalam':'BN',
  'Macedonia':'MK','North Macedonia':'MK','Republic of Macedonia':'MK',
  'Ivory Coast':'CI','Cote d’Ivoire':'CI','Côte d’Ivoire':'CI',
  'Cape Verde':'CV','Cabo Verde':'CV',
  'East Timor':'TL','Timor-Leste':'TL',
  'Swaziland':'SZ','Eswatini':'SZ','eSwatini':'SZ',
  'Burma':'MM','Myanmar':'MM',
  'Falkland Islands':'FK','Falkland Is.':'FK',
  'DR Congo':'CD','Democratic Republic of the Congo':'CD','Congo (Kinshasa)':'CD',
  'Republic of the Congo':'CG','Congo':'CG','Congo (Brazzaville)':'CG',
  'Palestine':'PS','State of Palestine':'PS','Palestinian Territory':'PS',
  'Hong Kong':'HK','Macao':'MO','Macau':'MO',
  'Taiwan':'TW','Taiwan, Province of China':'TW',
  'Vatican':'VA','Holy See':'VA','Vatican City':'VA',
  'Kosovo':'XK',
};
function countryNameToCode(name) {
  if (!name) return null;
  const n = name.trim();
  return COUNTRY_NAME_TO_CODE[n] || (window.WORLD_MAP_NAMES && window.WORLD_MAP_NAMES[n]) || null;
}

// The map data (~29 KB gzip) loads only when the Countries row comes into view.
let mapLoad;
const loadMap = () => mapLoad || (mapLoad = new Promise((ok, fail) => {
  const s = document.createElement('script');
  s.src = 'assets/world-map.js';
  s.onload = ok;
  s.onerror = () => { mapLoad = null; fail(); };
  document.head.append(s);
}));

// ============================================================
// API
// ============================================================
// The Worker on this origin adds the GoatCounter token, caches answers at
// the edge and rate-limits, so the browser sends plain parallel GETs.
const STATUS_TEXT = { 404: 'Did not load (404)', 429: 'Too many requests, wait a minute', 502: 'The data source did not answer' };
const KEY_LABELS = { total: 'Total visitors', hits: 'Pageviews and top pages', languages: 'Languages', browsers: 'Browsers',
  systems: 'Operating systems', sizes: 'Devices', locations: 'Countries', campaigns: 'Campaigns' };
async function getJSON(endpoint, retry = true) {
  let res;
  try { res = await fetch(endpoint); }
  catch (e) {
    // iOS Safari can fail the first fetch after resume ("Load failed").
    if (retry) { await new Promise(r => setTimeout(r, 500)); return getJSON(endpoint, false); }
    throw new Error('No connection');
  }
  if (!res.ok) {
    const err = new Error(STATUS_TEXT[res.status] || `Did not load (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}
const rangeQuery = (r) => `start=${encodeURIComponent(r.start)}&end=${encodeURIComponent(r.end)}`;

// Code not needed on first paint loads on demand (js/year.js, ...).
const mods = {};
// A browser can remember a failed import, so each new try gets its own address.
const lazy = (name, n) => mods[name] || (mods[name] = import(`./${name}.js${n ? '?try=' + n : ''}`).catch((e) => { delete mods[name]; throw e; }));
function Lazy({ name, part, fallback = null, titles, ...p }) {
  const [m, setM] = useState(null);
  const [n, setN] = useState(0);
  const [bad, setBad] = useState(false);
  useEffect(() => { setBad(false); lazy(name, n).then(setM, () => setBad(true)); }, [name, n]);
  const again = () => setN(n + 1);
  if (bad) return titles ? titles.map((t) => html`<${ErrCard} title=${t} msg="No connection" retry=${again} />`)
    : html`<${LoadFail} onClose=${p.onClose} retry=${again} />`;
  return m ? html`<${m[part]} ...${p} />` : fallback;
}

// ============================================================
// HOOKS
// ============================================================
// Fires once when the ref'd element enters the viewport.
function useInView() {
  const ref = useRef(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    if (inView || !ref.current) return;
    if (typeof IntersectionObserver === 'undefined') { setInView(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setInView(true); io.disconnect(); } }, { threshold: 0.1 });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [inView]);
  return [ref, inView];
}

// Element width, for the SVG chart that draws in pixels.
function useWidth(dep) {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [dep]);
  return [ref, w];
}

// Tooltip state that a tap shows, and a scroll or pointer leave hides.
function useTip() {
  const [tip, setTip] = useState(null);
  useEffect(() => {
    if (!tip) return;
    const hide = () => setTip(null);
    window.addEventListener('scroll', hide, { passive: true });
    return () => window.removeEventListener('scroll', hide);
  }, [tip]);
  const leave = useCallback((e) => { if (e.pointerType !== 'touch') setTip(null); }, []);
  return [tip, setTip, leave];
}

// One open row per card; its detail rows load on first open.
function useDrill(url, pick, dateRange) {
  const [open, setOpen] = useState(null);
  const [cache, setCache] = useState({});
  const [loading, setLoading] = useState(null);
  useEffect(() => { setOpen(null); setCache({}); }, [dateRange]);
  const toggle = (id) => {
    if (open === id) { setOpen(null); return; }
    setOpen(id);
    if (!cache[id] || cache[id].error) load(id);
  };
  const load = async (id) => {
    setCache(p => ({ ...p, [id]: undefined }));
    setLoading(id);
    try {
      const r = await getJSON(`${url(id)}?${rangeQuery(dateRange)}&limit=10`);
      setCache(p => ({ ...p, [id]: pick(r) || [] }));
    } catch (e) {
      setCache(p => ({ ...p, [id]: { error: e.message } }));
    } finally {
      setLoading(null);
    }
  };
  return { open, toggle, retry: () => load(open), rows: cache[open], loading: loading !== null && loading === open };
}
const statsDrill = (page) => [(id) => `/api/v0/stats/${page}/${encodeURIComponent(id)}`, (r) => r.stats];

function relativeTime(ts) {
  if (!ts) return '';
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ago`;
}

// ============================================================
// SMALL BLOCKS
// ============================================================
const SkeletonKPI = () => html`<div class="card">
  <div class="sk sk-line sm" /><div class="sk sk-line lg" style="margin-top:14px" /><div class="sk sk-line sm" />
</div>`;
const SkeletonCard = ({ h = 200 }) => html`<div class="card">
  <div class="sk sk-line sm" /><div class="sk" style=${{ height: h, marginTop: 12, borderRadius: 8 }} />
</div>`;

function ErrCard({ title, msg, retry }) {
  return html`<div class="card fade-in">
    <div class="card-header"><h2 class="card-title">${title}</h2></div>
    <div class="card-error-row">
      <span>${msg}</span>
      <button onClick=${retry} class="retry-btn" aria-label=${`Retry ${title}`}>Retry</button>
    </div>
  </div>`;
}

// Find or the recap could not load: say so, because the press would otherwise do nothing.
function LoadFail({ onClose, retry }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  return html`<dialog class="ask" ref=${ref} aria-labelledby="ask-h" onClose=${onClose}>
    <h2 id="ask-h">This part did not load</h2>
    <p>The numbers on the page are still correct. Check the connection, then try again.</p>
    <div class="acts"><button onClick=${() => ref.current.close()}>Cancel</button><button class="main" onClick=${retry}>Try again</button></div>
  </dialog>`;
}

// The most common item of a card, as the sentence above its chart.
function mostCommon(rows, total, lead = 'Most common') {
  if (!rows.length || !total) return null;
  const n = rows[0].count, level = rows.filter((x) => x.count === n);
  if (level.length > 2) return `No clear leader: ${level.length} are level with ${fmtNum(n)} each.`;
  if (level.length === 2) return `${lead}: ${level[0].name} and ${level[1].name}, ${fmtNum(n)} each of ${fmtNum(total)}.`;
  return `${lead}: ${rows[0].name}, ${fmtNum(n)} of ${fmtNum(total)} (${Math.round(n / total * 100)}%).`;
}

function KPICard({ label, value, trend, sub, isString }) {
  let cls = 'flat', icon = '→';
  if (trend > 0.5) { cls = 'up'; icon = '▲'; } else if (trend < -0.5) { cls = 'down'; icon = '▼'; }
  return html`<div class="card card-hover fade-in">
    <p class="kpi-label">${label}</p>
    <div class=${'kpi-value' + (isString ? ' string' : '')} title=${isString ? value : undefined}>${value}</div>
    ${Number.isFinite(trend) && html`<span class=${'kpi-trend ' + cls}><span aria-hidden="true">${icon}</span> ${fmtPct(trend)}</span>`}
    ${sub && html`<div class="kpi-sub">${sub}</div>`}
  </div>`;
}

const Chevron = ({ open, style }) => html`<span class=${'row-chevron' + (open ? ' open' : '')} aria-hidden="true" style=${style}>▸</span>`;

// Detail rows under an open row (referrers, versions, regions).
function DetailPanel({ tag = 'li', style, title, d, loading, retry, cfg }) {
  const max = Array.isArray(d) ? Math.max(1, ...d.map(r => r.count || 0)) : 1;
  const note = (text, color) => html`<div style=${{ fontSize: "max(14px,.875rem)", color }}>${text}</div>`;
  return html`<${tag} class="ref-panel" style=${style}>
    <p class="ref-panel-title">${title}</p>
    ${loading && note('Loading…', 'var(--text-muted)')}
    ${d && d.error && html`${note(d.error, 'var(--danger)')}<button class="retry-btn" onClick=${retry}>Retry</button>`}
    ${Array.isArray(d) && d.length === 0 && note(cfg.empty || 'No detail data.', 'var(--text-muted)')}
    ${Array.isArray(d) && d.length > 0 && html`<ul class="ref-list">
      ${d.slice(0, 8).map((r, i) => html`<li key=${i} style=${cfg.bars === false ? undefined : 'position:relative'}>
        <span class="ref-name">${r.name || cfg.unnamed || '(unknown)'}</span>
        <span class="row-value">${fmtNum(r.count)}</span>
        ${cfg.bars !== false && html`<span class="row-bar" style=${{ width: ((r.count || 0) / max * 100) + '%' }} />`}
      </li>`)}
    </ul>`}
  </${tag}>`;
}

// ============================================================
// TRAFFIC AREA CHART (SVG; monotone curve as Recharts type="monotone")
// ============================================================
// Monotone cubic path, same tangents as d3 curveMonotoneX (Recharts type="monotone").
function monotonePath(p) {
  const n = p.length, f = (v) => v.toFixed(1);
  if (n < 3) return n ? 'M' + p.map(q => f(q[0]) + ',' + f(q[1])).join('L') : '';
  const h = [], s = [], t = [];
  for (let i = 0; i < n - 1; i++) { h.push(p[i + 1][0] - p[i][0]); s.push((p[i + 1][1] - p[i][1]) / (h[i] || 1)); }
  for (let i = 1; i < n - 1; i++) {
    t[i] = (Math.sign(s[i - 1]) + Math.sign(s[i])) *
      Math.min(Math.abs(s[i - 1]), Math.abs(s[i]), 0.5 * Math.abs((s[i - 1] * h[i] + s[i] * h[i - 1]) / (h[i - 1] + h[i]))) || 0;
  }
  t[0] = (3 * s[0] - t[1]) / 2;
  t[n - 1] = (3 * s[n - 2] - t[n - 2]) / 2;
  let d = `M${f(p[0][0])},${f(p[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = p[i], [x1, y1] = p[i + 1], k = h[i] / 3;
    d += `C${f(x0 + k)},${f(y0 + k * t[i])} ${f(x1 - k)},${f(y1 - k * t[i + 1])} ${f(x1)},${f(y1)}`;
  }
  return d;
}
// Tick step for 4 intervals from 0, as Recharts' nice ticks (5 ticks).
function niceStep(max) {
  const rough = Math.max(max, 1e-9) / 4, d = Math.floor(Math.log10(rough)) + 1, v = 10 ** d, s = d !== 1 ? 0.05 : 0.1;
  return +(Math.ceil(+(rough / v / s).toFixed(9)) * s * v).toPrecision(12);
}

const CH = 320, CL = 40, CR = 8, CT = 8, CB = 30, CHAR_W = 6.6;
const BUCKET = { hour: 'hour', day: 'day', week: 'week, from', month: 'month' };
// The finding above the chart. `live`: the range ends now, so the last point is not complete.
function trafficFinding(series, group, name) {
  const max = Math.max(...series.map(p => p.count)), at = series.filter(p => p.count === max);
  return at.length > 1 ? `No single busiest ${group}: ${at.length} are level with ${plural(max, 'pageview')}.`
    : `Busiest ${BUCKET[group]}: ${name(at[0])}, with ${plural(max, 'pageview')}.`;
}
function TrafficChart({ series, group, live }) {
  const isEmpty = !series.length || series.every(d => d.count === 0);
  const [ref, W] = useWidth(isEmpty);
  const [tip, setTip, leave] = useTip();
  const withYear = series.length > 1 && series[0].ts.slice(0, 4) !== series[series.length - 1].ts.slice(0, 4);

  const g = useMemo(() => {
    if (!W || isEmpty) return null;
    const n = series.length, pw = W - CL - CR, ph = CH - CT - CB, base = CT + ph;
    const step = niceStep(Math.max(...series.map(p => p.count))), ymax = step * 4;
    const x = (i) => CL + (n > 1 ? i * pw / (n - 1) : pw / 2);
    const y = (v) => base - v / ymax * ph;
    const pts = series.map((p, i) => [x(i), y(p.count)]);
    const line = monotonePath(pts);
    const labels = series.map(p => formatDateLabel(p.ts, group, withYear));
    // Keep the last label and every k-th one before it, 20 px apart (Recharts preserveEnd, minTickGap 20).
    const lw = Math.max(...labels.map(l => l.length)) * CHAR_W;
    const every = n > 1 ? Math.max(1, Math.ceil((lw + 20) / (pw / (n - 1)))) : 1;
    const xt = [];
    for (let i = n - 1; i >= 0; i -= every) xt.push(i);
    return { n, pw, base, x, y, pts, line, labels, xt, lw, yt: [0, 1, 2, 3, 4].map(k => k * step),
      area: `${line}L${pts[n - 1][0]},${base}L${pts[0][0]},${base}Z` };
  }, [W, series, group, withYear, isEmpty]);

  const point = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = g.n > 1 ? Math.round((e.clientX - r.left - CL) / (g.pw / (g.n - 1))) : 0;
    setTip({ i: Math.max(0, Math.min(g.n - 1, i)), mx: e.clientX - r.left, my: e.clientY - r.top });
  };
  const t = tip && g && tip.i < g.n ? tip : null;
  const name = (p) => group === 'month' ? fmtMonth(p.ts, true) : formatDateLabel(p.ts, group, withYear);
  const finding = isEmpty ? '' : trafficFinding(series, group, name);

  return html`<div class="card fade-in">
    <div class="card-header"><div>
      <h2 class="card-title">Visitors over time</h2>
      ${isEmpty ? null : html`<p class="finding">${finding}</p>
      ${live && html`<p class="card-subtitle">Pageviews per ${group}. The last ${group} is not over yet.</p>`}
      ${!live && html`<p class="card-subtitle">Pageviews per ${group}.</p>`}`}
    </div></div>
    ${isEmpty ? html`<div class="empty-state">No traffic data for this period.</div>` : html`
    <div class="chart-wrap" ref=${ref}>
      ${g && html`<svg class="chart" role="img" aria-label=${finding} width=${W} height=${CH} onPointerMove=${point} onPointerDown=${point} onPointerLeave=${leave}>
        ${g.yt.map(v => html`<line class="chart-grid" x1=${CL} x2=${W - CR} y1=${g.y(v)} y2=${g.y(v)} stroke-dasharray="3 3" opacity="0.3" />`)}
        <path class="chart-area" d=${g.area} />
        <path d=${g.line} fill="none" stroke="var(--accent)" stroke-width="2" />
        ${g.yt.map(v => html`<text x=${CL - 8} y=${g.y(v)} dy="0.355em" text-anchor="end">${fmtNum(v)}</text>`)}
        ${g.xt.map(i => html`<text x=${Math.max(g.lw / 2, Math.min(W - g.lw / 2, g.x(i)))} y=${g.base + 8} dy="0.71em" text-anchor="middle">${g.labels[i]}</text>`)}
        ${t && html`<line class="chart-cursor" x1=${g.x(t.i)} x2=${g.x(t.i)} y1=${CT} y2=${g.base} />
          <circle cx=${g.pts[t.i][0]} cy=${g.pts[t.i][1]} r="5" fill="var(--accent)" />`}
      </svg>`}
      ${t && html`<div class="chart-tip" style=${{ left: g.x(t.i) + 10 > W - 150 ? g.x(t.i) - 150 : g.x(t.i) + 10, top: Math.max(0, Math.min(t.my + 10, CH - 70)) }}>
        <b>${g.labels[t.i]}</b>
        <span>Pageviews: ${fmtNum(series[t.i].count)}</span>
      </div>`}
    </div>
    <details class="values"><summary>Show the numbers as a table</summary>
      <table><thead><tr><th scope="col">${group[0].toUpperCase() + group.slice(1)}</th><th scope="col">Pageviews</th></tr></thead>
        <tbody>${series.map(p => html`<tr><th scope="row">${name(p)}</th><td>${p.count.toLocaleString()}</td></tr>`)}</tbody></table>
    </details>`}
  </div>`;
}

// ============================================================
// LIST CARD: top pages, languages, countries, campaigns
// ============================================================
// `drill` sets the detail endpoint and texts; `map` puts the world map above the list.
function ListCard({ head, items, denom, name, tip, empty = 'No data.', drill, dateRange, map, focus }) {
  const [showAll, setShowAll] = useState(false);
  const ul = useRef(null);
  const d = useDrill(drill ? drill.url : null, drill ? drill.pick : null, dateRange);
  const max = Math.max(1, ...items.map(x => x.count));
  const visible = showAll ? items : items.slice(0, 8);
  // Find opens a row from outside: show it, open it, scroll to it.
  useEffect(() => {
    if (!focus || !drill) return;
    if (items.findIndex(x => x.id === focus.id) >= 8) setShowAll(true);
    if (d.open !== focus.id) d.toggle(focus.id);
    requestAnimationFrame(() => ul.current?.querySelector('[aria-expanded="true"]')?.scrollIntoView({ block: 'center' }));
  }, [focus]);

  return html`<div class=${'card fade-in' + (map ? ' with-map' : '')}>
    ${head}
    ${map && html`<${WorldMap} ...${map} highlightCountry=${d.open} />`}
    ${!items.length ? html`<div class="empty-state">${empty}</div>` : html`<ul class="row-list" ref=${ul}>
      ${visible.map((x, i) => {
        const id = x.id, open = drill && d.open === id;
        return html`<${Fragment} key=${id ?? i}>
          <li class=${'row-item' + (drill ? ' clickable' : '')}>
            ${drill ? html`<button class="row-name row-btn truncate" title=${tip(x)} aria-expanded=${open} onClick=${() => d.toggle(id)}><${Chevron} open=${open} />${name(x)}</button>`
              : html`<span class="row-name truncate" title=${tip(x)}>${name(x)}</span>`}
            <span>
              <span class="row-value">${fmtNum(x.count)}</span>
              <span class="row-pct">${(denom > 0 ? (x.count / denom) * 100 : 0).toFixed(1)}%</span>
            </span>
            <span class="row-bar" style=${{ width: (x.count / max) * 100 + '%' }} />
          </li>
          ${open && html`<${DetailPanel} title=${drill.title(x)} d=${d.rows} loading=${d.loading} retry=${d.retry} cfg=${drill} />`}
        </${Fragment}>`;
      })}
    </ul>`}
    ${items.length > 8 && html`<button class="show-more" aria-expanded=${showAll} onClick=${() => setShowAll(s => !s)}>
      ${showAll ? 'Show less' : `Show all (${items.length})`}
    </button>`}
  </div>`;
}

const PAGE_DRILL = { url: (id) => `/api/v0/stats/refs/${id}`, pick: (r) => r.refs, title: (p) => `Top referrers for ${p.path}`,
  empty: 'No referrers tracked.', unnamed: '(direct)', bars: false };

function TopPagesCard({ paths, total, dateRange, focus }) {
  // GoatCounter returns `path_id`; older snapshots used `id`.
  const items = useMemo(() => paths.map(p => ({ ...p, id: p.path_id ?? p.id })).sort((a, b) => b.count - a.count), [paths]);
  // If the total card failed, share of the listed rows beats 0.0% everywhere.
  const denom = total > 0 ? total : items.reduce((s, p) => s + p.count, 0);
  return html`<${ListCard} items=${items} denom=${denom} dateRange=${dateRange} drill=${PAGE_DRILL} focus=${focus} empty="No page data."
    head=${html`<div class="card-header">
      <div><h2 class="card-title">Top pages</h2><p class="card-subtitle">Choose a page to see its referrers</p></div>
      <span class="card-subtitle">${plural(items.length, 'path')}</span>
    </div>`}
    tip=${(p) => p.path}
    name=${(p) => html`${p.path}${p.title ? html`<span class="muted"> — ${p.title}</span>` : null}`} />`;
}

function TopListCard({ title, subtitle, stats, prefix, page, dateRange, map }) {
  const items = useMemo(() => (stats || []).map(x => ({ ...x, id: x.id || x.name || '' })).sort((a, b) => b.count - a.count), [stats]);
  const drill = useMemo(() => {
    if (!page) return null;
    const [url, pick] = statsDrill(page);
    return { url, pick, title: (x) => `${x.name} breakdown` };
  }, [page]);
  return html`<${ListCard} items=${items} denom=${items.reduce((s, x) => s + (x.count || 0), 0)} dateRange=${dateRange} drill=${drill} map=${map}
    head=${html`<div class="card-header"><div><h2 class="card-title">${title}</h2>
      ${map && items.length > 0 && html`<p class="finding">${mostCommon(items, items.reduce((s, x) => s + (x.count || 0), 0), 'Most visitors')}</p>`}</div>${subtitle && html`<span class="card-subtitle">${subtitle}</span>`}</div>`}
    tip=${(x) => x.name}
    name=${(x) => html`${prefix ? prefix(x) : null}${x.name || '(none)'}`} />`;
}

// ============================================================
// DONUT CHART (browsers / OS / devices)
// ============================================================
// /stats/sizes puts the category in `id` ("phone", "desktop") and leaves `name` empty.
const DEVICE_LABELS = { phone: 'Phones', tablet: 'Tablets', desktop: 'Laptop/Desktop', desktophd: 'HD Display', unknown: 'Unknown' };

// Ring sector; angles in radians, counter-clockwise from 3 o'clock (Recharts Pie default).
function sector(r0, r1, a0, a1) {
  if (a1 - a0 >= 2 * Math.PI - 1e-6) a1 = a0 + 2 * Math.PI - 1e-4;
  const p = (r, a) => `${(r * Math.cos(a)).toFixed(2)},${(-r * Math.sin(a)).toFixed(2)}`;
  const big = a1 - a0 > Math.PI ? 1 : 0;
  return `M${p(r1, a0)}A${r1},${r1} 0 ${big} 0 ${p(r1, a1)}L${p(r0, a1)}A${r0},${r0} 0 ${big} 1 ${p(r0, a0)}Z`;
}

function DonutCard({ title, stats, deviceMode, dateRange, page }) {
  const d = useDrill(...statsDrill(page), dateRange);
  const [tip, setTip, leave] = useTip();
  const wrap = useRef(null);

  const chartData = useMemo(() => {
    let data = (stats || []).map((x) => ({
      name: deviceMode
        ? (DEVICE_LABELS[x.id] || (x.name && x.name.trim()) || (x.id ? x.id.charAt(0).toUpperCase() + x.id.slice(1) : 'Unknown'))
        : (x.name || 'Unknown'),
      value: x.count || 0, apiId: x.id || x.name || '',
    })).filter(x => x.value > 0);
    if (deviceMode) {
      const merged = {};
      for (const x of data) (merged[x.name] ||= { ...x, value: 0 }).value += x.value;
      data = Object.values(merged);
    }
    data.sort((a, b) => b.value - a.value);
    if (data.length <= 6) return data;
    return [...data.slice(0, 5), { name: 'Other', value: data.slice(5).reduce((s, x) => s + x.value, 0), apiId: '__other__' }];
  }, [stats, deviceMode]);

  const total = chartData.reduce((s, x) => s + x.value, 0);
  const drill = (x) => { if (x.apiId !== '__other__') d.toggle(x.apiId); };
  const expandedItem = d.open !== null ? chartData.find(x => x.apiId === d.open) : null;
  let a = 0;
  const slices = chartData.map((x, i) => { const a0 = a; a += x.value / (total || 1) * 2 * Math.PI; return { x, i, a0, a1: a }; });
  const point = (s) => (e) => {
    const r = wrap.current.getBoundingClientRect();
    setTip({ i: s.i, mx: e.clientX - r.left, my: e.clientY - r.top });
  };
  const t = tip && chartData[tip.i];

  return html`<div class="card fade-in">
    <div class="card-header"><div><h2 class="card-title">${title}</h2>
      ${total > 0 && html`<p class="finding">${mostCommon(chartData.filter(x => x.apiId !== '__other__').map(x => ({ name: x.name, count: x.value })), total)}</p>`}</div></div>
    ${!chartData.length || total === 0 ? html`<div class="empty-state">No data.</div>` : html`
      <div class="chart-wrap-sm" ref=${wrap}>
        <svg class="chart" aria-hidden="true" width="100%" height="100%" viewBox="-110 -110 220 220">
          ${slices.map((s) => {
            const on = s.x.apiId === d.open || (tip && tip.i === s.i && s.x.apiId !== '__other__');
            return html`<path d=${sector(55, on ? 86 : 80, s.a0, s.a1)} fill=${CHART_COLORS[s.i % CHART_COLORS.length]}
              stroke=${on ? 'var(--accent-hover)' : 'var(--bg-surface)'} stroke-width="2" style="cursor:pointer"
              onPointerMove=${point(s)} onPointerDown=${point(s)} onPointerLeave=${leave} onClick=${() => drill(s.x)} />`;
          })}
        </svg>
        <div class="donut-total"><div class="donut-num">${fmtNum(total)}</div><div class="donut-lbl">Total</div></div>
        ${t && html`<div class="chart-tip" style=${{ left: Math.max(0, tip.mx - 150 < 0 ? tip.mx + 10 : tip.mx - 150), top: tip.my + 10 }}>
          <span>${t.name}: ${fmtNum(t.value)} (${((t.value / total) * 100).toFixed(1)}%)</span>
        </div>`}
      </div>
      <div class="legend-row">
        ${chartData.map((x, i) => {
          const other = x.apiId === '__other__', on = d.open === x.apiId;
          return html`<${other ? 'span' : 'button'} key=${i} ...${other ? {} : { onClick: () => drill(x), 'aria-expanded': on }}>
            <span class="legend-dot" style=${{ background: CHART_COLORS[i % CHART_COLORS.length] }} />
            <span class="legend-name" style=${on ? 'font-weight:700;color:var(--text)' : undefined}>${x.name}</span>
            <span class="legend-num">${fmtNum(x.value)}</span>
            ${!other && html`<${Chevron} open=${on} style="margin-left:4px" />`}
          </${other ? 'span' : 'button'}>`;
        })}
      </div>
      ${expandedItem && html`<${DetailPanel} tag="div" style="margin-top:8px" title=${`${expandedItem.name} breakdown`}
        d=${d.rows} loading=${d.loading} retry=${d.retry} cfg=${{}} />`}
    `}
  </div>`;
}

// ============================================================
// WORLD MAP: choropleth above the Countries list (three sqrt tiers).
// ============================================================
function WorldMap({ data, total, highlightCountry }) {
  const [ready, setReady] = useState(!!window.WORLD_MAP_PATHS);
  const [tooltip, setTooltip] = useState(null);
  const wrapRef = useRef(null);
  useEffect(() => { if (!ready) loadMap().then(() => setReady(true), () => {}); }, []);

  // Resolve names to ISO codes; unmapped names logged with ?debug=1.
  const byCode = useMemo(() => {
    const out = new Map(), unmapped = [];
    if (!ready) return out;
    for (const row of (data || [])) {
      if (!row || !row.count) continue;
      const code = countryNameToCode(row.name);
      if (!code) { unmapped.push(row.name); continue; }
      const prev = out.get(code);
      out.set(code, prev ? { ...prev, count: prev.count + row.count } : { name: row.name, id: row.id, count: row.count });
    }
    if (unmapped.length && new URLSearchParams(location.search).get('debug') === '1') console.warn('[WorldMap] Unmapped country names:', unmapped);
    return out;
  }, [data, ready]);

  const highlightCode = highlightCountry ? (countryNameToCode(highlightCountry) || highlightCountry) : null;
  const paths = window.WORLD_MAP_PATHS;
  const renderedPaths = useMemo(() => {
    if (!paths) return null;
    let maxCount = 0;
    for (const v of byCode.values()) if (v.count > maxCount) maxCount = v.count;
    return Object.keys(paths).map((code) => {
      const entry = byCode.get(code);
      // Three flat tiers (sqrt scale): an opacity blend over a coloured tile reads as a different hue.
      let tier;
      if (entry) {
        const norm = maxCount > 0 ? Math.sqrt(entry.count) / Math.sqrt(maxCount) : 1;
        tier = norm > 2 / 3 ? '3' : norm > 1 / 3 ? '2' : '1';
      }
      return html`<path key=${code} d=${paths[code]} data-code=${code} data-has=${entry ? '1' : '0'}
        class=${code === highlightCode ? 'map-selected' : undefined} data-tier=${tier} />`;
    });
  }, [paths, byCode, highlightCode]);

  // One delegated handler on the SVG root reads data-code from the path under the pointer.
  const handlePoint = (e) => {
    const target = e.target.closest && e.target.closest('path');
    const entry = target && target.dataset.has === '1' && byCode.get(target.dataset.code);
    if (!entry) { setTooltip(null); return; }
    const r = wrapRef.current.getBoundingClientRect();
    const p = e.touches && e.touches[0] ? e.touches[0] : e;
    setTooltip({ x: p.clientX - r.left, y: p.clientY - r.top, ...entry,
      pct: total > 0 ? ((entry.count / total) * 100).toFixed(1) : '0.0' });
  };

  // Mobile: a scroll hides the tooltip.
  useEffect(() => {
    if (!tooltip) return;
    const dismiss = () => setTooltip(null);
    window.addEventListener('scroll', dismiss, { passive: true });
    return () => window.removeEventListener('scroll', dismiss);
  }, [tooltip]);

  if (!paths) return null;
  const wrapW = (wrapRef.current && wrapRef.current.clientWidth) || 1000;
  return html`<div class="world-map-wrap" ref=${wrapRef}>
    <svg class="world-map" viewBox=${window.WORLD_MAP_VIEWBOX || '0 0 1000 500'} preserveAspectRatio="xMidYMid meet"
      role="img" aria-label="World map of visitor countries"
      onMouseMove=${handlePoint} onMouseLeave=${() => setTooltip(null)} onTouchStart=${handlePoint} onTouchMove=${handlePoint}>
      ${renderedPaths}
    </svg>
    ${tooltip && html`<div class="map-tooltip" style=${{ left: Math.max(4, Math.min(tooltip.x + 12, wrapW - 200)), top: Math.max(4, tooltip.y - 50) }}>
      <div class="tt-name">${flagFor(tooltip.name, tooltip.id)} ${tooltip.name}</div>
      <div class="tt-stats">${fmtNum(tooltip.count)} · ${tooltip.pct}%</div>
    </div>`}
    <div class="map-legend" aria-hidden="true"><span>Less</span><span class="map-legend-bar" /><span>More</span></div>
  </div>`;
}

// Native <input type="date"> renders in the browser locale (often
// mm/dd/yyyy), so take ISO yyyy-mm-dd as text and commit only valid dates.
// A half-typed date is not an error: the check runs when the person leaves the field, then live.
function DateField({ id, value, onChange, label, error }) {
  const [draft, setDraft] = useState(value);
  const [left, setLeft] = useState(false);
  useEffect(() => setDraft(value), [value]);
  const valid = (v) => ISO_DATE.test(v) && !isNaN(parseYMD(v)) && addDays(v, 0) === v;
  const msg = left && !valid(draft) ? 'Write the date as 2026-12-31.' : valid(draft) ? error : '';
  return html`<div class="field">
    <label for=${id}>${label}</label>
    <input id=${id} type="text" inputMode="text" autoComplete="off" placeholder="yyyy-mm-dd" value=${draft}
      aria-invalid=${msg ? 'true' : undefined} aria-describedby=${msg ? id + '-e' : undefined} onBlur=${() => setLeft(true)}
      onInput=${(e) => { const v = e.target.value.trim(); setDraft(v); if (valid(v)) { setLeft(false); onChange(v); } }} />
    ${msg && html`<p class="field-err" id=${id + '-e'} role="alert">${msg}</p>`}
  </div>`;
}

// A two-tile row whose code and data load when it comes into view.
function LazyRow({ id, cls, part, ready, titles, ...p }) {
  const [ref, inView] = useInView();
  const sk = html`<${SkeletonCard} /><${SkeletonCard} />`;
  return html`<section id=${id} ref=${ref} class=${'grid ' + cls}>
    ${inView && ready ? html`<${Lazy} name="year" part=${part} titles=${titles} fallback=${sk} ...${p} />` : sk}
  </section>`;
}

// ============================================================
// DASHBOARD
// ============================================================
const PRESETS = [['today', 'Today'], ['7d', '7d'], ['30d', '30d'], ['90d', '90d'], ['all', 'All'], ['custom', 'Custom']];
const PRESET_LABEL = { today: 'today', '7d': 'last 7 days', '30d': 'last 30 days', '90d': 'last 90 days', all: 'all time', custom: 'selected range' };
const PREV_LABEL = { today: 'the same time before', '7d': 'the 7 days before', '30d': 'the 30 days before', '90d': 'the 90 days before', custom: 'the period before' };

// The address keeps the range (?range=30d, ?range=custom&from=…&to=…), so reload and bookmarks keep it too.
function rangeFromUrl() {
  const q = new URLSearchParams(location.search), r = q.get('range'), day = (k) => ISO_DATE.test(q.get(k) || '') && !isNaN(parseYMD(q.get(k))) ? q.get(k) : '';
  return { preset: PRESETS.some(([v]) => v === r) ? r : '7d', from: day('from'), to: day('to') };
}
const urlRange = rangeFromUrl();

function Dashboard() {
  const [preset, setPreset] = useState(urlRange.preset);
  const [customStart, setCustomStart] = useState(urlRange.from);
  const [customEnd, setCustomEnd] = useState(urlRange.to);
  const [data, setData] = useState({});
  const [errors, setErrors] = useState({}); // per-key error map
  const [prevTotal, setPrevTotal] = useState(null);
  const [find, setFind] = useState(false); // false, 'tap' or 'key'
  const [recap, setRecap] = useState(false);
  const [focusPage, setFocusPage] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [progress, setProgress] = useState({ fired: 0, done: 0 });
  const [, setNowTick] = useState(0); // re-render so "Updated Xs ago" ticks
  const [site, setSite] = useState(null); // { tz, gcTz, zone } from /api/site; no fetch before it
  useEffect(() => { sitePromise.then(setSite); }, []);

  const dateRange = useMemo(() => getDateRange(preset, customStart, customEnd), [preset, customStart, customEnd, site]);
  const { start, end, days } = dateRange;
  // Custom starts with the range on screen, so there is always a valid range to change.
  const pickRange = (val) => {
    if (val === 'custom' && !(customStart && customEnd)) { setCustomStart(dateRange.from); setCustomEnd(dateRange.to); }
    setPreset(val);
  };
  useEffect(() => {
    const u = new URL(location.href), q = u.searchParams;
    for (const k of ['range', 'from', 'to']) q.delete(k);
    if (preset !== '7d') q.set('range', preset);
    if (preset === 'custom') { q.set('from', customStart); q.set('to', customEnd); }
    if (u.href !== location.href) history.replaceState(history.state, '', u);
  }, [preset, customStart, customEnd]);
  const group = pickGroup(days);

  // Single source of truth for the URL of each data key (tiers and retry).
  const endpointFor = useCallback((key) =>
    `/api/v0/stats/${key}?${key === 'hits' ? 'limit=20&' : ''}${rangeQuery({ start, end })}`, [start, end]);

  // Reset state when range or refresh changes.
  useEffect(() => {
    setData({});
    setErrors({});
    setPrevTotal(null);
    setProgress({ fired: 0, done: 0 });
  }, [start, end, refreshTick]);

  // Per-key fetch; a single failure never bricks the dashboard. Also the
  // per-card and banner retry.
  const loadKey = useCallback(async (k, cancelledRef = { current: false }) => {
    setErrors(prev => { if (!(k in prev)) return prev; const n = { ...prev }; delete n[k]; return n; });
    setProgress(p => ({ ...p, fired: p.fired + 1 }));
    try {
      const res = await getJSON(endpointFor(k));
      if (!cancelledRef.current) setData(prev => ({ ...prev, [k]: res }));
    } catch (e) {
      if (cancelledRef.current) return;
      // campaigns is optional; older self-hosted instances may 404
      if (k === 'campaigns' && e.status === 404) setData(prev => ({ ...prev, campaigns: { stats: [] } }));
      else setErrors(prev => ({ ...prev, [k]: e.message }));
    } finally {
      setProgress(p => ({ ...p, done: p.done + 1 }));
    }
  }, [endpointFor]);

  // A tier fires all its keys at once.
  const runTier = useCallback((keys, cancelledRef) => Promise.all(keys.map(k => loadKey(k, cancelledRef))), [loadKey]);

  // Tier 1: always fires. Languages is here (not lazy) because it shares a
  // row with Top Pages and an asymmetric skeleton looks broken.
  useEffect(() => {
    if (!site) return;
    const cancelledRef = { current: false };
    runTier(['total', 'hits', 'languages'], cancelledRef)
      .then(() => { if (!cancelledRef.current) setLastUpdatedAt(Date.now()); });
    // Previous-period total for the trend (best-effort). All time has no previous period.
    if (preset !== 'all') {
      setProgress(p => ({ ...p, fired: p.fired + 1 }));
      getJSON(`/api/v0/stats/total?${rangeQuery(getPreviousRange(start, end))}`)
        .then(r => r.total ?? r.total_utc ?? null, () => null)
        .then(v => {
          if (!cancelledRef.current) setPrevTotal(v);
          setProgress(p => ({ ...p, done: p.done + 1 }));
        });
    }
    return () => { cancelledRef.current = true; };
  }, [start, end, preset, refreshTick, runTier, site]);

  // Lazy tiers: donut row, countries (with map), campaigns.
  const useLazyTier = (keys, onView) => {
    const [ref, inView] = useInView();
    useEffect(() => {
      if (!inView || !site) return;
      if (onView) onView().catch(() => {});
      const cancelledRef = { current: false };
      runTier(keys, cancelledRef);
      return () => { cancelledRef.current = true; };
    }, [inView, refreshTick, runTier, site]);
    return ref;
  };
  const donutRowRef = useLazyTier(['browsers', 'systems', 'sizes']);
  const geoRowRef = useLazyTier(['locations'], loadMap);
  const campaignsRef = useLazyTier(['campaigns']);

  // bfcache restore: stale state, force a full re-fetch.
  useEffect(() => {
    const onPageShow = (e) => { if (e.persisted) setRefreshTick(t => t + 1); };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  // Tick every 10s so the "Updated Xs ago" label stays current.
  useEffect(() => {
    if (!lastUpdatedAt) return;
    const id = setInterval(() => setNowTick(t => t + 1), 10_000);
    return () => clearInterval(id);
  }, [lastUpdatedAt]);

  // "/" opens Find (desktop).
  useEffect(() => {
    const slash = (e) => {
      if (e.key === '/' && !e.target.closest('input, textarea, dialog')) { e.preventDefault(); setFind('key'); }
    };
    document.addEventListener('keydown', slash);
    return () => document.removeEventListener('keydown', slash);
  }, []);

  // The menu is a popover: the browser closes it with Escape or a press outside, and returns the focus.
  const menuRef = useRef(null), moreRef = useRef(null);
  const placeMenu = (e) => {
    if (e.newState !== 'open') return;
    const r = moreRef.current.getBoundingClientRect(), s = menuRef.current.style;
    s.top = r.bottom + scrollY + 8 + 'px';
    s.right = document.documentElement.clientWidth - r.right + 'px';
  };
  const fromMenu = (fn) => () => { menuRef.current.hidePopover(); fn(); };

  // Time series for the traffic chart from per-path stats. The API returns
  // { day, daily, hourly } per day; week and month buckets are summed here.
  const hits = data.hits && Array.isArray(data.hits.hits) ? data.hits.hits : [];
  const trafficSeries = useMemo(() => {
    const buckets = new Map();
    const add = (key, n) => buckets.set(key, (buckets.get(key) || 0) + (n || 0));
    for (const path of hits) {
      for (const s of (path.stats || [])) {
        const day = s.day.slice(0, 10);
        if (group === 'hour' && Array.isArray(s.hourly)) {
          s.hourly.forEach((cnt, hour) => add(`${day}T${pad2(hour)}:00:00Z`, cnt));
        } else if (group === 'week' && ISO_DATE.test(day)) {
          add(addDays(day, -((new Date(parseYMD(day)).getUTCDay() + 6) % 7)) + 'T00:00:00Z', s.daily);
        } else {
          add(`${group === 'month' ? day.slice(0, 7) + '-01' : day}T00:00:00Z`, s.daily);
        }
      }
    }
    return [...buckets].sort(([a], [b]) => a.localeCompare(b)).map(([ts, count]) => ({ ts, count }));
  }, [hits, group]);

  const totalNum = data.total?.total ?? data.total?.total_utc ?? 0;
  let trend = null;
  if (Number.isFinite(totalNum) && prevTotal) trend = ((totalNum - prevTotal) / prevTotal) * 100;
  else if (prevTotal === 0 && totalNum > 0) trend = 100;
  const pageviewSum = trafficSeries.reduce((s, p) => s + p.count, 0);
  const top = hits.length ? hits.reduce((a, b) => (b.count > a.count ? b : a)) : null;
  const badRange = !!(customStart && customEnd) && !customOk(customStart, customEnd, ymdOf(new Date()));
  const rangeLabel = preset === 'custom' ? fmtRange(dateRange.from, dateRange.to) : PRESET_LABEL[preset];

  const failedKeys = Object.keys(errors);
  const ready = (k) => data[k] !== undefined;
  const failed = (k) => errors[k] !== undefined;
  const slot = (k, title, card, sk = html`<${SkeletonCard} />`) =>
    failed(k) ? html`<${ErrCard} title=${title} msg=${errors[k]} retry=${() => loadKey(k)} />` : ready(k) ? card() : sk;
  const kpi = (k, props) => ready(k) || failed(k) ? html`<${KPICard} ...${props} />` : html`<${SkeletonKPI} />`;
  const hitsDown = failed('hits');

  const busy = progress.fired > progress.done;

  return html`<div class="container">
    <a class="skip" href="#numbers">Skip to the numbers</a>
    <header class="topbar">
      <div class="topbar-brand">
        <img class="topbar-logo" src="assets/duck.svg" alt="" aria-hidden="true" />
        <div class="topbar-titles">
          <h1 class="topbar-title">Analytics</h1>
          <p class="topbar-site truncate">htunteza.com</p>
        </div>
      </div>

      <div class="topbar-actions">
        <div class="seg" role="group" aria-label="Date range">
          ${PRESETS.map(([val, label]) => html`<button key=${val} class=${preset === val ? 'active' : ''}
            onClick=${() => pickRange(val)} aria-pressed=${preset === val}>${label}</button>`)}
        </div>

        ${preset === 'custom' && html`<div class="custom-range">
          <${DateField} id="from" value=${customStart} onChange=${setCustomStart} label="Start date"
            error=${badRange ? 'Choose a start before the end and not after today. The page shows the last 7 days.' : ''} />
          <${DateField} id="to" value=${customEnd} onChange=${setCustomEnd} label="End date" />
        </div>`}

        ${busy
          ? html`<span class="freshness loading">Loading ${progress.done + 1} of ${progress.fired}…</span>`
          : lastUpdatedAt ? html`<time class="freshness" datetime=${new Date(lastUpdatedAt).toISOString()} title=${new Date(lastUpdatedAt).toLocaleString()}>Updated ${relativeTime(lastUpdatedAt)}</time>` : null}
        <span class="sr" role="status">${busy || !lastUpdatedAt ? '' : `Numbers loaded for ${rangeLabel}`}</span>

        <button class="btn-icon fab" onClick=${() => setFind('tap')} aria-haspopup="dialog" aria-label="Find: jump to a section or page" title="Find (/)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><circle cx="10" cy="10" r="6.5" /><path d="M15 15l6 6" /></svg>
        </button>

        <div class="menu-wrap">
          <button class="btn-icon more" ref=${moreRef} popovertarget="more-menu">More</button>
          <div class="menu" id="more-menu" popover="auto" ref=${menuRef} onBeforeToggle=${placeMenu}>
            <button onClick=${fromMenu(() => setRefreshTick(t => t + 1))}>Refresh data</button>
            <button onClick=${fromMenu(() => setRecap(true))}>Share recap…</button>
          </div>
        </div>
      </div>
      ${site && site.tz && site.gcTz && site.tz !== site.gcTz && html`<p class="tz-note">
        GoatCounter counts days in ${site.gcTz}; your place is ${site.tz}.${' '}
        <a href=${GC_PREF}>Change Timezone in GoatCounter preferences.</a>
      </p>`}
    </header>

    <main id="numbers" tabIndex="-1">
    ${failedKeys.length > 0 && html`<div class="error-banner" role="alert">
      Some cards did not load: <strong>${failedKeys.map(k => KEY_LABELS[k]).join(', ')}</strong>.
      The data source may be slow. Try again in a moment.${' '}
      <button class="retry-btn" onClick=${() => failedKeys.forEach(k => loadKey(k))}>Retry all</button>
    </div>`}

    <section class="grid grid-kpis">
      ${kpi('total', { label: 'Total visitors', value: failed('total') ? '—' : fmtNum(totalNum), trend: failed('total') ? null : trend,
        sub: failed('total') ? errors.total : preset === 'all' ? 'all time' : `vs ${PREV_LABEL[preset]}` })}
      ${kpi('hits', { label: 'Pageviews', value: hitsDown ? '—' : fmtNum(pageviewSum), sub: rangeLabel })}
      ${kpi('hits', { label: 'Top page', value: hitsDown || !top ? '—' : top.path, sub: hitsDown ? '' : plural(top ? top.count : 0, 'pageview'), isString: true })}
      ${kpi('hits', { label: 'Tracked paths', value: hitsDown ? '—' : fmtNum(hits.length), sub: 'distinct URLs in range' })}
    </section>

    <section id="traffic">
      ${slot('hits', 'Visitors over time', () => html`<${TrafficChart} series=${trafficSeries} group=${group} live=${dateRange.to === ymdOf(new Date())} />`, html`<${SkeletonCard} h=${280} />`)}
    </section>

    <section id="pages" class="grid grid-7-3">
      ${slot('hits', 'Top pages', () => html`<${TopPagesCard} paths=${hits} total=${totalNum} dateRange=${dateRange} focus=${focusPage} />`)}
      ${slot('languages', 'Languages', () => html`<${TopListCard} title="Languages" stats=${data.languages.stats} />`)}
    </section>

    <section id="devices" ref=${donutRowRef} class="grid grid-3">
      ${slot('browsers', 'Browsers', () => html`<${DonutCard} title="Browsers" stats=${data.browsers.stats} dateRange=${dateRange} page="browsers" />`)}
      ${slot('systems', 'Operating systems', () => html`<${DonutCard} title="Operating systems" stats=${data.systems.stats} dateRange=${dateRange} page="systems" />`)}
      ${slot('sizes', 'Devices', () => html`<${DonutCard} title="Devices" stats=${data.sizes.stats} deviceMode dateRange=${dateRange} page="sizes" />`)}
    </section>

    <section id="countries" ref=${geoRowRef}>
      ${slot('locations', 'Countries', () => html`<${TopListCard} title="Countries" stats=${data.locations.stats} dateRange=${dateRange} page="locations"
        prefix=${(x) => html`<span style="margin-right:8px;font-size:1rem">${flagFor(x.name, x.id)}</span>`}
        map=${{ data: data.locations.stats, total: totalNum }} />`)}
    </section>

    <section id="campaigns" ref=${campaignsRef}>
      ${ready('campaigns') && data.campaigns.stats?.length > 0 && html`<div class="grid">
        <${TopListCard} title="Campaigns" subtitle="Campaign parameters seen in traffic" stats=${data.campaigns.stats} dateRange=${dateRange} page="campaigns" />
      </div>`}
    </section>

    <${LazyRow} id="busy" cls="grid-7-3" part="Busy" titles=${['Busy days', 'Busiest hour']} tick=${refreshTick} ready=${!!site} />
    <${LazyRow} id="year" cls="grid-3-7" part="Year" titles=${['Best day', 'Your year']} tick=${refreshTick} ready=${!!site} />

    </main>

    <footer class="footer">
      Visitor stats for htunteza.com · GoatCounter's default dashboard: <a href="https://stats.htunteza.com">stats.htunteza.com</a>
      <br />
      Built with <span class="heart">♥</span> by${' '}
      <a href="https://abhishekhsingh.github.io">Abhishekh Singh</a>
      ${' · '}
      <a href="https://github.com/finerbrighterlighter/goatcounter-dashboard">GitHub</a>
      ${' · '}
      Powered by <a href="https://goatcounter.com">GoatCounter</a> API
    </footer>

    ${find && html`<${Lazy} name="find" part="Find" typed=${find === 'key'} preset=${preset} rangeLabel=${rangeLabel}
      hits=${hits} langs=${data.languages?.stats?.length} camps=${data.campaigns?.stats?.length}
      onRange=${pickRange} onPage=${(id) => setFocusPage({ id })} onRecap=${() => setRecap(true)} onClose=${() => setFind(false)} />`}
    ${recap && html`<${Lazy} name="recap" part="Recap" onClose=${() => setRecap(false)} />`}
  </div>`;
}

render(html`<${Dashboard} />`, document.getElementById('root'));

// Shared with the modules that load on demand.
export { PRESETS, html, fmtNum, plural, fmtDay, fmtMonth, fmtWeekday, fmtRange, pad2, addDays, parseYMD, getJSON, rangeQuery, getDateRange, getPreviousRange,
  monotonePath, useWidth, ErrCard, SkeletonCard };
