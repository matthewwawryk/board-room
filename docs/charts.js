// Draws a slide from its numbers rather than a photograph of the card.
//
// The board pack sends each slide it can as a "view": a few standard blocks
// (kpis, chart, grid, bridge, table, notes) holding raw numbers. Everything
// about how they look lives here and in viewer.css, so the board room has one
// look whatever the card looked like in the app. See board-room-views.js in
// finance-fy27forecast for the other side.
//
// No innerHTML and no style attributes in markup: the page's CSP allows
// neither. Elements are built with the DOM and sized through element.style.
'use strict';

const SVGNS = 'http://www.w3.org/2000/svg';
const COL = {
  ink: '#1C1C1F', ink2: '#4A5B72', ink3: '#5A6B82', hair: '#E3E9F1', grid: '#EEF1F6',
  actual: '#E04BE6', bar: '#B57BEE', plan: '#6E5BD6', caseLine: '#CDBDF0',
  caseFill: ['#FAF6FE', '#F2EAFC', '#E9DDF9'], range: '#E04BE6', upper: '#6E5BD6', lower: '#C2334D',
  good: '#1F8A5B', bad: '#C2334D', zero: '#C9CFDA',
};

function E(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function S(tag, attrs, text) {
  const e = document.createElementNS(SVGNS, tag);
  for (const k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
}

// ── numbers ──────────────────────────────────────────────────────────────────
const sign = (v) => (v < 0 ? '−' : '');
function fmt(v, f) {
  if (v == null || isNaN(v)) return '—';
  const a = Math.abs(v);
  switch (f) {
    case 'k$': return sign(v) + '$' + Math.round(a / 1000).toLocaleString('en-AU') + 'k';
    case 'm$': return sign(v) + '$' + (a / 1e6).toFixed(2) + 'm';
    case 'k': { const r = Math.round(v); return r === 0 ? '0' : (r < 0 ? '−' : '+') + Math.abs(r).toLocaleString('en-AU'); }
    case 'pct': return (v * 100).toFixed(1) + '%';
    case 'ratio': return v.toFixed(2);
    default: return String(Math.round(v * 100) / 100);
  }
}
// Shorter, for axes.
function axisFmt(v, f) {
  if (f === 'k$' || f === 'm$') {
    const a = Math.abs(v);
    if (a === 0) return '0';
    return sign(v) + '$' + (a >= 1e6 ? (a / 1e6).toFixed(a % 1e6 ? 1 : 0) + 'm' : Math.round(a / 1000) + 'k');
  }
  if (f === 'pct') return Math.round(v * 100) + '%';
  if (f === 'ratio') return v.toFixed(2);
  return String(v);
}
function niceStep(span, n) {
  const raw = span / n, p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

// ── blocks ───────────────────────────────────────────────────────────────────
function kpis(b) {
  const row = E('div', 'v-kpis');
  b.items.forEach((k) => {
    const d = E('div', 'v-kpi' + (k.tone ? ' ' + k.tone : ''));
    d.append(E('div', 'l', k.label), E('div', 'n', fmt(k.value, k.fmt)));
    if (k.sub) d.append(E('div', 's', k.sub));
    row.append(d);
  });
  return row;
}

function legendFor(b) {
  const seen = new Set(), out = [];
  const add = (role, name, kind) => { if (!seen.has(role)) { seen.add(role); out.push({ role, name, kind }); } };
  b.series.forEach((s) => add(s.role, s.role === 'case' ? 'Funding cases' : s.name, s.kind));
  if (b.ticks) add('tick', b.ticks.name, 'tick');
  if (b.threshold) add('threshold', b.threshold.label, 'threshold');
  if (b.forecastFrom != null && b.series.some((s) => s.kind === 'bar')) add('forecast', 'Forecast', 'bar');
  const lg = E('div', 'v-legend');
  out.forEach((o) => {
    const i = E('i', 'k ' + o.kind + ' r-' + o.role);
    const s = E('span'); s.append(i, document.createTextNode(o.name)); lg.append(s);
  });
  return lg;
}

// One chart: bars, lines, a shaded band, plan ticks and a covenant line, with a
// hover read-out of every series for the month under the pointer.
function chart(b, opts) {
  const wrap = E('div', 'v-chart');
  if (!(opts && opts.noLegend)) wrap.append(legendFor(b));
  const box = E('div', 'v-plot');
  const tip = E('div', 'v-tip'); tip.hidden = true;
  box.append(tip);
  wrap.append(box);
  wrap.__draw = () => {
    const W = box.clientWidth, H = box.clientHeight;
    if (W < 50 || H < 50) return;
    const n = b.x.length;
    const hasBar = b.series.some((s) => s.kind === 'bar');
    const ends = b.series.filter((s) => s.endLabel);
    const small = opts && opts.small;
    const L = small ? 50 : 66, R = ends.length ? 104 : 14, T = 10, B = 28;
    const iw = W - L - R, ih = H - T - B;

    const vals = [];
    b.series.forEach((s) => (s.kind === 'band' ? s.upper.concat(s.lower) : s.values).forEach((v) => { if (v != null) vals.push(v); }));
    if (b.ticks) b.ticks.values.forEach((v) => { if (v != null) vals.push(v); });
    if (b.threshold) vals.push(b.threshold.value);
    if (hasBar || b.fmt === 'k$' || b.fmt === 'm$') vals.push(0);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.1 || 1;
    if (lo !== 0) lo -= pad;
    if (hi !== 0) hi += pad;
    const step = niceStep(hi - lo, small ? 3 : 5);
    const y = (v) => T + ih * (hi - v) / (hi - lo);
    const band = iw / n;
    const x = hasBar ? (i) => L + band * (i + 0.5) : (i) => L + (n === 1 ? iw / 2 : iw * i / (n - 1));

    const svg = S('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, class: 'v-svg' });
    // gridlines
    for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) {
      const z = Math.abs(t) < step / 1e6;
      svg.append(S('line', { x1: L, x2: W - R, y1: y(t), y2: y(t), stroke: z ? COL.zero : COL.grid, 'stroke-width': z ? 1.5 : 1 }));
      svg.append(S('text', { x: L - 10, y: y(t) + 4, 'text-anchor': 'end', class: 'ax' }, axisFmt(z ? 0 : t, b.fmt)));
    }
    // months along the bottom, thinned to fit
    const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(iw / (small ? 46 : 58)))));
    const lastShown = Math.floor((n - 1) / every) * every;
    b.x.forEach((lab, i) => {
      // every few months, and the last one if it has room of its own
      if (i % every && !(i === n - 1 && i - lastShown >= every * 0.75)) return;
      svg.append(S('text', { x: x(i), y: H - 8, 'text-anchor': 'middle', class: 'ax' }, lab));
    });
    // forecast marker
    const ff = b.forecastFrom;
    if (ff != null && ff < n) {
      const fx = hasBar ? L + band * ff : x(ff);
      svg.append(S('rect', { x: fx, y: T, width: W - R - fx, height: ih, fill: '#F7F8FB' }));
      svg.append(S('text', { x: fx + 8, y: T + 14, class: 'ax fc' }, hasBar ? 'Forecast' : 'Projected'));
      svg.insertBefore(svg.lastChild, svg.firstChild); svg.insertBefore(svg.lastChild, svg.firstChild);
    }
    // threshold: a dashed line with the breach side tinted
    if (b.threshold) {
      const ty = y(b.threshold.value);
      svg.append(S('rect', { x: L, y: ty, width: iw, height: Math.max(0, T + ih - ty), fill: COL.bad, opacity: 0.06 }));
      svg.append(S('line', { x1: L, x2: W - R, y1: ty, y2: ty, stroke: COL.ink3, 'stroke-width': 1.4, 'stroke-dasharray': '6 4' }));
    }
    const path = (arr) => {
      let d = '', on = false;
      arr.forEach((v, i) => { if (v == null) { on = false; return; } d += (on ? 'L' : 'M') + x(i) + ',' + y(v); on = true; });
      return d;
    };
    const caseIx = b.series.filter((s) => s.role === 'case');
    // bands first, then funding cases as stacked fills, then lines, then bars
    caseIx.forEach((s, k) => {
      const prev = k ? caseIx[k - 1].values : s.values.map(() => 0);
      const d = 'M' + s.values.map((v, i) => x(i) + ',' + y(v)).join('L') + 'L' + prev.map((v, i) => x(i) + ',' + y(v)).reverse().join('L') + 'Z';
      svg.append(S('path', { d, fill: COL.caseFill[k % 3] }));
    });
    b.series.filter((s) => s.kind === 'band').forEach((s) => {
      const idx = s.upper.map((v, i) => i).filter((i) => s.upper[i] != null && s.lower[i] != null);
      if (idx.length < 2) return;
      const d = 'M' + idx.map((i) => x(i) + ',' + y(s.upper[i])).join('L') + 'L' + idx.slice().reverse().map((i) => x(i) + ',' + y(s.lower[i])).join('L') + 'Z';
      svg.append(S('path', { d, fill: COL.range, opacity: 0.1 }));
    });
    b.series.filter((s) => s.kind === 'bar').forEach((s) => {
      const bw = Math.min(30, band * 0.64);
      s.values.forEach((v, i) => {
        if (v == null) return;
        const y0 = y(0), y1 = y(v);
        svg.append(S('rect', { x: x(i) - bw / 2, y: Math.min(y0, y1), width: bw, height: Math.max(1, Math.abs(y1 - y0)), rx: 3,
          fill: COL.bar, opacity: ff != null && i >= ff ? 0.38 : 1 }));
      });
    });
    b.series.filter((s) => s.kind === 'line').forEach((s) => {
      const st = s.role === 'case' ? { stroke: COL.caseLine, 'stroke-width': 1.2 }
        : s.role === 'actual' ? { stroke: COL.actual, 'stroke-width': small ? 3 : 4 }
        : s.role === 'plan' ? { stroke: COL.plan, 'stroke-width': 2, 'stroke-dasharray': '2 5', 'stroke-linecap': 'round' }
        : s.role === 'upper' ? { stroke: COL.upper, 'stroke-width': 2.2, 'stroke-dasharray': '7 5' }
        : s.role === 'lower' ? { stroke: COL.lower, 'stroke-width': 2.2, 'stroke-dasharray': '7 5' }
        : { stroke: COL.ink2, 'stroke-width': 2 };
      svg.append(S('path', Object.assign({ d: path(s.values), fill: 'none', 'stroke-linejoin': 'round' }, st)));
      if (s.role === 'actual') {
        let li = -1; s.values.forEach((v, i) => { if (v != null) li = i; });
        if (li >= 0) svg.append(S('circle', { cx: x(li), cy: y(s.values[li]), r: small ? 4 : 6, fill: COL.actual, stroke: '#fff', 'stroke-width': 2 }));
      }
    });
    if (b.ticks) {
      const bw = Math.min(30, band * 0.64) + 10;
      b.ticks.values.forEach((v, i) => {
        if (v == null) return;
        svg.append(S('line', { x1: x(i) - bw / 2, x2: x(i) + bw / 2, y1: y(v), y2: y(v), stroke: COL.ink, 'stroke-width': 3, 'stroke-linecap': 'round' }));
      });
    }
    // labels at the right-hand end, pushed apart where they would touch
    const labs = ends.map((s) => {
      let li = -1; s.values.forEach((v, i) => { if (v != null) li = i; });
      const v = s.values[li];
      const text = s.endLabel === true ? fmt(v, b.fmt) + ' ' + s.name.toLowerCase() : s.endLabel;
      return { y: y(v) + 4, text, cls: 'end r-' + s.role };
    }).sort((p, q) => p.y - q.y);
    for (let i = 1; i < labs.length; i++) if (labs[i].y - labs[i - 1].y < 16) labs[i].y = labs[i - 1].y + 16;
    labs.forEach((l) => svg.append(S('text', { x: W - R + 10, y: l.y, class: l.cls }, l.text)));

    // hover read-out
    const guide = S('line', { y1: T, y2: T + ih, stroke: COL.ink3, 'stroke-width': 1, opacity: 0 });
    svg.append(guide);
    const hitW = hasBar ? band : iw / Math.max(1, n - 1);
    b.x.forEach((lab, i) => {
      const hit = S('rect', { x: x(i) - hitW / 2, y: T, width: hitW, height: ih, fill: 'transparent' });
      hit.addEventListener('mouseenter', () => {
        const rows = [];
        b.series.forEach((s) => {
          if (s.kind === 'band' || s.role === 'case' && small) return;
          const v = s.values && s.values[i];
          if (v != null) rows.push([s.name, fmt(v, b.fmt), s.role]);
        });
        if (b.ticks && b.ticks.values[i] != null) rows.push([b.ticks.name, fmt(b.ticks.values[i], b.fmt), 'tick']);
        if (!rows.length) { tip.hidden = true; return; }
        tip.replaceChildren(E('b', null, lab));
        rows.forEach(([nm, v, role]) => { const r = E('div', 'r r-' + role); r.append(E('span', null, nm), E('em', null, v)); tip.append(r); });
        tip.hidden = false;
        const right = x(i) > W / 2;
        tip.style.left = right ? '' : (x(i) + 14) + 'px';
        tip.style.right = right ? (W - x(i) + 14) + 'px' : '';
        tip.style.top = T + 'px';
        guide.setAttribute('x1', x(i)); guide.setAttribute('x2', x(i)); guide.setAttribute('opacity', 0.35);
      });
      svg.append(hit);
    });
    svg.addEventListener('mouseleave', () => { tip.hidden = true; guide.setAttribute('opacity', 0); });
    box.replaceChildren(svg, tip);
  };
  return wrap;
}

// A horizontal walk from plan to actual: anchors from zero, steps floating.
function bridge(b) {
  const wrap = E('div', 'v-bridge');
  if (b.title) wrap.append(E('div', 'v-sub', b.title));
  const rows = [Object.assign({ anchor: true }, b.start)].concat(b.steps, [Object.assign({ anchor: true }, b.end)]);
  let run = 0;
  const spans = rows.map((r) => {
    if (r.anchor) { run = r.value; return [0, r.value]; }
    const s = [run, run + r.value]; run += r.value; return s;
  });
  const all = spans.flat().concat([0]);
  const lo = Math.min(...all), hi = Math.max(...all);
  rows.forEach((r, i) => {
    const row = E('div', 'v-brow' + (r.anchor ? ' anchor' : ''));
    const val = E('div', 'v-bval ' + (r.anchor ? '' : r.value < 0 ? 'bad' : 'good'), (r.anchor || r.value < 0 ? '' : '+') + fmt(r.value, b.fmt));
    const track = E('div', 'v-btrack');
    const bar = E('i', r.anchor ? 'a' : r.value < 0 ? 'bad' : 'good');
    const [p, q] = spans[i];
    bar.style.left = ((Math.min(p, q) - lo) / (hi - lo) * 100) + '%';
    bar.style.width = Math.max(0.6, Math.abs(q - p) / (hi - lo) * 100) + '%';
    const zero = E('b'); zero.style.left = ((0 - lo) / (hi - lo) * 100) + '%';
    track.append(zero, bar);
    row.append(E('div', 'v-blab', r.label), val, track);
    row.title = r.label + ': ' + fmt(r.value, b.fmt);
    wrap.append(row);
  });
  return wrap;
}

function table(b) {
  const t = E('table', 'v-table');
  const head = E('tr');
  head.append(E('th'));
  b.cols.forEach((c, i) => head.append(E('th', 'num' + (i === b.cols.length - 1 ? ' last' : ''), c)));
  const thead = E('thead'); thead.append(head); t.append(thead);
  const body = E('tbody');
  const max = Math.max(1, ...b.rows.filter((r) => !r.kind).flatMap((r) => r.values.slice(0, -1).map((v) => Math.abs(v || 0))));
  b.rows.forEach((r) => {
    const tr = E('tr', (r.kind || '') + (r.indent ? ' ind' : '') + (r.bold ? ' b' : ''));
    const th = E('th', 'lab', r.label);
    if (r.sub) th.append(E('span', 'sub', ' · ' + r.sub));
    tr.append(th);
    r.values.forEach((v, i) => {
      const last = i === r.values.length - 1;
      const td = E('td', 'num' + (last ? ' last' : '') + (v == null ? '' : v < -0.5 ? ' bad' : v > 0.5 ? ' good' : ' nil'), v == null ? '' : fmt(v, b.fmt));
      if (b.heat && !r.kind && v != null && Math.abs(v) >= 20) {
        const a = Math.min(1, Math.abs(v) / (last ? max * 4 : max));
        td.style.background = (v < 0 ? 'rgba(194,51,77,' : 'rgba(31,138,91,') + (0.05 + a * 0.2).toFixed(3) + ')';
      }
      tr.append(td);
    });
    body.append(tr);
  });
  t.append(body);
  return t;
}

function notes(b) {
  const d = E('div', 'v-notes');
  if (b.label) d.append(E('div', 'v-sub', b.label));
  const g = E('div', 'v-notes-g');
  g.style.gridTemplateColumns = 'repeat(' + b.items.length + ', 1fr)';
  b.items.forEach((it) => { const c = E('div', 'v-note'); c.append(E('b', null, it.label), E('p', null, it.text)); g.append(c); });
  d.append(g);
  return d;
}

function grid(b) {
  const g = E('div', 'v-grid');
  g.style.gridTemplateColumns = 'repeat(' + b.items.length + ', 1fr)';
  const draws = [];
  b.items.forEach((it) => {
    const c = E('div', 'v-cell');
    c.append(E('div', 'v-cell-t', it.title));
    if (it.kpi) {
      const k = E('div', 'v-kpi bare' + (it.kpi.tone ? ' ' + it.kpi.tone : ''));
      k.append(E('div', 'l', it.kpi.label), E('div', 'n', fmt(it.kpi.value, it.kpi.fmt)));
      if (it.kpi.sub) k.append(E('div', 's', it.kpi.sub));
      c.append(k);
    }
    if (it.chart) { const ch = chart(it.chart, { small: true }); draws.push(ch.__draw); c.append(ch); }
    if (it.sub) c.append(E('p', 'v-cell-s', it.sub));
    g.append(c);
  });
  g.__draw = () => draws.forEach((f) => f());
  return g;
}

// The slide body for a view. Returns the element; call el.__draw() once it is
// on screen, because the charts size themselves to the room they are given.
function renderView(view) {
  const root = E('div', 'view layout-' + (view.layout || 'chart'));
  const draws = [];
  const main = E('div', 'v-main');
  let side = null;
  view.blocks.forEach((b) => {
    let node;
    if (b.type === 'kpis') node = kpis(b);
    else if (b.type === 'chart') node = chart(b);
    else if (b.type === 'grid') node = grid(b);
    else if (b.type === 'bridge') node = bridge(b);
    else if (b.type === 'table') node = table(b);
    else if (b.type === 'notes') node = notes(b);
    else throw new Error('unknown block ' + b.type);
    if (node.__draw) draws.push(node.__draw);
    if (b.type === 'bridge' && view.layout === 'chart-bridge') { side = node; return; }
    main.append(node);
  });
  if (side) {
    // kpis stay across the top; the chart and the bridge share the row below
    const row = E('div', 'v-row');
    const chartNode = main.querySelector('.v-chart');
    if (chartNode) row.append(chartNode);
    row.append(side);
    main.append(row);
  }
  root.append(main);
  if (view.foot) root.append(E('p', 'v-foot', view.foot));
  root.__draw = () => draws.forEach((f) => f());
  return root;
}

window.BoardCharts = { renderView };
