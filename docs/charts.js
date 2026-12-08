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
  good: '#1F8A5B', bad: '#C2334D', zero: '#C9CFDA', muted: '#D9D2F2',
};
// Categorical series, in order: roles c0, c1, … Brand violet and magenta lead.
const CAT = ['#B57BEE', '#E04BE6', '#6E5BD6', '#7FD3F2', '#F5A3E8', '#4A5B72', '#C9B6F4', '#2E9CC4'];
function roleColour(role) {
  if (/^c\d+$/.test(role)) return CAT[+role.slice(1) % CAT.length];
  return { actual: COL.bar, plan: COL.muted, good: COL.good, bad: COL.bad, case: COL.caseLine,
    upper: COL.upper, lower: COL.lower, range: COL.range, tick: COL.ink, threshold: COL.ink3, forecast: COL.bar }[role] || COL.ink2;
}
function lineColour(role) { return role === 'actual' ? COL.actual : role === 'plan' ? COL.plan : roleColour(role); }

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
    case 'int': return sign(v) + Math.round(a).toLocaleString('en-AU');
    case 'kint': return sign(v) + (a >= 1000 ? (a / 1000).toFixed(a >= 100000 ? 0 : 1) + 'k' : String(Math.round(a)));
    case 'x1': return v.toFixed(1);
    case '$2': return sign(v) + '$' + a.toFixed(2);
    case 'pp': return (v > 0 ? '+' : sign(v)) + a.toFixed(1) + 'pp';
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
  if (f === 'int' || f === 'kint') return fmt(v, 'kint');
  return fmt(v, f);
}
function niceStep(span, n) {
  const raw = span / n, p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

// Text on a filled bar: white on dark fills, ink on light ones.
function onFill(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, bl = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * bl) > 140 ? COL.ink : '#fff';
}
// Every chart is labelled: the board reads the page, it does not hover.
const LBL_PX = 6.4;   // rough width of one label character at 11px, bold
function lblText(v, f) {
  if (f === 'pct') return (Math.abs(v) < 0.1 && v !== 0 ? (v * 100).toFixed(1) : Math.round(v * 100)) + '%';
  return axisFmt(v, f);
}

// ── blocks ───────────────────────────────────────────────────────────────────
function kpis(b) {
  const row = E('div', 'v-kpis' + (b.stack ? ' stack' : ''));
  b.items.forEach((k) => {
    const d = E('div', 'v-kpi' + (k.tone ? ' ' + k.tone : ''));
    d.append(E('div', 'l', k.label), E('div', 'n', fmt(k.value, k.fmt)));
    if (k.sub) d.append(E('div', 's', k.sub));
    if (k.delta && k.delta.text) d.append(E('div', 'd ' + (k.delta.tone || ''), k.delta.text));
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
    if (/^c\d+$/.test(o.role) || o.role === 'good' || o.role === 'bad' || (o.kind === 'bar' && o.role === 'plan')) i.style.background = o.kind === 'line' ? lineColour(o.role) : roleColour(o.role);
    const s = E('span'); s.append(i, document.createTextNode(o.name)); lg.append(s);
  });
  return lg;
}

// One chart: bars, lines, a shaded band, plan ticks and a covenant line, with a
// hover read-out of every series for the month under the pointer.
function chart(b, opts) {
  const wrap = E('div', 'v-chart');
  if (b.title) wrap.append(E('div', 'v-sub', b.title));
  if (!(opts && opts.noLegend) && !b.noLegend) wrap.append(legendFor(b));
  if (b.px) wrap.style.flex = '0 0 ' + b.px + 'px';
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
    const right = b.series.filter((s) => s.axis === 'right');
    const L = small ? 50 : 66, R = ends.length ? 104 : right.length ? (small ? 50 : 60) : 14, T = 18, B = b.x.some((l) => String(l).length > 9) && hasBar ? 38 : 28;
    const iw = W - L - R, ih = H - T - B;

    const vals = [];
    b.series.filter((s) => s.axis !== 'right').forEach((s) => (s.kind === 'band' ? s.upper.concat(s.lower) : s.values).forEach((v) => { if (v != null) vals.push(v); }));
    if (b.ticks) b.ticks.values.forEach((v) => { if (v != null) vals.push(v); });
    const stacks = {};
    b.series.filter((s) => s.kind === 'bar' && s.stack).forEach((s) => {
      const st = stacks[s.stack] || (stacks[s.stack] = { pos: b.x.map(() => 0), neg: b.x.map(() => 0) });
      s.values.forEach((v, i) => { if (v != null) (v >= 0 ? st.pos : st.neg)[i] += v; });
    });
    Object.values(stacks).forEach((st) => vals.push(...st.pos, ...st.neg));
    if (b.threshold) vals.push(b.threshold.value);
    if (hasBar || b.fmt === 'k$' || b.fmt === 'm$') vals.push(0);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.1 || 1;
    if (lo !== 0) lo -= pad;
    if (hi !== 0) hi += pad;
    const step = niceStep(hi - lo, small ? 3 : 5);
    const y = (v) => T + ih * (hi - v) / (hi - lo);
    // A second scale on the right for a series of a different size (EBITDA
    // over revenue). Its line overlays the bars rather than sitting under them.
    let y2 = y, lo2 = lo, hi2 = hi, step2 = step;
    if (right.length) {
      const rv = []; right.forEach((s) => s.values.forEach((v) => { if (v != null) rv.push(v); }));
      lo2 = Math.min(...rv); hi2 = Math.max(...rv);
      const sp = (hi2 - lo2) || Math.abs(hi2) * 0.2 || 1;
      // Over bars the line keeps to the top half, clear of the bars' labels.
      if (hasBar) { lo2 -= sp * 1.15; hi2 += sp * 0.15; } else { lo2 -= sp * 0.12; hi2 += sp * 0.12; }
      step2 = niceStep(hi2 - lo2, small ? 3 : 4);
      y2 = (v) => T + ih * (hi2 - v) / (hi2 - lo2);
    }
    const yOf = (s) => (s.axis === 'right' ? y2 : y);
    const band = iw / n;
    const x = hasBar ? (i) => L + band * (i + 0.5) : (i) => L + (n === 1 ? iw / 2 : iw * i / (n - 1));

    const svg = S('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, class: 'v-svg' });
    // gridlines
    for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) {
      const z = Math.abs(t) < step / 1e6;
      svg.append(S('line', { x1: L, x2: W - R, y1: y(t), y2: y(t), stroke: z ? COL.zero : COL.grid, 'stroke-width': z ? 1.5 : 1 }));
      svg.append(S('text', { x: L - 10, y: y(t) + 4, 'text-anchor': 'end', class: 'ax' }, axisFmt(z ? 0 : t, b.fmt)));
    }
    if (right.length) {
      const rc = lineColour(right[0].role);
      for (let t = Math.ceil(lo2 / step2) * step2; t <= hi2 + 1e-9; t += step2) {
        const z = Math.abs(t) < step2 / 1e6;
        const tx = S('text', { x: W - R + 8, y: y2(t) + 4, class: 'ax' }, axisFmt(z ? 0 : t, b.fmt));
        tx.style.fill = rc; svg.append(tx);
      }
    }
    // months along the bottom, thinned to fit
    const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(iw / (small ? 46 : 58)))));
    const lastShown = Math.floor((n - 1) / every) * every;
    b.x.forEach((lab, i) => {
      // every few months, and the last one if it has room of its own
      if (i % every && !(i === n - 1 && i - lastShown >= every * 0.75)) return;
      // A category name wider than its bar wraps onto two lines.
      const roomy = String(lab).length * 6.6 <= (hasBar ? band : iw / Math.max(1, n - 1)) * every;
      const words = String(lab).split(' ');
      if (roomy || words.length < 2) {
        svg.append(S('text', { x: x(i), y: H - 8, 'text-anchor': 'middle', class: 'ax' }, lab));
      } else {
        const cut = Math.ceil(words.length / 2);
        svg.append(S('text', { x: x(i), y: H - 16, 'text-anchor': 'middle', class: 'ax sm' }, words.slice(0, cut).join(' ')));
        svg.append(S('text', { x: x(i), y: H - 4, 'text-anchor': 'middle', class: 'ax sm' }, words.slice(cut).join(' ')));
      }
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
    const path = (arr, yf) => {
      yf = yf || y;
      let d = '', on = false;
      arr.forEach((v, i) => { if (v == null) { on = false; return; } d += (on ? 'L' : 'M') + x(i) + ',' + yf(v); on = true; });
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
    // bars: series sharing a stack sit on one another; separate stacks (or
    // unstacked series) stand side by side within the month
    const bars = b.series.filter((s) => s.kind === 'bar');
    const slots = [];
    bars.forEach((s) => { const k = s.stack || ('#' + bars.indexOf(s)); if (slots.indexOf(k) < 0) slots.push(k); });
    const full = Math.min(slots.length > 1 ? 56 : 30, band * 0.7);
    const bw = full / slots.length;
    const base = {};
    const barGeo = [];   // { i, cx, top, bottom, w, v, fill, stack }
    bars.forEach((s) => {
      const k = s.stack || ('#' + bars.indexOf(s));
      const off = -full / 2 + slots.indexOf(k) * bw;
      const acc = base[k] || (base[k] = { pos: b.x.map(() => 0), neg: b.x.map(() => 0) });
      s.values.forEach((v, i) => {
        if (v == null) return;
        const side = v >= 0 ? acc.pos : acc.neg;
        const from = s.stack ? side[i] : 0;
        if (s.stack) side[i] += v;
        const y0 = y(from), y1 = y(from + v);
        const tone = s.tones && s.tones[i];
        const fill = tone ? roleColour(tone) : roleColour(s.role || 'actual');
        barGeo.push({ i, s, cx: x(i) + off + bw / 2, top: Math.min(y0, y1), bottom: Math.max(y0, y1), w: bw, v, stack: s.stack,
          fill: ff != null && i >= ff ? '#EEE6FA' : fill });
        svg.append(S('rect', { x: x(i) + off + (slots.length > 1 ? 1 : 0), y: Math.min(y0, y1), width: Math.max(1, bw - (slots.length > 1 ? 2 : 0)),
          height: Math.max(1, Math.abs(y1 - y0)), rx: s.stack ? 1.5 : 3,
          fill: tone ? roleColour(tone) : roleColour(s.role || 'actual'), opacity: ff != null && i >= ff ? 0.38 : 1 }));
      });
    });
    b.series.filter((s) => s.kind === 'line').forEach((s) => {
      const st = s.role === 'case' ? { stroke: COL.caseLine, 'stroke-width': 1.2 }
        : s.role === 'actual' ? { stroke: COL.actual, 'stroke-width': small ? 3 : 4 }
        : s.role === 'plan' ? { stroke: COL.plan, 'stroke-width': 2, 'stroke-dasharray': '2 5', 'stroke-linecap': 'round' }
        : s.role === 'upper' ? { stroke: COL.upper, 'stroke-width': 2.2, 'stroke-dasharray': '7 5' }
        : s.role === 'lower' ? { stroke: COL.lower, 'stroke-width': 2.2, 'stroke-dasharray': '7 5' }
        : { stroke: lineColour(s.role), 'stroke-width': 2.6 };
      svg.append(S('path', Object.assign({ d: path(s.values, yOf(s)), fill: 'none', 'stroke-linejoin': 'round' }, st)));
      if (s.role === 'actual') {
        let li = -1; s.values.forEach((v, i) => { if (v != null) li = i; });
        if (li >= 0) svg.append(S('circle', { cx: x(li), cy: yOf(s)(s.values[li]), r: small ? 4 : 6, fill: COL.actual, stroke: '#fff', 'stroke-width': 2 }));
      }
      // a dot on every labelled point, so a label always has something to sit on
      if (s.role !== 'case' && s.role !== 'plan' && b.labels !== false) {
        s.values.forEach((v, i) => { if (v != null) svg.append(S('circle', { cx: x(i), cy: yOf(s)(v), r: small ? 2.2 : 3, fill: st.stroke, stroke: '#fff', 'stroke-width': 1.2 })); });
      }
    });
    if (b.ticks) {
      const bw = Math.min(30, band * 0.64) + 10;
      b.ticks.values.forEach((v, i) => {
        if (v == null) return;
        svg.append(S('line', { x1: x(i) - bw / 2, x2: x(i) + bw / 2, y1: y(v), y2: y(v), stroke: COL.ink, 'stroke-width': 3, 'stroke-linecap': 'round' }));
      });
    }
    if (b.labels !== false) drawLabels();
    function drawLabels() {
      const fs = small ? 10 : 11;
      const cw = LBL_PX * fs / 11;
      const out = [];   // { x, y, text, fill, halo }
      const put = (o) => out.push(o);
      // Thin to fit: if labels would touch, keep every k-th, always the last.
      const spacing = hasBar ? band : iw / Math.max(1, n - 1);
      const keep = (texts, per) => {
        const wmax = Math.max(0, ...texts.map((t) => (t ? t.length * cw + 6 : 0)));
        const k = Math.max(1, Math.ceil(wmax / Math.max(1, per)));
        return (i) => k === 1 || i === n - 1 || (i % k === 0 && n - 1 - i >= k * 0.75) || i === 0;
      };
      const lines = b.series.filter((s) => s.kind === 'line' && s.role !== 'case' && s.role !== 'plan');
      const overlay = lines.length > 0;
      // bars
      const stacked = barGeo.some((g) => g.stack);
      if (stacked) {
        // the stack's total on top; each segment inside where it fits
        const tot = {};
        barGeo.forEach((g) => { const t = tot[g.i] || (tot[g.i] = { v: 0, top: Infinity, bottom: -Infinity, cx: g.cx }); t.v += g.v; t.top = Math.min(t.top, g.top); t.bottom = Math.max(t.bottom, g.bottom); });
        const tl = Object.keys(tot).map((i) => lblText(tot[i].v, b.fmt));
        const flat = Math.max(...tl.map((t) => t.length * cw + 4)) <= spacing + 2;
        Object.keys(tot).forEach((i) => { const t = tot[i], tx = lblText(t.v, b.fmt);
          if (flat) put({ x: t.cx, y: (t.v >= 0 ? t.top - 6 : t.bottom + fs + 3), text: tx, fill: COL.ink, anchor: 'middle' });
          else put({ x: t.cx, y: t.v >= 0 ? t.top - 4 : t.bottom + 4, text: tx, fill: COL.ink, anchor: t.v >= 0 ? 'start' : 'end', rot: true }); });
        barGeo.forEach((g) => {
          const t = lblText(g.v, b.fmt);
          if (g.bottom - g.top >= fs + 6 && t.length * (cw - 0.6) + 4 <= g.w) put({ x: g.cx, y: (g.top + g.bottom) / 2 + fs / 2 - 1, text: t, fill: onFill(g.fill), anchor: 'middle', size: fs - 1, plain: true });
        });
      } else if (barGeo.length) {
        const per = slots.length > 1 ? bw : spacing;
        const texts = barGeo.map((g) => lblText(g.v, b.fmt));
        const wmax = Math.max(...texts.map((t) => t.length * cw + 4));
        // Too narrow to sit flat over every bar: turn the labels on their side,
        // inside the bar where it is tall enough, just above it where not.
        if ((wmax > per + 2 || overlay) && bw >= fs) {
          barGeo.forEach((g, k) => {
            const t = texts[k], len = t.length * cw + 8, h = g.bottom - g.top;
            const inside = h >= len;
            // With a line over the bars, labels read up from the bar's foot.
            const foot = overlay && inside;
            const yy = foot ? (g.v >= 0 ? g.bottom - 5 : g.top + 5)
              : g.v >= 0 ? (inside ? g.top + 5 : g.top - 4) : (inside ? g.bottom - 5 : g.bottom + 4);
            const anchor = foot ? (g.v >= 0 ? 'start' : 'end')
              : g.v >= 0 ? (inside ? 'end' : 'start') : (inside ? 'start' : 'end');
            put({ x: g.cx, y: yy, text: t, rot: true, anchor, fill: inside ? onFill(g.fill) : COL.ink2, plain: inside, size: fs - (slots.length > 1 ? 1 : 0) });
          });
        } else barGeo.forEach((g, k) => {
          if (!keep(texts, per)(g.i)) return;
          const t = texts[k];
          const tall = g.bottom - g.top >= fs + 8 && t.length * cw <= g.w + 4;
          // with a line laid over the bars, bar labels go inside the bar top
          if (overlay && tall) put({ x: g.cx, y: g.v >= 0 ? g.top + fs + 3 : g.bottom - 5, text: t, fill: onFill(g.fill), anchor: 'middle', plain: true, size: slots.length > 1 ? fs - 1 : fs });
          else put({ x: g.cx, y: g.v >= 0 ? g.top - 6 : g.bottom + fs + 3, text: t, fill: COL.ink2, anchor: 'middle', size: slots.length > 1 ? fs - 1 : fs });
        });
      }
      // lines: at each month the higher point's label goes above it, the
      // lower one's below, so two lines never fight over the same space
      // One line too tight to label flat: alternate above and below the line,
      // which doubles the room each label has.
      const ltexts = lines.flatMap((s) => s.values.map((v) => (v == null ? '' : lblText(v, b.fmt))));
      const lw = Math.max(0, ...ltexts.map((t) => (t ? t.length * cw + 6 : 0)));
      const stagger = lines.length === 1 && lw > spacing;
      const ok = keep(ltexts, stagger ? spacing * 2 : spacing);
      for (let i = 0; i < n; i++) {
        if (!ok(i)) continue;
        const pts = lines.filter((s) => s.values[i] != null).map((s) => ({ s, v: s.values[i], py: yOf(s)(s.values[i]) }))
          .sort((p, q) => p.py - q.py);
        pts.forEach((p, k) => {
          let below = pts.length > 1 ? k === pts.length - 1 && k > 0 : p.py - T < fs + 8;
          if (stagger) {
            // above where the line peaks, below where it dips, else by turns
            const pv = p.s.values[i - 1], nv = p.s.values[i + 1];
            const up = (pv == null || p.v >= pv) && (nv == null || p.v >= nv);
            const dn = (pv == null || p.v <= pv) && (nv == null || p.v <= nv);
            below = up ? false : dn ? true : i % 2 === 1;
            if (p.py - T < fs + 8) below = true;
            if (T + ih - p.py < fs + 8) below = false;
          }
          const col = lineColour(p.s.role);
          put({ x: x(i), y: below ? p.py + fs + 6 : p.py - 8, text: lblText(p.v, b.fmt), fill: col === COL.muted ? COL.ink2 : col, anchor: 'middle' });
        });
      }
      // keep the outermost labels inside the plot
      out.forEach((o) => {
        if (o.rot) return;
        const w = o.text.length * cw;
        if (o.x - w / 2 < L - 6) o.x = L - 6 + w / 2;
        if (o.x + w / 2 > W - R + 6) o.x = W - R + 6 - w / 2;
        o.y = Math.max(fs, Math.min(H - B - 2, o.y));
      });
      out.forEach((o) => svg.append(S('text', { x: o.x, y: o.y, 'text-anchor': o.anchor, class: 'lbl', fill: o.fill,
        'font-size': o.size || fs, stroke: o.plain ? null : '#fff', 'stroke-width': o.plain ? null : 3.5,
        'paint-order': o.plain ? null : 'stroke', 'stroke-linejoin': 'round',
        'dominant-baseline': o.rot ? 'central' : null, transform: o.rot ? 'rotate(-90 ' + o.x + ' ' + o.y + ')' : null }, o.text)));
    }
    // labels at the right-hand end, pushed apart where they would touch
    const labs = ends.map((s) => {
      let li = -1; s.values.forEach((v, i) => { if (v != null) li = i; });
      const v = s.values[li];
      const text = s.endLabel === true ? fmt(v, b.fmt) + ' ' + s.name.toLowerCase() : s.endLabel;
      return { y: yOf(s)(v) + 4, text, cls: 'end r-' + s.role };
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
  const wrap = E('div', 'v-bridge' + (b.wide ? ' wide' : '') + (b.big ? ' big' : ''));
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
    const tone = r.anchor || b.neutral ? '' : r.tone || (r.value < 0 ? 'bad' : 'good');
    const val = E('div', 'v-bval ' + tone, (r.anchor || r.value < 0 ? '' : '+') + fmt(r.value, b.fmt));
    const track = E('div', 'v-btrack');
    const bar = E('i', r.anchor ? 'a' : tone || 'n');
    const [p, q] = spans[i];
    bar.style.left = ((Math.min(p, q) - lo) / (hi - lo) * 100) + '%';
    bar.style.width = Math.max(0.6, Math.abs(q - p) / (hi - lo) * 100) + '%';
    const zero = E('b'); zero.style.left = ((0 - lo) / (hi - lo) * 100) + '%';
    track.append(zero, bar);
    const lab = E('div', 'v-blab', r.label);
    if (r.note) lab.append(E('span', 'v-bnote', r.note));
    row.append(lab, val, track);
    row.title = r.label + ': ' + fmt(r.value, b.fmt);
    wrap.append(row);
  });
  return wrap;
}

function table(b) {
  const t = E('table', 'v-table' + (b.nowrap ? ' nowrap' : '') + (b.roomy ? ' roomy' : ''));
  const head = E('tr');
  head.append(E('th'));
  if (b.labelHead) head.firstChild.textContent = b.labelHead;
  // Short row labels (months, stages) do not need the usual wide first column;
  // the numbers get the room instead, so adjacent columns never run together.
  const longest = Math.max(String(b.labelHead || '').length * 0.8, ...b.rows.map((r) => String(r.label || '').length + (r.sub ? r.sub.length + 3 : 0)));
  if (longest <= 18 && b.cols.length >= 3) head.firstChild.style.width = '26%';
  // A column of little bars per row, the way the pack draws a merchant's months.
  if (b.spark) head.append(E('th', 'txt', b.spark));
  // A column of words is headed on the left, like its words; numbers on the right.
  const isText = b.cols.map((c, i) => b.rows.some((r) => typeof r.values[i] === 'string' && r.values[i] !== ''));
  b.cols.forEach((c, i) => head.append(E('th', (isText[i] ? 'txt' : 'num') + (i === b.cols.length - 1 && b.lastSplit !== false ? ' last' : ''), c)));
  const thead = E('thead'); thead.append(head); t.append(thead);
  const body = E('tbody');
  const max = Math.max(1, ...b.rows.filter((r) => !r.kind).flatMap((r) => r.values.slice(0, -1).map((v) => (typeof v === 'number' ? Math.abs(v) : 0))));
  b.rows.forEach((r) => {
    const tr = E('tr', (r.kind || '') + (r.indent ? ' ind' : '') + (r.bold ? ' b' : '') + (r.tone ? ' t-' + r.tone : ''));
    const th = E('th', 'lab', r.label);
    if (r.sub) th.append(E('span', 'sub', ' · ' + r.sub));
    tr.append(th);
    if (b.spark) {
      const td = E('td', 'spark');
      const pts = r.spark || [];
      const peak = Math.max(1, ...pts.map((v) => v || 0));
      const box = E('span', 'v-spark');
      pts.forEach((v) => { const i = E('i'); i.style.height = Math.max(8, ((v || 0) / peak) * 100) + '%'; box.append(i); });
      td.append(box);
      tr.append(td);
    }
    r.values.forEach((v, i) => {
      const last = i === r.values.length - 1;
      const f = (r.fmt) || (b.colFmt && b.colFmt[i]) || b.fmt;
      const isNum = typeof v === 'number';
      const tone = !isNum || !b.signs ? '' : v < -0.5 ? ' bad' : v > 0.5 ? ' good' : ' nil';
      const td = E('td', (isNum || v == null ? 'num' : 'txt') + (last && b.lastSplit !== false ? ' last' : '') + tone,
        v == null ? '' : isNum ? fmt(v, f) : String(v));
      if (b.heat && isNum && !r.kind && Math.abs(v) >= 20) {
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
  const d = E('div', 'v-notes' + (b.large ? ' large' : ''));
  if (b.label) d.append(E('div', 'v-sub', b.label));
  const g = E('div', 'v-notes-g');
  g.style.gridTemplateColumns = 'repeat(' + b.items.length + ', 1fr)';
  b.items.forEach((it) => { const c = E('div', 'v-note'); c.append(E('b', null, it.label), E('p', null, it.text)); g.append(c); });
  d.append(g);
  return d;
}

// Ranked horizontal bars: stages, merchants, reasons. Each item may split
// into coloured segments (segments: [{ value, role }]).
function hbars(b) {
  const wrap = E('div', 'v-hbars');
  if (b.title) wrap.append(E('div', 'v-sub', b.title));
  const tot = (it) => (it.segments ? it.segments.reduce((t, s) => t + Math.max(0, s.value), 0) : Math.abs(it.value));
  const max = b.max || Math.max(1, ...b.items.map(tot));
  b.items.forEach((it) => {
    const row = E('div', 'v-hrow');
    const lab = E('div', 'v-hlab', it.label);
    if (it.sub) lab.append(E('span', 'sub', it.sub));
    const track = E('div', 'v-htrack');
    (it.segments || [{ value: Math.abs(it.value), role: it.role || (it.tone || 'actual') }]).forEach((sg) => {
      const i = E('i'); i.style.width = (Math.max(0, sg.value) / max * 100) + '%'; i.style.background = roleColour(sg.role || 'actual');
      i.title = (sg.name ? sg.name + ': ' : '') + fmt(sg.value, b.fmt);
      track.append(i);
    });
    const val = E('div', 'v-hval' + (it.tone ? ' ' + it.tone : ''), it.text != null ? it.text : fmt(it.value, b.fmt));
    // A comparison under the bar: a thinner, paler bar for the earlier figure.
    let bars = track;
    if (it.prev != null) {
      bars = E('div', 'v-hpair');
      const pt = E('div', 'v-htrack prev');
      const pi = E('i'); pi.style.width = (Math.max(0, it.prev) / max * 100) + '%'; pi.style.background = roleColour(b.prevRole || 'plan');
      pt.append(pi);
      bars.append(track, pt);
      val.append(E('span', 'was', (b.prevLabel || 'was') + ' ' + fmt(it.prev, b.fmt)));
    }
    row.append(lab, bars, val);
    wrap.append(row);
  });
  if (b.legend) {
    const lg = E('div', 'v-legend');
    b.legend.forEach((l) => { const i = E('i', 'k bar'); i.style.background = roleColour(l.role); const s = E('span'); s.append(i, document.createTextNode(l.name)); lg.append(s); });
    wrap.append(lg);
  }
  return wrap;
}

// Words: minutes, actions, founder updates. sections: [{ head, items }];
// an item is a string or { text, sub: [strings], tag }.
function text(b) {
  // grid: one section per column, side by side, type sized to fill the page
  const wrap = E('div', 'v-text' + (b.grid ? ' grid' : b.columns ? ' cols' : ''));
  if (b.grid) wrap.style.gridTemplateColumns = 'repeat(' + b.sections.length + ', 1fr)';
  else if (b.columns) wrap.style.columnCount = b.columns;
  b.sections.forEach((sec) => {
    const d = E('div', 'v-tsec');
    if (sec.head) d.append(E('h4', null, sec.head));
    if (sec.lede) d.append(E('p', 'lede', sec.lede));
    if (sec.items && sec.items.length) {
      const ul = E('ul');
      sec.items.forEach((it) => {
        const li = E('li');
        const o = typeof it === 'string' ? { text: it } : it;
        if (o.tag) li.append(E('span', 'tag ' + (o.tone || ''), o.tag));
        li.append(document.createTextNode(o.text));
        if (o.sub && o.sub.length) { const sub = E('ul'); o.sub.forEach((t) => sub.append(E('li', null, t))); li.append(sub); }
        ul.append(li);
      });
      d.append(ul);
    }
    wrap.append(d);
  });
  if (b.grid) {
    wrap.__draw = () => {
      for (const k of [1.7, 1.55, 1.4, 1.3, 1.2, 1.1, 1, 0.92, 0.85, 0.78]) {
        wrap.style.fontSize = (16 * k) + 'px';
        if (wrap.scrollHeight <= wrap.clientHeight + 1) break;
      }
    };
  }
  return wrap;
}

// Blocks side by side. widths are flex weights.
function row(b) {
  const r = E('div', 'v-row');
  const draws = [];
  b.items.forEach((it, i) => {
    const node = block(it);
    if (b.widths && b.widths[i] === 0) node.style.flex = '0 0 auto';
    else if (b.widths && b.widths[i] != null) node.style.flex = b.widths[i] + ' 1 0';
    else node.style.flex = '1 1 0';
    node.style.minWidth = '0';
    if (node.__draw) draws.push(node.__draw);
    r.append(node);
  });
  r.__draw = () => draws.forEach((f) => f());
  return r;
}

// Columns by status, each headed by its count in the status colour, its
// items beneath: { items: [{ head, tone, sub, items: [{ text, meta, sub }] }] }.
// tone: prog, open, done, bad. Type steps down until every column fits.
function lanes(b) {
  const wrap = E('div', 'v-lanes');
  wrap.style.gridTemplateColumns = 'repeat(' + b.items.length + ', 1fr)';
  b.items.forEach((ln) => {
    const col = E('div', 'v-lane ' + (ln.tone || ''));
    const head = E('div', 'v-lane-h');
    // A lane may carry its own big figure (highlights): it gets a line of its
    // own under the heading instead of a count squeezed in beside it.
    head.append(E('span', 'pill', ln.head));
    if (ln.sub) head.append(E('span', 's', ln.sub));
    if (ln.big == null) head.append(E('b', null, String(ln.items.length)));
    col.append(head);
    if (ln.big != null) col.append(E('div', 'v-lane-big', String(ln.big)));
    const ul = E('ul');
    ln.items.forEach((it) => {
      const li = E('li');
      li.append(E('p', 't', it.text));
      if (it.meta) li.append(E('p', 'm', it.meta));
      (it.sub || []).forEach((x) => li.append(E('p', 'x', x)));
      ul.append(li);
    });
    if (!ln.items.length) ul.append(E('li', 'none', 'None'));
    col.append(ul);
    wrap.append(col);
  });
  wrap.__draw = () => {
    for (const k of [1, 0.94, 0.88, 0.82, 0.76, 0.7]) {
      wrap.style.fontSize = ((b.size || 16) * k) + 'px';
      if (wrap.scrollHeight <= wrap.clientHeight + 1) break;
    }
  };
  return wrap;
}

// The Board P&L as the pack draws it (board-pl.js): a coloured band over each
// window, each window's figures in its colour, variances green or red by
// whether they went the good way, the sheet's banding and the Cash EBITDA box.
// The cells arrive formatted; this only lays them out. Type steps down to fit.
function pl(b) {
  const M = b.model;
  const wrap = E('div', 'v-pl');
  const t = E('table', 'bpl');
  const thead = E('thead');
  const g = E('tr'); g.append(E('th', 'lbl'));
  M.groups.forEach((x) => {
    if (x.sp) { g.append(E('th', 'spacer')); return; }
    const th = E('th', 'grp g-' + x.g, x.label); th.colSpan = x.span; g.append(th);
  });
  const h = E('tr'); h.append(E('th', 'lbl'));
  M.heads.forEach((x) => h.append(x.sp ? E('th', 'spacer')
    : E('th', 'sub g-' + x.g + (x.first ? ' s' : '') + (x.last ? ' e' : ''), x.h)));
  thead.append(g, h);
  const body = E('tbody');
  M.rows.forEach((r) => {
    const tr = E('tr', ['r-' + r.k, r.band ? 'band' : '', r.boxTop ? 'bx-top' : '', r.boxBot ? 'bx-bot' : ''].filter(Boolean).join(' '));
    tr.append(E('td', 'lbl' + (r.inBox ? ' bx s' : ''), r.label));
    M.heads.forEach((x, i) => {
      if (x.sp) { tr.append(E('td', 'spacer')); return; }
      const c = r.cells[i];
      const bx = r.inBox ? ' bx' + (x.first ? ' s' : '') + (x.last ? ' e' : '') : '';
      tr.append(E('td', (c ? c.c : '') + bx, c ? c.t : ''));
    });
    body.append(tr);
  });
  t.append(thead, body);
  wrap.append(t);
  wrap.__draw = () => {
    for (const k of [1.25, 1.15, 1.08, 1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64]) {
      wrap.style.fontSize = (12 * k) + 'px';
      if (t.offsetWidth <= wrap.clientWidth + 1 && wrap.scrollHeight <= wrap.clientHeight + 1) break;
    }
  };
  return wrap;
}

// A table that takes the room left on the slide and steps its type down
// until every row and column fits, so nothing has to be cut to make it fit.
function fitTable(b) {
  const wrap = E('div', 'v-fit');
  const t = table(b);
  wrap.append(t);
  // Fits when nothing spills: no row below the bottom, no cell wider than its column.
  const fits = () => wrap.scrollHeight <= wrap.clientHeight + 1 && t.scrollWidth <= wrap.clientWidth + 1
    && [...t.querySelectorAll('th, td')].every((c) => c.scrollWidth <= c.clientWidth + 1);
  // b.drop: how many leading columns (the oldest months) may go when the type
  // alone cannot make it fit, oldest first.
  const hide = (k) => t.querySelectorAll('tr').forEach((tr) => {
    [...tr.children].forEach((c, i) => { c.style.display = i >= 1 && i <= k ? 'none' : ''; });
  });
  wrap.__draw = () => {
    for (let k = 0; k <= (b.drop || 0); k++) {
      hide(k);
      for (const px of [16, 15, 14, 13, 12.5, 12]) {
        t.style.fontSize = px + 'px';
        if (fits()) return;
      }
    }
  };
  return wrap;
}

// The unit economics table, drawn as the dashboard draws it (Matt, 8 Dec
// 2026): section bands, value per unit in blue, cost per unit in amber,
// percentages in green, the plan targets set off in pink, the total shaded.
// Cells arrive formatted; b.rows: { cls, label, cells: [{ t, neg }] }. Fits
// like fitTable: the type steps down, then the oldest months give way.
function ueTable(b) {
  const wrap = E('div', 'v-fit v-ue-wrap');
  const t = E('table', 'v-ue');
  const thead = E('thead');
  const cap = E('tr', 'cap'); const ct = E('th', '', b.caption || ''); ct.colSpan = b.cols.length + 1; cap.append(ct);
  const mon = E('tr', 'mon'); mon.append(E('th', 'lbl'));
  b.cols.forEach((c) => {
    const th = E('th', c.tgt ? 'tgt' + (c.eoy ? ' eoy' : '') : '');
    th.append(document.createTextNode(c.label));
    if (c.sub) { th.append(E('br')); th.append(E('span', '', c.sub)); }
    mon.append(th);
  });
  thead.append(cap, mon); t.append(thead);
  const body = E('tbody');
  b.rows.forEach((r) => {
    const tr = E('tr', r.cls || '');
    tr.append(E('td', 'lbl', r.label || ''));
    b.cols.forEach((c, i) => {
      const x = (r.cells || [])[i] || {};
      tr.append(E('td', (c.tgt ? 'tgt' + (c.eoy ? ' eoy' : '') : '') + (x.neg ? ' neg' : ''), x.t || ''));
    });
    body.append(tr);
  });
  t.append(body); wrap.append(t);
  const fits = () => wrap.scrollHeight <= wrap.clientHeight + 1 && t.scrollWidth <= wrap.clientWidth + 1;
  const months = b.cols.filter((c) => !c.tgt).length;
  const hide = (k) => t.querySelectorAll('tbody tr, tr.mon').forEach((tr) => {
    [...tr.children].forEach((c, i) => { c.style.display = i >= 1 && i <= k ? 'none' : ''; });
  });
  // Height first: thirty-odd rows are what crowd a slide, and dropping months
  // cannot help that. Then, at the size that fits the height, the oldest
  // months give way only if the width still will not take them.
  const tall = () => wrap.scrollHeight <= wrap.clientHeight + 1;
  const wide = () => t.scrollWidth <= wrap.clientWidth + 1;
  wrap.__draw = () => {
    const drop = Math.max(0, Math.min(b.drop || 0, months - 1));
    hide(0); ct.colSpan = b.cols.length + 1;
    const sizes = [15, 14, 13.5, 13, 12.5, 12, 11.5, 11, 10.5, 10, 9.5, 9];
    let px = sizes[sizes.length - 1];
    for (const s of sizes) { t.style.fontSize = s + 'px'; if (tall()) { px = s; break; } }
    t.style.fontSize = px + 'px';
    for (let k = 0; k <= drop; k++) {
      hide(k); ct.colSpan = b.cols.length + 1 - k;
      if (wide()) return;
    }
  };
  return wrap;
}

// Each table, chart and bridge sits in its own bordered box, so every piece
// reads as its own thing (Matt, 8 Dec 2026). On for every view unless it says
// panels: false. In a grid the cells are the boxes, so nothing inside is boxed.
let PANELS = false;
function block(b) {
  const node = blockInner(b);
  if (!PANELS || !/^(table|chart|bridge|hbars|pl|ue)$/.test(b.type)) return node;
  const p = E('div', 'v-panel');
  // A chart of fixed height keeps it; the box sizes to it.
  if (node.style.flex) p.style.flex = '0 0 auto';
  else if (b.type === 'chart') p.classList.add('grow');
  p.append(node);
  if (node.__draw) p.__draw = node.__draw;
  return p;
}

function blockInner(b) {
  if (b.type === 'pl') return pl(b);
  if (b.type === 'lanes') return lanes(b);
  if (b.type === 'kpis') return kpis(b);
  if (b.type === 'chart') return chart(b);
  if (b.type === 'grid') return grid(b);
  if (b.type === 'bridge') return bridge(b);
  if (b.type === 'table') return b.fit ? fitTable(b) : table(b);
  if (b.type === 'ue') return ueTable(b);
  if (b.type === 'notes') return notes(b);
  if (b.type === 'hbars') return hbars(b);
  if (b.type === 'text') return text(b);
  if (b.type === 'row') return row(b);
  throw new Error('unknown block ' + b.type);
}

function grid(b) {
  const g = E('div', 'v-grid');
  const cols = b.cols || b.items.length;
  g.style.gridTemplateColumns = 'repeat(' + cols + ', minmax(0, 1fr))';
  // Quadrants: rows share the height evenly.
  if (cols < b.items.length) { g.style.gridTemplateRows = 'repeat(' + Math.ceil(b.items.length / cols) + ', minmax(0, 1fr))'; g.classList.add('quad'); }
  const draws = [];
  const boxed = PANELS;
  if (boxed) g.classList.add('boxed');
  PANELS = false;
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
    (it.blocks || []).forEach((bb) => { const nd = block(bb); if (nd.__draw) draws.push(nd.__draw); c.append(nd); });
    if (it.sub) c.append(E('p', 'v-cell-s', it.sub));
    g.append(c);
  });
  PANELS = boxed;
  g.__draw = () => draws.forEach((f) => f());
  return g;
}

// The slide body for a view. Returns the element; call el.__draw() once it is
// on screen, because the charts size themselves to the room they are given.
function renderView(view) {
  const root = E('div', 'view layout-' + (view.layout || 'chart') + (view.panels !== false ? ' panels' : ''));
  PANELS = view.panels !== false;
  const draws = [];
  const main = E('div', 'v-main');
  let side = null;
  view.blocks.forEach((b) => {
    const node = block(b);
    if (node.__draw) draws.push(node.__draw);
    if (b.type === 'bridge' && view.layout === 'chart-bridge') { side = node; return; }
    main.append(node);
  });
  if (side) {
    // kpis stay across the top; the chart and the bridge share the row below
    const row = E('div', 'v-row');
    const ch = main.querySelector('.v-chart');
    const chartNode = ch && (ch.closest('.v-panel') || ch);
    if (chartNode) row.append(chartNode);
    row.append(side);
    main.append(row);
  }
  PANELS = false;
  root.append(main);
  if (view.foot) root.append(E('p', 'v-foot', view.foot));
  // A dense slide whose boxes do not fit draws them tighter instead.
  root.__draw = () => {
    root.classList.remove('tight');
    draws.forEach((f) => f());
    if (root.classList.contains('panels') && main.scrollHeight > main.clientHeight + 1) {
      root.classList.add('tight');
      draws.forEach((f) => f());
    }
  };
  return root;
}

window.BoardCharts = { renderView };
