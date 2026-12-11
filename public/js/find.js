// Find: a jump sheet (modal dialog). js/app.js loads it when the Find button or "/" opens it.
import { useState, useEffect, useRef } from 'preact/hooks';
import { html, fmtNum, PRESETS } from './app.js';

// [name, note, target, tile colour]; the colours follow the dashboard rows.
const tiles = (p) => [
  ['Visitors', 'chart', '#traffic', 'n'],
  ['Top pages', `${p.hits.length} paths`, '#pages', 'y'],
  ['Languages', p.langs ?? '…', '#pages>:nth-child(2)', 'l'],
  ['Devices', 'donuts', '#devices', 'n'],
  ['Countries', 'map', '#countries', 'y'],
  ['Campaigns', p.camps || 'none yet', '#campaigns', 'l'],
  ['Year', 'calendar', '#year', 'n'],
  ['Busy days', 'ridgeline', '#busy', 'y'],
];

export function Find(p) {
  const ref = useRef(null), input = useRef(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    ref.current.showModal(); // modal: the page behind is inert, Esc closes
    if (p.typed) input.current.focus();
  }, []);
  // Close first, then act, so the page scrolls with the sheet gone.
  const go = (fn) => () => { ref.current.close(); requestAnimationFrame(fn); };
  // Rows that load on view change the page height, so keep the target in place for 1.5 s.
  const jump = (sel) => go(() => {
    const el = document.querySelector(sel), to = () => el.scrollIntoView({ block: 'start' });
    const ro = new ResizeObserver(to);
    ro.observe(document.body);
    setTimeout(() => ro.disconnect(), 1500);
  });
  const has = (t) => !q || t.toLowerCase().includes(q.toLowerCase());
  const secs = tiles(p).filter(([n]) => has(n));
  const pages = p.hits.filter((x) => has(x.path + ' ' + (x.title || ''))).sort((a, b) => b.count - a.count).slice(0, 8);

  return html`<dialog class="find" ref=${ref} aria-labelledby="find-h" onClose=${p.onClose}
    onClick=${(e) => { if (e.target === ref.current) ref.current.close(); }}>
    <div class="dlg-head"><h2 id="find-h">Jump to</h2>
      <button onClick=${() => ref.current.close()} aria-label="Close">✕</button></div>
    <input ref=${input} type="search" value=${q} onInput=${(e) => setQ(e.target.value)}
      placeholder="Search pages and sections" aria-label="Search pages and sections" />
    <div class="find-range" role="group" aria-label="Date range">
      ${PRESETS.filter(([v]) => v !== 'custom').map(([v, label]) => html`<button aria-pressed=${p.preset === v}
        onClick=${go(() => p.onRange(v))}>${label}</button>`)}
    </div>
    ${secs.length > 0 && html`<div class="find-tiles">
      ${secs.map(([n, note, sel, c]) => html`<button class=${c} onClick=${jump(sel)}>${n}<small>${note}</small></button>`)}
    </div>`}
    ${pages.length > 0 && html`<p class="find-sub">Top pages, ${p.rangeLabel}</p>
    <ul>${pages.map((x) => html`<li><button onClick=${go(() => p.onPage(x.path_id ?? x.id))}
      aria-label=${`Referrers of ${x.path}`}><span>${x.path}</span><b>${fmtNum(x.count)}</b></button></li>`)}</ul>`}
    ${!secs.length && !pages.length && html`<p class="find-sub">No section or page matches “${q}”.</p>`}
    <button class="find-recap" onClick=${go(p.onRecap)}>Share recap image of the last 30 days</button>
  </dialog>`;
}
