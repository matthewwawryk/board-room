'use strict';
const $ = (id) => document.getElementById(id);
let S = null;

async function api(path, body, raw) {
  const r = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-board-room': '1', ...(raw ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Failed (' + r.status + ')');
  return j;
}
const say = (id, text, err) => { const m = $(id); m.textContent = text || ''; m.className = 'msg' + (err ? ' err' : ''); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = (t) => t ? new Date(t).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '–';
const dur = (s) => !s ? '–' : s < 60 ? s + 's' : s < 3600 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h';
const packName = (p) => p.period || p.title || p.id;

async function refresh() {
  try { S = await api('/api/state'); draw(); }
  catch (e) { say('ppl-msg', e.message, true); }
}

function draw() {
  const packs = S.packs.filter((p) => p.active);
  // People
  const t = $('people');
  if (!S.members.length) { t.innerHTML = '<tr><td class="muted">No one yet.</td></tr>'; }
  else {
    t.innerHTML = '<tr><th>Name</th><th>Email</th><th>Team</th><th>Own links</th><th></th></tr>' + S.members.map((m) => `
      <tr><td><strong>${esc(m.name)}</strong> ${m.active ? '' : '<span class="tag off">Off</span>'}</td>
      <td>${esc(m.email)}</td>
      <td><button class="small" data-team="${esc(m.id)}|${m.team === 'Board' ? 'Internal' : 'Board'}" title="Switch team">${esc(m.team)}</button></td>
      <td>${!m.hasToken ? '<span class="muted">Link not on this Mac – use New link</span>' : !packs.length ? '<span class="muted">Publish a pack first</span>' :
        packs.map((p) => `<div class="row" style="gap:6px;margin-bottom:4px"><span class="muted" style="min-width:110px">${esc(packName(p))}</span>
          <button class="small" data-copy="${esc(m.id)}|${esc(p.id)}" ${m.links[p.id] ? '' : 'disabled'}>Copy link</button>
          <button class="small" data-mail="${esc(m.id)}|${esc(p.id)}" ${m.links[p.id] ? '' : 'disabled'}>Email</button></div>`).join('')}</td>
      <td><div class="actions">
        <button class="small" data-active="${esc(m.id)}|${m.active ? 0 : 1}">${m.active ? 'Turn off' : 'Turn on'}</button>
        <button class="small" data-newlink="${esc(m.id)}">New link</button>
        <button class="small danger" data-remove="${esc(m.id)}">Remove</button></div></td></tr>`).join('');
  }
  // Shared links
  $('codes-msg').textContent = S.codesOn ? 'Email codes are on: every link asks for a code the first time on each device (then 30 days).'
    : 'Email codes are off, so shared links don’t open yet and personal links open without a code. They switch on once the mail key is set.';
  $('codes-msg').className = 'msg' + (S.codesOn ? '' : ' err');
  $('teams').innerHTML = '<tr><th>Team</th><th>People</th><th>Link</th><th></th></tr>' + S.teamLinks.map((tl) => `
    <tr><td><strong>${esc(tl.team)}</strong> ${tl.made && !tl.active ? '<span class="tag off">Off</span>' : ''}</td>
    <td class="num">${tl.members}</td>
    <td>${!tl.made || !tl.onMac ? '<span class="muted">No link yet – use Make link</span>' : !packs.length ? '<span class="muted">Publish a pack first</span>' :
      packs.map((p) => `<div class="row" style="gap:6px;margin-bottom:4px"><span class="muted" style="min-width:110px">${esc(packName(p))}</span>
        <button class="small" data-tcopy="${esc(tl.team)}|${esc(p.id)}" ${tl.links[p.id] ? '' : 'disabled'}>Copy link</button></div>`).join('')}</td>
    <td><div class="actions">
      ${tl.made ? `<button class="small" data-tactive="${esc(tl.team)}|${tl.active ? 0 : 1}">${tl.active ? 'Turn off' : 'Turn on'}</button>` : ''}
      <button class="small" data-tnew="${esc(tl.team)}">${tl.made ? 'New link' : 'Make link'}</button></div></td></tr>`).join('');
  // Packs and reading
  const byVisit = {};
  for (const x of S.times) (byVisit[x.visit_id] ||= []).push(x);
  $('packs').innerHTML = !S.packs.length ? '<p class="muted">Nothing published yet.</p>' : S.packs.map((p) => {
    const rows = S.members.map((m) => {
      const vs = S.visits.filter((v) => v.pack_id === p.id && v.member_id === m.id);
      if (!vs.length) return `<tr><td>${esc(m.name)}</td><td class="muted" colspan="3">Not opened</td></tr>`;
      const per = {};
      vs.forEach((v) => (byVisit[v.id] || []).forEach((x) => { per[x.slide] = (per[x.slide] || 0) + x.seconds; }));
      const total = Object.values(per).reduce((a, b) => a + b, 0);
      const top = Object.entries(per).sort((a, b) => b[1] - a[1]);
      return `<tr><td>${esc(m.name)}</td><td class="num">${vs.length}</td><td>${when(vs[0].opened_at)}</td>
        <td class="num">${dur(total)}${top.length ? `<details><summary>By slide</summary><ul class="slides">${top.map(([i, s]) =>
          `<li><span>${esc(p.titles[i] || 'Slide ' + (Number(i) + 1))}</span><span class="num">${dur(s)}</span></li>`).join('')}</ul></details>` : ''}</td></tr>`;
    }).join('');
    return `<div style="margin-bottom:32px">
      <div class="row" style="justify-content:space-between"><div><strong>${esc(packName(p))}</strong>
        <span class="muted"> · published ${when(p.created_at)} · ${(p.bytes / 1048576).toFixed(1)} MB</span>
        ${p.active ? '' : '<span class="tag off">Offline</span>'} ${p.hasKey ? '' : '<span class="tag off">Key not on this Mac</span>'}</div>
        <button class="small" data-pack="${esc(p.id)}|${p.active ? 0 : 1}">${p.active ? 'Take offline' : 'Put back online'}</button></div>
      <table style="margin-top:8px"><tr><th>Person</th><th>Visits</th><th>Last opened</th><th>Time</th></tr>${rows || '<tr><td class="muted" colspan="4">No people yet.</td></tr>'}</table></div>`;
  }).join('');
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  try {
    if (b.dataset.copy) {
      const [m, p] = b.dataset.copy.split('|');
      await navigator.clipboard.writeText(S.members.find((x) => x.id === m).links[p]);
      b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy link'; }, 1500);
    } else if (b.dataset.mail) {
      const [mid, pid] = b.dataset.mail.split('|');
      const m = S.members.find((x) => x.id === mid), p = S.packs.find((x) => x.id === pid);
      const first = m.name.split(' ')[0];
      const subj = 'SKUTOPIA board report – ' + packName(p);
      const body = `Hi ${first},\n\nHere’s the board report for ${packName(p)}:\n\n${m.links[pid]}\n\nThe link is personal to you, so please don’t forward it.\n\nThanks,\nMatt`;
      location.href = 'mailto:' + encodeURIComponent(m.email) + '?subject=' + encodeURIComponent(subj) + '&body=' + encodeURIComponent(body);
    } else if (b.dataset.tcopy) {
      const [team, p] = b.dataset.tcopy.split('|');
      await navigator.clipboard.writeText(S.teamLinks.find((x) => x.team === team).links[p]);
      b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy link'; }, 1500);
    } else if (b.dataset.tnew) {
      const tl = S.teamLinks.find((x) => x.team === b.dataset.tnew);
      if (tl.made && !confirm('Replace the ' + tl.team + ' link? The one already sent stops working.')) return;
      await api('/api/teams/new-link', { team: tl.team }); await refresh();
      say('team-msg', tl.team + ' link ready. Copy it below.');
    } else if (b.dataset.tactive) {
      const [team, on] = b.dataset.tactive.split('|');
      await api('/api/teams/active', { team, active: on === '1' }); await refresh();
    } else if (b.dataset.team) {
      const [id, team] = b.dataset.team.split('|');
      await api('/api/members/team', { id, team }); await refresh();
    } else if (b.dataset.active) {
      const [id, on] = b.dataset.active.split('|');
      await api('/api/members/active', { id, active: on === '1' }); await refresh();
    } else if (b.dataset.newlink) {
      if (!confirm('Replace this person’s link? Links already sent to them stop working.')) return;
      await api('/api/members/new-link', { id: b.dataset.newlink }); await refresh();
      say('ppl-msg', 'New link made. Send it to them again.');
    } else if (b.dataset.remove) {
      if (!confirm('Remove this person and their reading history? This can’t be undone.')) return;
      await api('/api/members/remove', { id: b.dataset.remove }); await refresh();
    } else if (b.dataset.pack) {
      const [id, on] = b.dataset.pack.split('|');
      await api('/api/packs/active', { id, active: on === '1' }); await refresh();
    } else if (b.id === 'pick') { $('file').click(); }
  } catch (err) { say('ppl-msg', err.message, true); }
});

$('add').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/members', { name: $('name').value, email: $('email').value, team: $('team').value });
    $('name').value = ''; $('email').value = '';
    say('ppl-msg', 'Added.'); await refresh();
  } catch (err) { say('ppl-msg', err.message, true); }
});

async function publish(file) {
  say('pub-msg', 'Encrypting and uploading ' + file.name + '…');
  try {
    const r = await api('/api/publish' + ($('newkey').checked ? '?newKey=1' : ''), await file.text(), true);
    say('pub-msg', `Published ${r.slides} slides (${(r.bytes / 1048576).toFixed(1)} MB). ${r.keptKey ? 'Links already sent show the new version.' : 'Send people their links below.'}`);
    $('newkey').checked = false;
    await refresh();
  } catch (err) { say('pub-msg', err.message, true); }
}
$('file').addEventListener('change', () => { if ($('file').files[0]) publish($('file').files[0]); });
const drop = $('drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) publish(e.dataTransfer.files[0]); });

refresh();
