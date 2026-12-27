// Year view (calendar per month) and Busy days (ridgeline), loaded by js/app.js when the row comes into view.
import { useState, useEffect, useMemo } from 'preact/hooks';
import { html, fmtNum, plural, fmtDay, fmtMonth, fmtWeekday, pad2, getJSON, rangeQuery, getDateRange, monotonePath, useWidth, ErrCard, SkeletonCard } from './app.js';

// One /stats/total call covers the last 365 days in the site zone, with daily
// and hourly counts per day. Every row in this file reads the same answer, and a
// Retry in one row loads it again for all rows.
let cur = null; // { tick, p }: the answer for this refresh tick
const subs = new Set();
function fetchDays(tick, force) {
  if (!force && cur && cur.tick === tick) return cur.p;
  const p = getJSON(`/api/v0/stats/total?${rangeQuery(getDateRange('365d'))}`)
    .then((r) => ({ days: (r.stats || []).map((d) => ({ day: d.day.slice(0, 10), n: d.daily || 0, h: d.hourly || [] })) }),
      (e) => ({ error: e.message }));
  cur = { tick, p };
  subs.forEach((set) => set(null));
  p.then((s) => { if (cur.p === p) subs.forEach((set) => set(s)); });
  return p;
}
function useDays(tick) {
  const [s, set] = useState(null);
  useEffect(() => {
    subs.add(set);
    set(null);
    const p = fetchDays(tick);
    p.then((v) => { if (cur.p === p) set(v); });
    return () => subs.delete(set);
  }, [tick]);
  return [s, () => fetchDays(tick, true)];
}

const sum = (a) => a.reduce((s, d) => s + d.n, 0);

// Both tiles of a row: loading, error or the two cards from draw().
function Row({ tick, titles, draw }) {
  const [s, retry] = useDays(tick);
  const out = useMemo(() => s && s.days && draw(s.days), [s]);
  if (!s) return html`<${SkeletonCard} /><${SkeletonCard} />`;
  if (s.error) return titles.map((t) => html`<${ErrCard} title=${t} msg=${s.error} retry=${retry} />`);
  return out;
}

export const Year = ({ tick }) => html`<${Row} tick=${tick} titles=${['Best day', 'Your year']} draw=${drawYear} />`;

function drawYear(days) {
  const first = days.findIndex((d) => d.n > 0);
  if (first < 0) return html`<div class="card"><p class="kpi-label">Best day</p><div class="kpi-value">—</div></div>
    <div class="card"><h2 class="card-title">Your year</h2><div class="empty-state">No visitors in the last 12 months.</div></div>`;
  const live = days.slice(first), launch = live[0].day, today = days[days.length - 1].day;
  const best = live.reduce((a, b) => (b.n > a.n ? b : a));
  // Today is not over, so a quiet today does not end the streak.
  let cur = 0;
  for (let i = days.length - (days[days.length - 1].n ? 1 : 2); i >= 0 && days[i].n > 0; i--) cur++;
  let longest = 0, run = 0;
  for (const d of live) { run = d.n ? run + 1 : 0; if (run > longest) longest = run; }
  // Five levels: 0, then the quartiles of the days with visitors.
  const nz = live.map((d) => d.n).filter(Boolean).sort((a, b) => a - b);
  const q = [0.25, 0.5, 0.75].map((k) => nz[Math.min(nz.length - 1, Math.floor(k * nz.length))]);
  const lv = (v) => (v ? 1 + q.filter((t) => v > t).length : 0);

  const byDay = new Map(live.map((d) => [d.day, d.n]));
  const months = [...new Set(live.map((d) => d.day.slice(0, 7)))].map((ym, i) => {
    // Weeks start on Monday (column 0), as in the GoatCounter preferences.
    const [y, m] = ym.split('-').map(Number), lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
    const cells = [];
    for (let dd = 1, n = new Date(Date.UTC(y, m, 0)).getUTCDate(); dd <= n; dd++) {
      const key = `${ym}-${String(dd).padStart(2, '0')}`, k = lead + dd - 1, v = byDay.get(key);
      cells.push(html`<rect class=${v === undefined ? 'pre' : key === best.day ? 'best' : 'l' + lv(v)}
        x=${(k % 7) * 16 + 1} y=${Math.floor(k / 7) * 16 + 1} width="14" height="14"><title>${fmtDay(key)}: ${v ?? '–'}</title></rect>`);
    }
    const name = fmtMonth(ym + '-01', m === 1 || (i === 0 && y !== +today.slice(0, 4)));
    const n = sum(live.filter((d) => d.day.startsWith(ym)));
    return html`<div class="month"><h3>${name}<span>${fmtNum(n)}</span></h3>
      <svg viewBox="0 0 113 97" role="img" aria-label=${`${name}: ${n} visitors`}>${cells}</svg></div>`;
  });
  const pre = first > 0 && days[0].day.slice(0, 7) < launch.slice(0, 7);
  const lastPre = days.findLast((d) => d.day < launch.slice(0, 7)) || days[0];

  return html`<div class="card">
    <p class="kpi-label">Best day</p>
    <div class="kpi-value">${fmtNum(best.n)}</div>
    <div class="kpi-sub">visitors on ${fmtWeekday(best.day)} ${fmtDay(best.day, true)}</div>
    <div class="facts">
      <div><b>${cur}</b><span>day streak now</span></div>
      <div><b>${longest}</b><span>longest streak</span></div>
      <div><b>${nz.length}</b><span>active days of ${live.length} live</span></div>
      <div><b>${fmtNum(sum(live))}</b><span>${first > 0 ? `visitors since launch, ${fmtDay(launch)}` : 'visitors in 12 months'}</span></div>
    </div>
  </div>
  <div class="card">
    <div class="card-header"><div><h2 class="card-title">Your year</h2>
      <p class="card-subtitle">Visitors per day. Stronger colour = busier. Yellow = best day.</p></div></div>
    <div class="months">
      ${pre && html`<p class="prelaunch">${fmtMonth(days[0].day, 1)} – ${fmtMonth(lastPre.day, 1)}: site not live yet. Counting starts ${fmtDay(launch)}.</p>`}
      ${months}
    </div>
  </div>`;
}

// Busy days: the last 30 days, one ridge per day with 5 or more visitors.
// The quiet days add up into one dashed line at the back.
export const Busy = ({ tick }) => html`<${Row} tick=${tick} titles=${['Busy days', 'Busiest hour']} draw=${drawBusy} />`;

const hourSums = (days) => Array.from({ length: 24 }, (_, k) => days.reduce((s, d) => s + (d.h[k] || 0), 0));

function drawBusy(all) {
  const days = all.slice(-30), busy = days.filter((d) => d.n >= 5), quiet = days.filter((d) => d.n < 5);
  const hours = hourSums(days), bh = hours.indexOf(Math.max(...hours)), top = Math.max(0, ...busy.map((d) => d.n));
  const rows = [...(quiet.length ? [{ h: hourSums(quiet), n: sum(quiet), label: `${quiet.length} quiet`, cls: 'quiet' }] : []),
    ...busy.map((d) => ({ h: d.h, n: d.n, label: `${fmtWeekday(d.day)} ${fmtDay(d.day)}`, cls: d.n === top ? 'top' : '' }))];
  const peak = busy.filter((d) => d.n === top);
  return html`<div class="card">
    <div class="card-header"><div><h2 class="card-title">Busy days</h2>
      ${peak.length > 0 && html`<p class="finding">Busiest: ${peak.length > 2 ? `${peak.length} days` : peak.map((d) => `${fmtWeekday(d.day)} ${fmtDay(d.day)}`).join(' and ')}, with ${plural(top, 'visitor')}${peak.length > 1 ? ' each' : ''}.</p>`}
      <p class="card-subtitle">Last 30 days. Hours left to right, height is visitors in that hour.</p></div></div>
    ${busy.length ? html`<${Ridge} rows=${rows} />` : html`<div class="empty-state">No day in the last 30 days had 5 or more visitors.</div>`}
  </div>
  <div class="card">
    <p class="kpi-label">Busiest hour</p>
    <div class="kpi-value">${hours[bh] ? pad2(bh) + ':00' : '—'}</div>
    <div class="kpi-sub">site time zone, last 30 days</div>
    <p class="kpi-label" style="margin-top:1.2rem">Busy days</p>
    <div class="kpi-value">${busy.length}</div>
    <div class="kpi-sub">of 30 days had 5 or more visitors${quiet.length ? `; ${quiet.length} quiet days fold into the dashed line` : ''}</div>
  </div>`;
}

function Ridge({ rows }) {
  const [ref, W] = useWidth();
  const L = 112, R = 6, step = 30, peak = 90, hmax = Math.max(1, ...rows.flatMap((r) => r.h));
  const top = Math.max(8, ...rows.map((r, i) => Math.max(0, ...r.h) / hmax * peak - i * step)) + 6;
  const H = top + step * (rows.length - 1) + 24, x = (k) => L + k / 23 * (W - L - R);
  return html`<div ref=${ref}>${W > 0 && html`<svg class="chart ridge" width=${W} height=${H} role="img"
    aria-label=${rows.map((r) => `${r.label}: ${r.n}`).join(', ')}>
    ${rows.map((r, i) => {
      const base = top + i * step, d = monotonePath(r.h.map((v, k) => [x(k), base - v / hmax * peak]));
      return html`<path class=${'ln ' + r.cls} d=${`${d}L${x(23)},${base}L${L},${base}Z`}><title>${r.label}: ${r.n}</title></path>
        <text x="0" y=${base}>${r.label}</text><text x=${L - 8} y=${base} text-anchor="end">${r.n}</text>`;
    })}
    ${(W - L > 360 ? [0, 6, 12, 18, 23] : [0, 6, 12, 18]).map((h) => html`<text x=${x(h)} y=${H - 4} text-anchor=${h ? (h === 23 ? 'end' : 'middle') : 'start'}>${pad2(h)}:00</text>`)}
  </svg>`}</div>`;
}
