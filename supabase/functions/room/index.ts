// The board room's only server code. Everything in the database is behind row
// level security with no policies, so this function (service role) is the one
// way in. It never sees a pack's contents in the clear: packs are encrypted on
// the admin's Mac and the key travels only in the link's #fragment.
//
//   Viewer  POST {op:'open', token, pack, session?}   → short-lived download URL
//           POST {op:'send', token, pack, email?}      → emails a one-time code
//           POST {op:'verify', token, pack, email?, code} → session for this device
//           POST {op:'time', token, session?, visit, slide, seconds}
//   Admin   POST {op:'admin', secret, action, ...}   (secret checked against a hash)
//
// A link's token is either a person's own token or a team link (Board,
// Internal). With email codes on (RESEND_API_KEY set), every link opens only on
// a device that has passed a code sent to the reader's email; a team link takes
// any active member of that team. With codes off, personal links open as before
// and team links don't open at all.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

const ORIGINS = ['https://matthewwawryk.github.io', 'http://localhost:4317', 'http://127.0.0.1:4317'];

function cors(req: Request) {
  const o = req.headers.get('origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
    'Vary': 'Origin',
  };
}

async function sha256(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function eq(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

const isToken = (t: unknown): t is string => typeof t === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(t);
const isId = (t: unknown): t is string => typeof t === 'string' && /^[a-z0-9-]{3,64}$/.test(t);
const isUuid = (t: unknown): t is string => typeof t === 'string' && /^[0-9a-f-]{36}$/.test(t);

const RESEND = Deno.env.get('RESEND_API_KEY') ?? '';
const MAIL_FROM = Deno.env.get('MAIL_FROM') ?? 'SKUTOPIA Board <onboarding@resend.dev>';
const CODES_ON = !!RESEND;
const NO_LINK = 'This link isn’t available. Ask the person who sent it for a new one.';
const SESSION_DAYS = 30, CODE_MINUTES = 10, CODE_TRIES = 5, CODES_PER_HOUR = 5;

type Member = { id: string; name: string; email: string; team: string; active: boolean };
type Link = { kind: 'member'; member: Member } | { kind: 'team'; team: string };

async function linkFor(token: unknown): Promise<Link | null> {
  if (!isToken(token)) return null;
  const h = await sha256(token);
  const { data: m } = await db.from('members').select('id, name, email, team, active').eq('token_hash', h).maybeSingle();
  if (m) return m.active ? { kind: 'member', member: m } : null;
  const { data: t } = await db.from('team_links').select('team, active').eq('token_hash', h).maybeSingle();
  return t && t.active ? { kind: 'team', team: t.team } : null;
}

async function sessionMember(session: unknown) {
  if (!isToken(session)) return null;
  const { data: s } = await db.from('sessions').select('member_id, expires_at').eq('token_hash', await sha256(session)).maybeSingle();
  if (!s || new Date(s.expires_at) < new Date()) return null;
  const { data: m } = await db.from('members').select('id, name, email, team, active').eq('id', s.member_id).maybeSingle();
  return m && m.active ? m as Member : null;
}

const fits = (link: Link, m: Member) => link.kind === 'member' ? m.id === link.member.id : m.team === link.team;

function mask(email: string) {
  const [u, d] = email.split('@');
  return u.slice(0, 1) + '•••@' + d;
}

// Who is reading: the person this link and device are good for, or why not.
async function reader(body: any): Promise<{ m?: Member; status?: number; out?: Record<string, unknown> }> {
  const link = await linkFor(body.token);
  if (!link) return { status: 403, out: { error: NO_LINK } };
  if (!CODES_ON) return link.kind === 'member' ? { m: link.member } : { status: 403, out: { error: NO_LINK } };
  const m = await sessionMember(body.session);
  if (m && fits(link, m)) return { m };
  return { status: 401, out: { need: 'code', shared: link.kind === 'team', hint: link.kind === 'member' ? mask(link.member.email) : null } };
}

// The person a code is for: the link's own person, or the team member with this email.
async function codeMember(body: any) {
  const link = await linkFor(body.token);
  if (!link || !CODES_ON) return { link };
  if (link.kind === 'member') return { link, m: link.member };
  const email = String(body.email ?? '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { link, bad: true };
  const { data: m } = await db.from('members').select('id, name, email, team, active').eq('email', email).maybeSingle();
  return { link, m: m && m.active && m.team === link.team ? m as Member : undefined };
}

async function sendCode(body: any) {
  const { link, m, bad } = await codeMember(body);
  if (!link || !CODES_ON) return [403, { error: NO_LINK }] as const;
  if (bad) return [400, { error: 'Enter your email address.' }] as const;
  // An email that isn't on the list gets the same answer, so the list can't be guessed.
  if (!m) return [200, { ok: true }] as const;
  const hourAgo = new Date(Date.now() - 3600e3).toISOString();
  const { count } = await db.from('codes').select('id', { count: 'exact', head: true }).eq('member_id', m.id).gte('created_at', hourAgo);
  if ((count ?? 0) >= CODES_PER_HOUR) return [429, { error: 'Too many codes sent. Try again in an hour.' }] as const;
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, '0');
  const { error } = await db.from('codes').insert({ member_id: m.id, code_hash: await sha256(m.id + ':' + code),
    expires_at: new Date(Date.now() + CODE_MINUTES * 60e3).toISOString() });
  if (error) throw error;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: 'Bearer ' + RESEND, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: MAIL_FROM, to: [m.email], subject: `${code} is your SKUTOPIA board report code`,
      text: `Your code for the SKUTOPIA board report is ${code}.\n\nIt works for ${CODE_MINUTES} minutes. If you didn’t ask for it, you can ignore this email.`,
      html: `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1f1d2b"><p>Your code for the SKUTOPIA board report is</p>`
        + `<p style="font-size:30px;font-weight:700;letter-spacing:6px;margin:8px 0 16px">${code}</p>`
        + `<p style="color:#6b6a75">It works for ${CODE_MINUTES} minutes. If you didn’t ask for it, you can ignore this email.</p></div>`,
    }),
  });
  if (!r.ok) { console.error('resend', r.status, await r.text()); return [502, { error: 'The code couldn’t be sent. Try again in a minute.' }] as const; }
  return [200, { ok: true }] as const;
}

async function verifyCode(body: any) {
  const { link, m, bad } = await codeMember(body);
  if (!link || !CODES_ON) return [403, { error: NO_LINK }] as const;
  const wrong = [400, { error: 'That code isn’t right. Check it, or send a new one.' }] as const;
  if (bad || !m || typeof body.code !== 'string' || !/^\d{6}$/.test(body.code.trim())) return wrong;
  const { data: c } = await db.from('codes').select('id, code_hash, expires_at, attempts, used').eq('member_id', m.id)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (!c || c.used || new Date(c.expires_at) < new Date()) return [400, { error: 'That code has expired. Send a new one.' }] as const;
  if (c.attempts >= CODE_TRIES) return [400, { error: 'Too many tries. Send a new code.' }] as const;
  await db.from('codes').update({ attempts: c.attempts + 1 }).eq('id', c.id);
  if (!eq(await sha256(m.id + ':' + body.code.trim()), c.code_hash)) return wrong;
  await db.from('codes').update({ used: true }).eq('id', c.id);
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const session = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const { error } = await db.from('sessions').insert({ member_id: m.id, token_hash: await sha256(session),
    expires_at: new Date(Date.now() + SESSION_DAYS * 864e5).toISOString() });
  if (error) throw error;
  return [200, { session }] as const;
}

function device(ua: string) {
  if (/iPad|Tablet/i.test(ua)) return 'tablet';
  if (/Mobi|iPhone|Android/i.test(ua)) return 'phone';
  return 'computer';
}

async function viewerOpen(body: any, ua: string) {
  const r = await reader(body);
  if (!r.m) return [r.status!, r.out!] as const;
  const m = r.m;
  if (!isId(body.pack)) return [403, { error: NO_LINK }] as const;
  const { data: p } = await db.from('packs').select('id, title, period, object_path, active').eq('id', body.pack).maybeSingle();
  if (!p || !p.active) return [403, { error: NO_LINK }] as const;
  const { data: v, error: ve } = await db.from('visits').insert({ member_id: m.id, pack_id: p.id, device: device(ua) }).select('id').single();
  if (ve) throw ve;
  const { data: s, error: se } = await db.storage.from('packs').createSignedUrl(p.object_path, 120);
  if (se) throw se;
  return [200, { url: s.signedUrl, title: p.title, period: p.period, visit: v.id, name: m.name }] as const;
}

async function viewerTime(body: any) {
  const { m } = await reader(body);
  if (!m || !isUuid(body.visit)) return [403, { error: 'no' }] as const;
  const slide = Number(body.slide), seconds = Math.round(Number(body.seconds));
  if (!Number.isInteger(slide) || slide < 0 || slide > 999 || !(seconds > 0)) return [400, { error: 'bad' }] as const;
  const { data: v } = await db.from('visits').select('member_id').eq('id', body.visit).maybeSingle();
  if (!v || v.member_id !== m.id) return [403, { error: 'no' }] as const;
  const { error } = await db.rpc('add_slide_time', { p_visit: body.visit, p_slide: slide, p_seconds: seconds });
  if (error) throw error;
  return [200, { ok: true }] as const;
}

async function admin(body: any) {
  const { data: row } = await db.from('admin_secret').select('hash').eq('id', 1).maybeSingle();
  if (!row || typeof body.secret !== 'string' || !eq(await sha256(body.secret), row.hash)) {
    await new Promise((r) => setTimeout(r, 800));
    return [403, { error: 'Wrong admin secret' }] as const;
  }
  switch (body.action) {
    case 'state': {
      const [packs, members, visits, times] = await Promise.all([
        db.from('packs').select('id, title, period, active, bytes, created_at').order('created_at', { ascending: false }),
        db.from('members').select('id, name, email, team, active, created_at').order('created_at'),
        db.from('visits').select('id, member_id, pack_id, opened_at, last_seen, device').order('opened_at', { ascending: false }).limit(2000),
        db.from('slide_time').select('visit_id, slide, seconds').limit(20000),
      ]);
      for (const r of [packs, members, visits, times]) if (r.error) throw r.error;
      const { data: teams } = await db.from('team_links').select('team, active, created_at');
      return [200, { packs: packs.data, members: members.data, visits: visits.data, times: times.data, teams: teams ?? [], codesOn: CODES_ON }] as const;
    }
    case 'add_member': {
      const name = String(body.name ?? '').trim().slice(0, 120);
      const email = String(body.email ?? '').trim().toLowerCase();
      if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !/^[0-9a-f]{64}$/.test(body.token_hash)) return [400, { error: 'Name, email and token are needed' }] as const;
      const team = body.team === 'Internal' ? 'Internal' : 'Board';
      const { data, error } = await db.from('members').insert({ name, email, team, token_hash: body.token_hash }).select('id').single();
      if (error) return [400, { error: error.code === '23505' ? 'That email is already on the list' : error.message }] as const;
      return [200, data] as const;
    }
    case 'set_member': {
      if (!isUuid(body.id)) return [400, { error: 'bad id' }] as const;
      const patch: Record<string, unknown> = {};
      if (typeof body.active === 'boolean') patch.active = body.active;
      if (typeof body.token_hash === 'string' && /^[0-9a-f]{64}$/.test(body.token_hash)) patch.token_hash = body.token_hash;
      if (body.team === 'Board' || body.team === 'Internal') patch.team = body.team;
      // Turning someone off or giving them a new link also signs out their devices.
      if (patch.active === false || patch.token_hash) await db.from('sessions').delete().eq('member_id', body.id);
      const { error } = await db.from('members').update(patch).eq('id', body.id);
      if (error) throw error;
      return [200, { ok: true }] as const;
    }
    case 'remove_member': {
      if (!isUuid(body.id)) return [400, { error: 'bad id' }] as const;
      const { error } = await db.from('members').delete().eq('id', body.id);
      if (error) throw error;
      return [200, { ok: true }] as const;
    }
    case 'team_link': {
      if (body.team !== 'Board' && body.team !== 'Internal') return [400, { error: 'bad team' }] as const;
      const patch: Record<string, unknown> = { team: body.team };
      if (typeof body.token_hash === 'string' && /^[0-9a-f]{64}$/.test(body.token_hash)) patch.token_hash = body.token_hash;
      if (typeof body.active === 'boolean') patch.active = body.active;
      const { error } = patch.token_hash
        ? await db.from('team_links').upsert(patch)
        : await db.from('team_links').update(patch).eq('team', body.team);
      if (error) throw error;
      return [200, { ok: true }] as const;
    }
    case 'new_pack': {
      if (!isId(body.id)) return [400, { error: 'Pack id must be lower-case letters, numbers and dashes' }] as const;
      const path = `${body.id}/${crypto.randomUUID()}.bin`;
      const { data: up, error: ue } = await db.storage.from('packs').createSignedUploadUrl(path);
      if (ue) throw ue;
      return [200, { path, upload: up.signedUrl }] as const;
    }
    case 'commit_pack': {
      if (!isId(body.id) || typeof body.path !== 'string' || !body.path.startsWith(body.id + '/')) return [400, { error: 'bad pack' }] as const;
      const { data: old } = await db.from('packs').select('object_path').eq('id', body.id).maybeSingle();
      const { error } = await db.from('packs').upsert({
        id: body.id, title: String(body.title ?? body.id).slice(0, 200), period: body.period ? String(body.period).slice(0, 100) : null,
        object_path: body.path, bytes: Number(body.bytes) || null, active: true,
      });
      if (error) throw error;
      if (old && old.object_path !== body.path) await db.storage.from('packs').remove([old.object_path]);
      return [200, { ok: true }] as const;
    }
    case 'set_pack': {
      if (!isId(body.id) || typeof body.active !== 'boolean') return [400, { error: 'bad pack' }] as const;
      const { error } = await db.from('packs').update({ active: body.active }).eq('id', body.id);
      if (error) throw error;
      return [200, { ok: true }] as const;
    }
    default:
      return [400, { error: 'unknown action' }] as const;
  }
}

Deno.serve(async (req) => {
  const h = { ...cors(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });
  if (req.method !== 'POST') return new Response('{"error":"POST only"}', { status: 405, headers: h });
  try {
    const body = await req.json();
    const ua = req.headers.get('user-agent') ?? '';
    const [status, out] =
      body.op === 'open' ? await viewerOpen(body, ua)
      : body.op === 'send' ? await sendCode(body)
      : body.op === 'verify' ? await verifyCode(body)
      : body.op === 'time' ? await viewerTime(body)
      : body.op === 'admin' ? await admin(body)
      : ([400, { error: 'unknown op' }] as const);
    return new Response(JSON.stringify(out), { status, headers: h });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ error: 'Something went wrong. Try again in a minute.' }), { status: 500, headers: h });
  }
});
