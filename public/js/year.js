// Year view (calendar per month), loaded by js/app.js when the row comes into view.
import { useState, useEffect, useMemo } from 'preact/hooks';
import { html, fmtNum, fmtDay, parseYMD, getJSON, rangeQuery, getDateRange, ErrCard, SkeletonCard } from './app.js';

// One /stats/total call covers the last 365 days in the site zone, with daily
// and hourly counts per day. Every row in this file reads the same answer.
let cache = {};
function useDays(tick) {
  const [s, set] = useState(null);
  const load = () => {
    set(null);
    if (!cache[tick]) cache = { [tick]: getJSON(`/api/v0/stats/total?${rangeQuery(getDateRange('365d'))}`) };
    cache[tick].then((r) => set({ days: (r.stats || []).map((d) => ({ day: d.day.slice(0, 10), n: d.daily || 0, h: d.hourly || [] })) }),
      (e) => { delete cache[tick]; set({ error: e.message }); });
  };
  useEffect(load, [tick]);
  return [s, load];
}

const fmt = (ymd, o) => new Date(parseYMD(ymd)).toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
const wd = (ymd) => fmt(ymd, { weekday: 'short' });
const mon = (ymd, year) => fmt(ymd, { month: 'short', ...(year ? { year: 'numeric' } : {}) });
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
    <div class="card"><h3 class="card-title">Your year</h3><div class="empty-state">No visitors in the last 12 months.</div></div>`;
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
    const [y, m] = ym.split('-').map(Number), lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const cells = [];
    for (let dd = 1, n = new Date(Date.UTC(y, m, 0)).getUTCDate(); dd <= n; dd++) {
      const key = `${ym}-${String(dd).padStart(2, '0')}`, k = lead + dd - 1, v = byDay.get(key);
      cells.push(html`<rect class=${v === undefined ? 'pre' : key === best.day ? 'best' : 'l' + lv(v)}
        x=${(k % 7) * 16 + 1} y=${Math.floor(k / 7) * 16 + 1} width="14" height="14"><title>${fmtDay(key)}: ${v ?? '–'}</title></rect>`);
    }
    const name = mon(ym + '-01', m === 1 || (i === 0 && y !== +today.slice(0, 4)));
    const n = sum(live.filter((d) => d.day.startsWith(ym)));
    return html`<div class="month"><h4>${name}<span>${fmtNum(n)}</span></h4>
      <svg viewBox="0 0 113 97" role="img" aria-label=${`${name}: ${n} visitors`}>${cells}</svg></div>`;
  });
  const pre = first > 0 && days[0].day.slice(0, 7) < launch.slice(0, 7);
  const lastPre = days.findLast((d) => d.day < launch.slice(0, 7)) || days[0];

  return html`<div class="card">
    <p class="kpi-label">Best day</p>
    <div class="kpi-value">${fmtNum(best.n)}</div>
    <div class="kpi-sub">visitors on ${wd(best.day)} ${fmtDay(best.day, true)}</div>
    <div class="facts">
      <div><b>${cur}</b><span>day streak now</span></div>
      <div><b>${longest}</b><span>longest streak</span></div>
      <div><b>${nz.length}</b><span>active days of ${live.length} live</span></div>
      <div><b>${fmtNum(sum(live))}</b><span>${first > 0 ? `visitors since launch, ${fmtDay(launch)}` : 'visitors in 12 months'}</span></div>
    </div>
  </div>
  <div class="card">
    <div class="card-header"><div><h3 class="card-title">Your year</h3>
      <p class="card-subtitle">Visitors per day. Stronger colour = busier. Yellow = best day.</p></div></div>
    <div class="months">
      ${pre && html`<p class="prelaunch">${mon(days[0].day, 1)} – ${mon(lastPre.day, 1)}: site not live yet. Counting starts ${fmtDay(launch)}.</p>`}
      ${months}
    </div>
  </div>`;
}
