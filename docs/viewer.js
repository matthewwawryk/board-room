// SKUTOPIA board room viewer.
//
// A link looks like  …/board-room/#p=<pack>&k=<key>&t=<token>
//   p  which pack
//   k  the pack's decryption key. Browsers never send the #fragment to any
//      server, so neither GitHub nor Supabase ever sees it.
//   t  a reader's personal token, or a team link (Board / Internal). The server
//      checks it before handing over the encrypted file. With email codes on,
//      the reader also proves their email once per device (30 days), and the
//      visit is recorded against them.
// The fragment is moved into sessionStorage and wiped from the address bar, so
// it doesn't sit on screen or in a screenshot.
'use strict';

const FN = 'https://hrkunsxwkmepdlpuunzu.supabase.co/functions/v1/room';
const W = 1600, H = 900;

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

function gate(title, text) {
  $('room').hidden = true;
  $('gate').hidden = false;
  $('gate-title').textContent = title;
  $('gate-text').textContent = text || '';
}

function readLink() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('p') && h.get('k') && h.get('t')) {
    const link = { p: h.get('p'), k: h.get('k'), t: h.get('t') };
    try { sessionStorage.setItem('board-room', JSON.stringify(link)); } catch (_) {}
    history.replaceState(null, '', location.pathname);
    return link;
  }
  try { return JSON.parse(sessionStorage.getItem('board-room') || 'null'); } catch (_) { return null; }
}

function b64url(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

async function call(body) {
  const r = await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'Something went wrong. Try again in a minute.'); e.data = j; e.status = r.status; throw e; }
  return j;
}

// This device's pass, once the reader has entered an emailed code (30 days).
const SKEY = 'board-room-session';
const getSession = () => { try { return localStorage.getItem(SKEY) || ''; } catch (_) { return ''; } };
const setSession = (v) => { try { v ? localStorage.setItem(SKEY, v) : localStorage.removeItem(SKEY); } catch (_) {} };

// Ask for the emailed code. Resolves once the server has given this device a session.
function askCode(link, need) {
  return new Promise((resolve) => {
    $('room').hidden = true; $('gate').hidden = false;
    $('gate-title').textContent = 'Check it’s you';
    const box = $('gate-form'); box.hidden = false; box.replaceChildren();
    const intro = el('p', null, need.shared ? 'Enter your email address and we’ll send you a code.' : 'We’ll email a code to ' + need.hint + '.');
    $('gate-text').textContent = '';
    const err = el('p', 'gate-err');
    const email = el('input'); email.type = 'email'; email.placeholder = 'Your email address'; email.autocomplete = 'email';
    const code = el('input'); code.inputMode = 'numeric'; code.autocomplete = 'one-time-code'; code.placeholder = '6-digit code'; code.maxLength = 6;
    const send = el('button', 'gate-btn', 'Send code'); send.type = 'button';
    const open = el('button', 'gate-btn', 'Open the report'); open.type = 'button';
    const again = el('button', 'gate-link', 'Send a new code'); again.type = 'button';
    const step1 = el('div', 'gate-step'), step2 = el('div', 'gate-step');
    const sentMsg = el('p');
    if (need.shared) step1.append(email);
    step1.append(send);
    step2.append(sentMsg, code, open, again);
    step2.hidden = true;
    box.append(intro, step1, step2, err);
    const busy = (b, on) => { b.disabled = on; };
    async function doSend() {
      err.textContent = ''; busy(send, true); busy(again, true);
      try {
        await call({ op: 'send', token: link.t, pack: link.p, email: email.value });
        sentMsg.textContent = need.shared
          ? 'If ' + email.value.trim() + ' is on the list, a code is on its way. It works for 10 minutes.'
          : 'A code is on its way to ' + need.hint + '. It works for 10 minutes.';
        step1.hidden = true; step2.hidden = false; code.value = ''; code.focus();
      } catch (e) { err.textContent = e.message; }
      busy(send, false); busy(again, false);
    }
    async function doOpen() {
      err.textContent = ''; busy(open, true);
      try {
        const r = await call({ op: 'verify', token: link.t, pack: link.p, email: email.value, code: code.value.trim() });
        setSession(r.session); box.hidden = true; box.replaceChildren();
        $('gate-title').textContent = 'Opening the board report…';
        resolve(r.session);
      } catch (e) { err.textContent = e.message; busy(open, false); }
    }
    send.addEventListener('click', doSend);
    again.addEventListener('click', doSend);
    open.addEventListener('click', doOpen);
    email.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSend(); });
    code.addEventListener('keydown', (e) => { if (e.key === 'Enter') doOpen(); });
    (need.shared ? email : send).focus();
  });
}

async function decrypt(buf, keyB64) {
  const key = await crypto.subtle.importKey('raw', b64url(keyB64), 'AES-GCM', false, ['decrypt']);
  const bytes = new Uint8Array(buf);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
  return JSON.parse(new TextDecoder().decode(plain));
}

// cover, contents, then for each section a divider and its slides. The admin
// counts slides the same way to label time spent.
function flatten(pack) {
  const out = [{ kind: 'cover' }, { kind: 'contents' }];
  pack.sections.forEach((s, i) => {
    out.push({ kind: 'divider', section: s, n: i + 1 });
    s.slides.forEach((sl) => out.push({ kind: 'content', section: s, slide: sl }));
  });
  return out;
}

function chrome(onFootage) {
  const c = el('div', 'chrome');
  const m = el('img');
  m.src = onFootage ? 'assets/wordmark-invert.svg' : 'assets/wordmark.svg'; m.alt = 'SKUTOPIA';
  c.append(m, el('span', null, 'Board report · Strictly confidential'));
  return c;
}

function eyebrow(text) { return el('p', 'eyebrow', text); }

function render(item, i, total, pack, ctx) {
  const footage = item.kind === 'cover' || item.kind === 'divider';
  const s = el('section', 'slide ' + item.kind + (footage ? ' on-footage' : ''));
  s.setAttribute('aria-label', 'Slide ' + (i + 1) + ' of ' + total);
  s.append(chrome(footage));
  if (item.kind === 'cover') {
    const h = el('h1', null, 'Board report');
    if (pack.period) { h.append(el('br'), el('span', 'gw', pack.period)); }
    s.append(h);
    s.append(el('p', 'lede', 'SKUTOPIA board meeting' + (pack.meetingLabel ? ', ' + pack.meetingLabel : '') + '.'));
    // Matt (8 Dec 2026): no facts strip on the cover; the title says it.
    s.append(el('div', 'strip'));
    return s;
  }
  if (item.kind === 'contents') {
    s.append(eyebrow('Contents'));
    const h = el('h2', null, 'In this ');
    h.append(el('span', 'gw', 'report.'));
    s.append(h);
    const ol = el('ol');
    pack.sections.forEach((sec, k) => {
      const li = el('li');
      li.append(el('span', 'n', String(k + 1)), el('span', 't', sec.label),
        el('span', 'c', sec.slides.length + (sec.slides.length === 1 ? ' slide' : ' slides')));
      li.addEventListener('click', () => ctx.go(ctx.dividerIndex[k]));
      ol.append(li);
    });
    s.append(ol);
  } else if (item.kind === 'divider') {
    s.append(eyebrow('Section ' + item.n + ' of ' + pack.sections.length));
    s.append(el('h2', null, item.section.label));
    const n = item.section.slides.length;
    s.append(el('p', 'lede', n + (n === 1 ? ' slide' : ' slides')));
  } else {
    s.append(eyebrow(item.section.label));
    s.append(el('h3', null, item.slide.title));
    const body = el('div', 'body');
    // A slide that carries its numbers is drawn here, in the board room's own
    // look. Anything else, or a view this copy can't draw, shows the photograph.
    let view = null;
    if (item.slide.view && window.BoardCharts) {
      try { view = window.BoardCharts.renderView(item.slide.view); } catch (e) { view = null; }
    }
    if (view) {
      body.append(view);
      s.__draw = view.__draw;
    }
    const pics = el('div', 'pics');
    item.slide.images.forEach((im) => {
      const img = el('img', 'zoomable');
      img.src = im.src; img.alt = item.slide.title;
      // Dense cards are small at slide scale: a click opens them full screen.
      img.tabIndex = 0; img.setAttribute('role', 'button');
      img.setAttribute('aria-label', 'Enlarge ' + item.slide.title);
      img.addEventListener('click', () => ctx.zoom(im, item.slide.title));
      img.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); ctx.zoom(im, item.slide.title); } });
      // Stacked cards share the height in proportion to their own shape.
      if (item.slide.images.length > 1) img.style.flex = (im.h / im.w) + ' 1 0';
      else img.style.height = '100%';
      pics.append(img);
    });
    pics.append(el('span', 'zoom-hint', 'Click a chart to enlarge'));
    if (!view) body.append(pics);
    const note = item.slide.note;
    if (note && (note.head || (note.bullets && note.bullets.length))) {
      const n = el('div', 'note');
      n.append(el('span', 'tag', 'Commentary'));
      if (note.head) n.append(el('p', 'h', note.head));
      if (note.bullets && note.bullets.length) {
        const ul = el('ul');
        note.bullets.forEach((b) => ul.append(el('li', null, b)));
        n.append(ul);
      }
      body.append(n);
    }
    s.append(body);
  }
  return s;
}

// Full-screen view of one card. Opens fitted to the screen; "Actual size"
// (or a click on the picture) shows it at the size it was captured, to scroll
// around, centred on the point clicked.
function zoomer() {
  const box = $('zoom'), scroller = $('zoom-scroll'), img = $('zoom-img'), mode = $('zoom-mode');
  // A cached copy of an older page has no zoom box: carry on without zoom.
  if (!box) return { open() {}, close() {}, isOpen: () => false };
  let actual = false, back = null;
  const natural = () => Math.round(img.naturalWidth / Math.max(1, window.devicePixelRatio || 1));
  // Actual size only helps when it is bigger than the fitted picture.
  const fittedWidth = () => img.getBoundingClientRect().width;
  function set(on, at) {
    const fx = at ? (at.clientX - img.getBoundingClientRect().left) / img.getBoundingClientRect().width : 0.5;
    const fy = at ? (at.clientY - img.getBoundingClientRect().top) / img.getBoundingClientRect().height : 0;
    actual = on;
    box.classList.toggle('actual', on);
    img.style.width = on ? Math.max(natural(), scroller.clientWidth) + 'px' : '';
    mode.textContent = on ? 'Fit to screen' : 'Actual size';
    if (on) {
      scroller.scrollLeft = fx * img.offsetWidth - scroller.clientWidth / 2;
      scroller.scrollTop = fy * img.offsetHeight - scroller.clientHeight / 2;
    } else { scroller.scrollTop = 0; scroller.scrollLeft = 0; }
  }
  function open(im, title) {
    back = document.activeElement;
    $('zoom-title').textContent = title;
    img.alt = title; img.src = im.src;
    box.hidden = false;
    set(false);
    mode.hidden = false;
    const check = () => { mode.hidden = natural() <= fittedWidth() * 1.05; };
    if (img.complete) check(); else img.onload = check;
    $('zoom-close').focus();
  }
  function close() {
    box.hidden = true; img.removeAttribute('src');
    if (back && back.focus) back.focus();
  }
  mode.addEventListener('click', () => set(!actual));
  img.addEventListener('click', (e) => { if (!mode.hidden) set(!actual, e); });
  $('zoom-close').addEventListener('click', close);
  box.addEventListener('click', (e) => { if (e.target === scroller) close(); });
  return { open, close, isOpen: () => !box.hidden };
}

// Time on each slide, counted only while the page is on screen.
function tracker(link, visit) {
  let slide = 0, since = document.visibilityState === 'visible' ? Date.now() : 0;
  const flush = (keepalive) => {
    if (!since) return;
    const secs = Math.round((Date.now() - since) / 1000);
    since = document.visibilityState === 'visible' ? Date.now() : 0;
    if (secs < 1) return;
    fetch(FN, { method: 'POST', keepalive: !!keepalive, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'time', token: link.t, session: getSession(), visit, slide, seconds: Math.min(secs, 600) }) }).catch(() => {});
  };
  setInterval(() => flush(false), 15000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush(true);
    else since = Date.now();
  });
  addEventListener('pagehide', () => flush(true));
  return (next) => { flush(false); slide = next; };
}

async function main() {
  const link = readLink();
  if (!link) return gate('This page needs your personal link', 'Open the link you were sent by email. If you can’t find it, ask the person who sent it for a new one.');
  if (!window.crypto || !crypto.subtle) return gate('This browser can’t open the report', 'Try a current version of Safari, Chrome or Edge.');

  let opened, pack;
  try {
    for (let tries = 0; ; tries++) {
      try { opened = await call({ op: 'open', token: link.t, pack: link.p, session: getSession() }); break; }
      catch (e) {
        if (!(e.status === 401 && e.data && e.data.need === 'code') || tries > 2) throw e;
        setSession('');
        link.s = await askCode(link, e.data);
      }
    }
    const r = await fetch(opened.url);
    if (!r.ok) throw new Error('The report could not be downloaded. Try again in a minute.');
    pack = await decrypt(await r.arrayBuffer(), link.k);
  } catch (e) {
    const msg = e && e.name === 'OperationError'
      ? 'The link is incomplete or out of date. Ask the person who sent it for a new one.'
      : (e && e.message) || 'Something went wrong.';
    return gate('The report didn’t open', msg);
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(pack.meeting || '')) {
    pack.meetingLabel = new Date(pack.meeting + 'T00:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
  }
  document.title = (pack.period ? pack.period + ' – ' : '') + 'SKUTOPIA board report';
  const items = flatten(pack);
  const total = items.length;
  const dividerIndex = [];
  items.forEach((it, i) => { if (it.kind === 'divider') dividerIndex.push(i); });
  const onSlide = tracker(link, opened.visit);

  let cur = 0;
  const stage = $('stage');
  const ctx = { name: opened.name, dividerIndex, go: (i) => go(i), zoom: (im, title) => zoom.open(im, title) };
  const zoom = zoomer();
  const nodes = items.map((it, i) => render(it, i, total, pack, ctx));

  function fit() {
    const vp = $('viewport').getBoundingClientRect();
    const pad = vp.width < 700 ? 8 : 32;
    const k = Math.min((vp.width - pad * 2) / W, (vp.height - pad * 2) / H);
    stage.style.transform = 'scale(' + k + ') translate(-50%, -50%)';
  }
  function go(i) {
    i = Math.max(0, Math.min(total - 1, i));
    if (i === cur && stage.firstChild) return;
    cur = i;
    stage.replaceChildren(nodes[i]);
    // Charts measure the room they have, so they are drawn once on screen.
    if (nodes[i].__draw) { try { nodes[i].__draw(); } catch (_) {} nodes[i].__draw = null; }
    // Long commentary steps its type down until it fits its box.
    nodes[i].querySelectorAll('.note').forEach((n) => {
      if (n.__fitted) return; n.__fitted = true;
      const h = n.querySelector('.h'), lis = n.querySelectorAll('li');
      for (let px = 17; px >= 12 && n.scrollHeight > n.clientHeight + 1; px -= 0.5) {
        lis.forEach((li) => { li.style.fontSize = px + 'px'; li.style.marginBottom = Math.round(px * 0.5) + 'px'; });
        if (h) h.style.fontSize = Math.max(17, px + 4) + 'px';
      }
    });
    $('count').textContent = (i + 1) + ' / ' + total;
    $('btn-prev').disabled = i === 0;
    $('btn-next').disabled = i === total - 1;
    $('btn-next').textContent = i === 0 ? 'Start →' : 'Next →';
    $('progress').style.width = ((i + 1) / total * 100) + '%';
    document.querySelectorAll('#toc a').forEach((a) => a.setAttribute('aria-current', String(Number(a.dataset.i) === i)));
    onSlide(i);
  }

  // Contents drawer
  const toc = $('toc');
  items.forEach((it, i) => {
    if (it.kind === 'divider') toc.append(el('li', 'sec', it.section.label));
    if (it.kind !== 'content') return;
    const li = el('li'); const a = el('a', null, it.slide.title);
    a.dataset.i = i; a.tabIndex = 0;
    a.addEventListener('click', () => { go(i); $('drawer').hidden = true; });
    a.addEventListener('keydown', (e) => { if (e.key === 'Enter') a.click(); });
    li.append(a); toc.append(li);
  });

  $('btn-prev').addEventListener('click', () => go(cur - 1));
  $('btn-next').addEventListener('click', () => go(cur + 1));
  $('btn-contents').addEventListener('click', () => { $('drawer').hidden = !$('drawer').hidden; });
  $('btn-close').addEventListener('click', () => { $('drawer').hidden = true; });
  $('btn-full').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
  });
  addEventListener('keydown', (e) => {
    if (zoom.isOpen()) { if (e.key === 'Escape') zoom.close(); return; }
    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); go(cur + 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(cur - 1); }
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(total - 1);
    else if (e.key === 'Escape') $('drawer').hidden = true;
  });
  let x0 = null;
  $('viewport').addEventListener('touchstart', (e) => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  $('viewport').addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 50) go(cur + (dx < 0 ? 1 : -1));
  });
  addEventListener('resize', fit);

  $('gate').hidden = true;
  $('room').hidden = false;
  fit();
  cur = -1;
  go(0);
}

main();
