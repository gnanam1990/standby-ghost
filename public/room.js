import { api } from '/api.js';
import { cell, chip, emptyItem, keepFocus, laneTag, rowItem, takeChip } from '/cue.js';

const $ = (id) => document.getElementById(id);
const roomId = new URLSearchParams(location.search).get('room');
const session = localStorage.getItem(`sg-session:${roomId}`);
const origin = location.origin;
let ownerToken = sessionStorage.getItem(`room-owner:${roomId}`) || null;

let lastRosterJson = '';

async function refresh() {
  const { ok, data } = await api('GET', `/api/rooms/${roomId}`, null, session ?? sessionStorage.getItem(`room-owner:${roomId}`));
  if (!ok) {
    $('room-sub').textContent = `Room unavailable: ${data?.message ?? 'error'}`;
    return;
  }
  $('room-sub').textContent = `${data.room.name} · revision R${data.scriptRevision.seq} "${data.scriptRevision.title}"`;

  $('me-line').textContent = data.me
    ? `${data.me.name} — ${data.me.role} (generation ${data.me.generation})`
    : 'Not joined on this browser. Use an invitation link to take a seat.';

  const rosterJson = JSON.stringify(data.roster);
  if (rosterJson !== lastRosterJson) {
    lastRosterJson = rosterJson;
    renderRoster(data.roster);
  }
  renderTakes(data.takes);

  const isOwner = !!ownerToken;
  $('invite-panel').hidden = !isOwner;
  document.querySelectorAll('.owner-only').forEach((el) => {
    el.hidden = !isOwner;
  });
  $('take-start').hidden = !(data.me?.role === 'caller');
}

function renderRoster(roster) {
  const tbody = document.querySelector('#roster-table tbody');
  tbody.replaceChildren();
  for (const m of roster.members) {
    const tr = document.createElement('tr');
    tr.append(
      cell(m.name),
      cell(laneTag(m.role)),
      cell(m.generation, '', 'num'),
      cell(chip(m.status === 'active' ? 'go' : 'unknown', m.status)),
    );
    const act = document.createElement('td');
    act.className = 'owner-only';
    act.hidden = !ownerToken;
    if (m.status === 'active' && ownerToken) {
      const btn = document.createElement('button');
      btn.className = 'danger';
      btn.textContent = `Revoke ${m.role}`;
      btn.addEventListener('click', async () => {
        await api('POST', `/api/rooms/${roomId}/members/${m.id}/revoke`, {}, ownerToken);
        await refresh();
      });
      act.append(btn);
    }
    tr.append(act);
    tbody.append(tr);
  }
  const list = $('invite-list');
  list.replaceChildren();
  for (const inv of roster.openInvitations) {
    list.append(rowItem({
      lead: [laneTag(inv.role)],
      title: `for ${inv.name ?? 'anyone'}`,
      meta: `expires ${inv.expiresAt}`,
    }));
  }
  if (!roster.openInvitations.length) list.append(emptyItem('None.'));
}

function renderTakes(takes) {
  const list = $('take-list');
  keepFocus(list, () => buildTakes(list, takes));
}

function buildTakes(list, takes) {
  list.replaceChildren();
  for (const t of takes) {
    localStorage.setItem(`sg-take-room:${t.id}`, roomId);
    const role = JSON.parse(localStorage.getItem(`sg-member:${roomId}`) ?? 'null')?.role;
    const open = document.createElement('a');
    if (role === 'caller') {
      open.href = `/caller.html?take=${encodeURIComponent(t.id)}`;
      open.textContent = 'Open caller console';
    } else {
      open.href = `/desk.html?take=${encodeURIComponent(t.id)}`;
      open.textContent = 'Open desk';
    }
    const review = document.createElement('a');
    review.href = `/review.html?take=${encodeURIComponent(t.id)}`;
    review.textContent = 'Review replay';
    open.dataset.key = `open:${t.id}`;
    review.dataset.key = `review:${t.id}`;
    list.append(rowItem({
      lead: [takeChip(t.status)],
      title: `Take ${t.id.slice(-6)}`,
      meta: `epoch ${t.epoch} · seq ${t.nextSeq - 1}`,
      actions: [open, review],
    }));
  }
  if (!takes.length) list.append(emptyItem('No takes yet.'));
}

$('inv-create').addEventListener('click', async () => {
  const { ok, data } = await api('POST', `/api/rooms/${roomId}/invitations`, {
    role: $('inv-role').value,
    name: $('inv-name').value.trim(),
    ttlMinutes: Number($('inv-ttl').value) || 60,
  }, ownerToken);
  if (!ok) {
    $('inv-status').textContent = data?.message ?? 'Failed.';
    return;
  }
  const url = `${origin}${data.joinUrl}`;
  await navigator.clipboard?.writeText(url).catch(() => {});
  $('inv-status').textContent = `${data.invitation.role} link (expires ${data.invitation.expiresAt}): ${url}`;
  await refresh();
});

$('take-start').addEventListener('click', async () => {
  const { ok, data } = await api('POST', `/api/rooms/${roomId}/takes`, {}, session);
  $('take-status').textContent = ok
    ? `Take ${data.take.id.slice(-6)} started at epoch ${data.take.epoch}.`
    : data?.message ?? 'Could not start take.';
  await refresh();
});

await refresh();
setInterval(refresh, 2000);
