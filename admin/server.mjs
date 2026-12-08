// Board room admin. Runs only on Matt's Mac:  npm run admin  → http://localhost:4317
//
// Holds the things that must never leave this machine, in ~/.board-room/config.json
// (mode 600): the admin secret, each pack's decryption key, and each reader's
// personal token. Supabase stores only hashes of the tokens and the encrypted packs.
//
// Publishing encrypts a pack here (AES-256-GCM) before it's uploaded, so the
// file Supabase holds is unreadable without the key in the link.
import http from 'node:http';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { randomBytes, createHash, createCipheriv } from 'node:crypto';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 4317;
const CONFIG = join(homedir(), '.board-room', 'config.json');
const HERE = dirname(fileURLToPath(import.meta.url));

const load = () => JSON.parse(readFileSync(CONFIG, 'utf8'));
function save(c) {
  writeFileSync(CONFIG + '.tmp', JSON.stringify(c, null, 2), { mode: 0o600 });
  renameSync(CONFIG + '.tmp', CONFIG);
}
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

async function room(action, extra = {}) {
  const c = load();
  const r = await fetch(c.functionUrl, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op: 'admin', secret: c.adminSecret, action, ...extra }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `room ${action} failed (${r.status})`);
  return j;
}

// Same order as the viewer: cover, contents, then a divider and the slides of each section.
function slideTitles(pack) {
  const t = ['Cover', 'Contents'];
  for (const s of pack.sections) {
    t.push('— ' + s.label);
    for (const sl of s.slides) t.push(sl.title);
  }
  return t;
}

function encrypt(buf, key) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  return Buffer.concat([iv, c.update(buf), c.final(), c.getAuthTag()]);
}

const packId = (meeting) => 'board-' + String(meeting).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);

export async function publish(raw, { newKey = false } = {}) {
  const pack = JSON.parse(raw);
  if (pack.format !== 'skutopia-board-room/1' || !Array.isArray(pack.sections)) throw new Error('That isn’t a board room file. Use “Build the board room file” on the board pack’s Export tab.');
  const id = packId(pack.meeting);
  const c = load();
  c.packs ||= {};
  const prior = c.packs[id];
  const key = prior && !newKey ? Buffer.from(prior.key, 'base64url') : randomBytes(32);
  const body = encrypt(Buffer.from(raw), key);
  const { path, upload } = await room('new_pack', { id });
  const up = await fetch(upload, { method: 'PUT', headers: { 'content-type': 'application/octet-stream', 'x-upsert': 'true' }, body });
  if (!up.ok) throw new Error('Upload failed: ' + up.status + ' ' + (await up.text()).slice(0, 200));
  await room('commit_pack', { id, path, title: pack.title, period: pack.period, bytes: body.length });
  c.packs[id] = { key: key.toString('base64url'), period: pack.period, meeting: pack.meeting, titles: slideTitles(pack), publishedAt: new Date().toISOString() };
  save(c);
  return { id, bytes: body.length, slides: c.packs[id].titles.length, keptKey: !!(prior && !newKey) };
}

function linkFor(c, packIdV, memberId, team) {
  const k = c.packs?.[packIdV]?.key, t = team ? c.teams?.[team] : c.members?.[memberId];
  if (!k || !t) return null;
  return `${c.viewerUrl}#p=${encodeURIComponent(packIdV)}&k=${k}&t=${t}`;
}

async function state() {
  const s = await room('state');
  const c = load();
  for (const p of s.packs) {
    p.hasKey = !!c.packs?.[p.id]?.key;
    p.titles = c.packs?.[p.id]?.titles || [];
    p.meeting = c.packs?.[p.id]?.meeting || null;
  }
  for (const m of s.members) {
    m.hasToken = !!c.members?.[m.id];
    m.links = Object.fromEntries(s.packs.map((p) => [p.id, linkFor(c, p.id, m.id)]));
  }
  // One shared link per team (Board, Internal); it needs email codes to open.
  s.teamLinks = ['Board', 'Internal'].map((team) => {
    const row = (s.teams || []).find((t) => t.team === team);
    return { team, made: !!row, active: row ? row.active : false, onMac: !!c.teams?.[team],
      members: s.members.filter((m) => m.team === team && m.active).length,
      links: Object.fromEntries(s.packs.map((p) => [p.id, linkFor(c, p.id, null, team)])) };
  });
  return s;
}

async function readBody(req, limit = 200 * 1024 * 1024) {
  const chunks = []; let n = 0;
  for await (const ch of req) { n += ch.length; if (n > limit) throw new Error('File too large'); chunks.push(ch); }
  return Buffer.concat(chunks);
}

const routes = {
  'GET /api/state': () => state(),
  'POST /api/members': async (b) => {
    const token = newToken();
    const { id } = await room('add_member', { name: b.name, email: b.email, team: b.team, token_hash: sha256(token) });
    const c = load(); c.members ||= {}; c.members[id] = token; save(c);
    return { id };
  },
  'POST /api/members/active': (b) => room('set_member', { id: b.id, active: !!b.active }),
  'POST /api/members/new-link': async (b) => {
    const token = newToken();
    await room('set_member', { id: b.id, token_hash: sha256(token) });
    const c = load(); c.members ||= {}; c.members[b.id] = token; save(c);
    return { ok: true };
  },
  'POST /api/members/remove': async (b) => {
    await room('remove_member', { id: b.id });
    const c = load(); if (c.members) delete c.members[b.id]; save(c);
    return { ok: true };
  },
  'POST /api/members/team': (b) => room('set_member', { id: b.id, team: b.team }),
  'POST /api/teams/new-link': async (b) => {
    if (b.team !== 'Board' && b.team !== 'Internal') throw new Error('bad team');
    const token = newToken();
    await room('team_link', { team: b.team, token_hash: sha256(token), active: true });
    const c = load(); c.teams ||= {}; c.teams[b.team] = token; save(c);
    return { ok: true };
  },
  'POST /api/teams/active': (b) => room('team_link', { team: b.team, active: !!b.active }),
  'POST /api/packs/active': (b) => room('set_pack', { id: b.id, active: !!b.active }),
};

const server = http.createServer(async (req, res) => {
  const send = (status, body, type = 'application/json') => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-frame-options': 'DENY',
      'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:" });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  try {
    // Only this machine, and only this page: other websites open in the same
    // browser can't call the API (they can't set the header or match the host).
    const host = req.headers.host || '';
    if (!/^(localhost|127\.0\.0\.1):4317$/.test(host)) return send(403, { error: 'wrong host' });
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) return send(200, readFileSync(join(HERE, 'index.html')), 'text/html; charset=utf-8');
    if (req.method === 'GET' && url.pathname === '/admin.js') return send(200, readFileSync(join(HERE, 'admin.js')), 'text/javascript; charset=utf-8');
    if (req.method === 'GET' && url.pathname === '/wordmark.svg') return send(200, readFileSync(join(HERE, '..', 'docs', 'assets', 'wordmark.svg')), 'image/svg+xml');
    if (!url.pathname.startsWith('/api/')) return send(404, { error: 'not found' });
    if (req.headers['x-board-room'] !== '1') return send(403, { error: 'missing header' });
    if (req.method === 'POST' && url.pathname === '/api/publish') {
      const raw = await readBody(req);
      return send(200, await publish(raw.toString('utf8'), { newKey: url.searchParams.get('newKey') === '1' }));
    }
    const fn = routes[`${req.method} ${url.pathname}`];
    if (!fn) return send(404, { error: 'not found' });
    const b = req.method === 'POST' ? JSON.parse((await readBody(req, 1e5)).toString('utf8') || '{}') : {};
    send(200, await fn(b));
  } catch (e) {
    send(400, { error: e.message || String(e) });
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(PORT, '127.0.0.1', () => console.log(`Board room admin: http://localhost:${PORT}`));
}
