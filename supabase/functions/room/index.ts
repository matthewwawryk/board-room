// The board room's only server code. Everything in the database is behind row
// level security with no policies, so this function (service role) is the one
// way in. It never sees a pack's contents in the clear: packs are encrypted on
// the admin's Mac and the key travels only in the link's #fragment.
//
//   Viewer  POST {op:'open', token, pack}            → short-lived download URL
//           POST {op:'time', token, visit, slide, seconds}
//   Admin   POST {op:'admin', secret, action, ...}   (secret checked against a hash)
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

async function memberFor(token: unknown) {
  if (!isToken(token)) return null;
  const { data } = await db.from('members').select('id, name, active').eq('token_hash', await sha256(token)).maybeSingle();
  return data && data.active ? data : null;
}

function device(ua: string) {
  if (/iPad|Tablet/i.test(ua)) return 'tablet';
  if (/Mobi|iPhone|Android/i.test(ua)) return 'phone';
  return 'computer';
}

async function viewerOpen(body: any, ua: string) {
  const m = await memberFor(body.token);
  if (!m || !isId(body.pack)) return [403, { error: 'This link isn’t available. Ask the person who sent it for a new one.' }] as const;
  const { data: p } = await db.from('packs').select('id, title, period, object_path, active').eq('id', body.pack).maybeSingle();
  if (!p || !p.active) return [403, { error: 'This link isn’t available. Ask the person who sent it for a new one.' }] as const;
  const { data: v, error: ve } = await db.from('visits').insert({ member_id: m.id, pack_id: p.id, device: device(ua) }).select('id').single();
  if (ve) throw ve;
  const { data: s, error: se } = await db.storage.from('packs').createSignedUrl(p.object_path, 120);
  if (se) throw se;
  return [200, { url: s.signedUrl, title: p.title, period: p.period, visit: v.id, name: m.name }] as const;
}

async function viewerTime(body: any) {
  const m = await memberFor(body.token);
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
        db.from('members').select('id, name, email, active, created_at').order('created_at'),
        db.from('visits').select('id, member_id, pack_id, opened_at, last_seen, device').order('opened_at', { ascending: false }).limit(2000),
        db.from('slide_time').select('visit_id, slide, seconds').limit(20000),
      ]);
      for (const r of [packs, members, visits, times]) if (r.error) throw r.error;
      return [200, { packs: packs.data, members: members.data, visits: visits.data, times: times.data }] as const;
    }
    case 'add_member': {
      const name = String(body.name ?? '').trim().slice(0, 120);
      const email = String(body.email ?? '').trim().toLowerCase();
      if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !/^[0-9a-f]{64}$/.test(body.token_hash)) return [400, { error: 'Name, email and token are needed' }] as const;
      const { data, error } = await db.from('members').insert({ name, email, token_hash: body.token_hash }).select('id').single();
      if (error) return [400, { error: error.code === '23505' ? 'That email is already on the list' : error.message }] as const;
      return [200, data] as const;
    }
    case 'set_member': {
      if (!isUuid(body.id)) return [400, { error: 'bad id' }] as const;
      const patch: Record<string, unknown> = {};
      if (typeof body.active === 'boolean') patch.active = body.active;
      if (typeof body.token_hash === 'string' && /^[0-9a-f]{64}$/.test(body.token_hash)) patch.token_hash = body.token_hash;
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
      : body.op === 'time' ? await viewerTime(body)
      : body.op === 'admin' ? await admin(body)
      : ([400, { error: 'unknown op' }] as const);
    return new Response(JSON.stringify(out), { status, headers: h });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ error: 'Something went wrong. Try again in a minute.' }), { status: 500, headers: h });
  }
});
