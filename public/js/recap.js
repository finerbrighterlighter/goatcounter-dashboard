// Recap image: a 1080 × 1080 yellow card of the last 30 days, drawn on a canvas in the
// browser. js/app.js loads this file only when the recap dialog opens.
import { useState, useEffect, useRef } from 'preact/hooks';
import { html, fmtNum, fmtDay, fmtWeekday, fmtRange, getJSON, rangeQuery, getDateRange, getPreviousRange } from './app.js';

const NAVY = '#00205B', YEL = '#FFDC00', GREY = '#33405E';
const SANS = '"Atkinson Hyperlegible Next"', MONO = '"Atkinson Hyperlegible Mono"';
const MIN = 5; // counts under 5 stay off the card
const top = (rows, ok = () => true) => (rows || []).filter((x) => (x.name || x.path) && ok(x)).reduce((a, b) => (b.count > a.count ? b : a), { count: 0 });
// The owner's own hosts (tailnet, the site itself, local dev, no referrer) never go on the card.
const host = (name) => (name || '').split('/')[0].replace(/:\d+$/, '').toLowerCase();
const foreign = (r) => {
  const h = host(r.name);
  return !!h && h !== 'localhost' && !h.endsWith('.ts.net') && h !== 'htunteza.com' && !h.endsWith('.htunteza.com');
};
// "Leaving CEB | Htun Teza" -> "Leaving CEB"; no title -> the path.
const pageName = (p) => (p.title || '').replace(/\s*[—|]\s*Htun Teza\s*$/, '').trim() || p.path;

// Same URLs as the dashboard's 30d preset, so the Worker's edge cache answers most of them.
async function getData() {
  const r = getDateRange('30d'), q = rangeQuery(r), opt = (p) => p.catch(() => null);
  const [tot, prev, hits, refs, locs] = await Promise.all([
    getJSON(`/api/v0/stats/total?${q}`),
    opt(getJSON(`/api/v0/stats/total?${rangeQuery(getPreviousRange(r.start, r.end))}`)),
    opt(getJSON(`/api/v0/stats/hits?limit=20&${q}`)),
    opt(getJSON(`/api/v0/stats/toprefs?limit=10&${q}`)),
    opt(getJSON(`/api/v0/stats/locations?${q}`)),
  ]);
  const days = (tot.stats || []).map((s) => ({ day: s.day.slice(0, 10), n: s.daily || 0 }));
  const best = days.reduce((a, b) => (b.n > a.n ? b : a), { n: 0 });
  const page = top(hits && hits.hits), ref = top(refs && refs.stats, foreign), loc = top(locs && locs.stats);
  return {
    range: fmtRange(r.from, r.to).toUpperCase(), to: r.to, days, best,
    total: tot.total ?? tot.total_utc ?? 0, prev: prev && (prev.total ?? prev.total_utc),
    facts: [['Top page', page.path && pageName(page), page.count], ['Top referrer', (ref.name || '').replace(/^www\./, ''), ref.count],
      ['Top country', loc.name, loc.count], ['Best day', best.day && `${fmtWeekday(best.day)} ${fmtDay(best.day)}`, best.n]].filter((f) => f[2] >= MIN),
  };
}

function draw(cv, d, duck) {
  const c = cv.getContext('2d');
  const t = (x, y, size, txt, { f = SANS, w = 400, col = NAVY, a = 'left', ls = 0, max } = {}) => {
    c.font = `${w} ${size}px ${f}`; c.fillStyle = col; c.textAlign = a; c.letterSpacing = ls + 'px';
    let s = String(txt);
    if (max) while (s.length > 1 && c.measureText(s).width > max) s = s.slice(0, -2) + '…';
    c.fillText(s, x, y);
  };
  c.fillStyle = YEL; c.fillRect(0, 0, 1080, 1080);
  c.drawImage(duck, 72, 64, 88, 88);
  t(180, 112, 36, 'htunteza.com', { f: MONO, w: 700 });
  t(180, 150, 26, 'Analytics', { col: GREY });
  t(80, 260, 30, d.range, { f: MONO, ls: 3, col: GREY });
  t(72, 460, 230, fmtNum(d.total), { f: MONO, w: 700 });
  t(80, 530, 44, d.total === 1 ? 'visitor' : 'visitors', { w: 700 });
  if (d.prev >= MIN) {
    const pct = Math.round((d.total / d.prev - 1) * 100);
    t(1000, 530, 40, `${pct > 0 ? '▲' : pct < 0 ? '▼' : '→'} ${Math.abs(pct)}%`, { f: MONO, w: 700, a: 'right' });
    t(1000, 572, 24, `vs ${fmtNum(d.prev)} the 30 days before`, { a: 'right', col: GREY });
  }
  // 30 daily bars; the best day is white.
  const mx = Math.max(1, d.best.n), bw = 920 / d.days.length;
  d.days.forEach((x, i) => {
    const h = Math.max(x.n ? 4 : 2, x.n / mx * 170);
    c.fillStyle = x === d.best ? '#FFFFFF' : NAVY;
    c.fillRect(80 + i * bw + 2, 780 - h, bw - 4, h);
  });
  c.fillStyle = NAVY; c.fillRect(80, 781, 920, 3);
  d.facts.forEach(([label, value, n], i) => {
    const x = 80 + (i % 2) * 470, y = 860 + Math.floor(i / 2) * 110;
    t(x, y, 22, label.toUpperCase(), { f: MONO, ls: 3, col: GREY });
    t(x, y + 40, 34, value, { w: 700, max: 440 });
    t(x, y + 72, 22, `${fmtNum(n)} visitors`, { f: MONO, col: GREY });
  });
}

async function make(cv) {
  const duck = new Image();
  duck.src = 'assets/duck.svg';
  // The canvas draws text only in fonts that are already loaded.
  const [d] = await Promise.all([getData(), duck.decode(),
    ...['700 230px ' + MONO, '400 30px ' + MONO, '800 34px ' + SANS, '400 26px ' + SANS].map((f) => document.fonts.load(f))]);
  draw(cv, d, duck);
  const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
  return new File([blob], `htunteza-recap-${d.to}.png`, { type: 'image/png' });
}

export function Recap({ onClose }) {
  const ref = useRef(null), cv = useRef(null);
  const [st, setSt] = useState({});
  const load = () => { setSt({}); make(cv.current).then((file) => setSt({ file }), (e) => setSt({ error: e.message || 'unknown reason' })); };
  useEffect(() => { ref.current.showModal(); load(); }, []);
  const { file, error, note } = st;
  const share = () => navigator.share({ files: [file], title: 'htunteza.com, last 30 days' })
    .catch((e) => { if (e.name !== 'AbortError') setSt({ file, note: 'Sharing did not work. Use Download PNG.' }); });
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return html`<dialog class="recap" ref=${ref} aria-labelledby="recap-h" onClose=${onClose}
    onClick=${(e) => { if (e.target === ref.current) ref.current.close(); }}>
    <div class="dlg-head"><h2 id="recap-h">Share a recap</h2>
      <button onClick=${() => ref.current.close()} aria-label="Close">✕</button></div>
    <div class="recap-body">
      <canvas ref=${cv} width="1080" height="1080" role="img" aria-label="Recap image of the last 30 days" hidden=${!!error} />
      ${!file && html`<p class="recap-wait" role=${error ? 'alert' : 'status'}>${error ? `The image was not made: ${error}.` : 'Drawing the image…'}</p>`}
      <div class="recap-acts">
        ${file && navigator.canShare?.({ files: [file] }) && html`<button class="fill" onClick=${share}>Share…</button>`}
        ${error ? html`<button onClick=${load}>Try again</button>`
          : html`<button onClick=${download} disabled=${!file}>${file ? 'Download PNG' : 'Drawing…'}</button>`}
      </div>
      ${note && html`<p class="recap-note" role="alert">${note}</p>`}
      <p class="recap-note">Counts under 5 are left out, so small numbers stay private. The image is made in your browser.</p>
    </div>
  </dialog>`;
}
