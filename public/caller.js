import { api } from '/api.js';

const $ = (id) => document.getElementById(id);
const takeId = new URLSearchParams(location.search).get('take');
let session = null;
let snapshot = null;
let lastSeq = 0;

import { sessionForTake } from '/api.js';
import { cell, chip, cueChip, keepFocus, laneTag, marginCell } from '/cue.js';

async function init() {
  const found = await sessionForTake(takeId);
  if (!found) {
    $('take-sub').textContent = 'Take unavailable or credentials required.';
    return;
  }
  session = found.session;
  if (!session) {
    $('take-sub').textContent = 'Join this room from an invitation link first.';
    return;
  }
  $('take-sub').textContent = `Take ${takeId.slice(-6)} · room ${found.take.roomId.slice(-6)}`;
  await refresh();
  setInterval(refresh, 1500);
}

async function refresh() {
  const { ok, data } = await api('GET', `/api/takes/${takeId}/snapshot`, null, session);
  if (!ok) {
    $('action-status').textContent = data?.message ?? 'Snapshot failed';
    return;
  }
  snapshot = data;
  lastSeq = data.take.nextSeq;
  renderCues();
  renderHeld();
  await renderLog();
}

async function send(kind, cueId, payload = {}) {
  const body = {
    commandId: crypto.randomUUID(),
    epoch: snapshot.take.epoch,
    expectedSeq: lastSeq,
    kind,
    payload,
  };
  if (cueId) body.cueId = cueId;
  const { status, data } = await api('POST', `/api/takes/${takeId}/commands`, body, session);
  if (status === 201 || status === 200) {
    $('action-status').textContent = `${kind}${cueId ? ' ' + cueId : ''} recorded at seq ${data.event.seq}.`;
    $('action-status').className = 'status-line ok';
  } else {
    $('action-status').textContent = `${kind} rejected: ${data?.message ?? 'error'} (${data?.error ?? status})`;
    $('action-status').className = 'status-line error';
  }
  await refresh();
}

function renderCues() {
  const tbody = document.querySelector('#cue-table tbody');
  keepFocus(tbody, () => buildCues(tbody));
  $('hold-btn').disabled = snapshot.take.status !== 'active';
  $('finish-btn').disabled = snapshot.take.status === 'sealed';
}

function buildCues(tbody) {
  tbody.replaceChildren();
  const held = snapshot.take.status === 'held';
  const sealed = snapshot.take.status === 'sealed';
  const disabled = held || sealed;
  snapshot.cues.forEach((c, i) => {
    const tr = document.createElement('tr');
    const state = c.state.state;
    if (state === 'standby' || state === 'acknowledged') tr.className = 'is-live';
    tr.append(
      marginCell(i + 1),
      cell(c.id, 'Cue', 'cue-id'),
      cell(laneTag(c.lane), 'Lane'),
      cell(c.trigger === 'human' ? 'human entrance' : 'caller GO', 'Signal'),
      cell(cueChip(state, state + (state === 'skipped' ? ` (${c.state.pathChoice})` : '')), 'State'),
    );
    const act = document.createElement('td');
    act.dataset.label = 'Actions';
    const btns = document.createElement('div');
    btns.className = 'cell-actions';
    act.append(btns);
    const mkBtn = (label, kind, title) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.title = title;
      // one action per row, so focus follows the row from Standby to GO
      b.dataset.key = c.id;
      b.setAttribute('aria-label', `${label} ${c.id}`);
      b.disabled = disabled;
      b.addEventListener('click', () => send(kind, c.id));
      return b;
    };
    if (state === 'waiting') btns.append(mkBtn('Standby', 'STANDBY', 'Announce standby for this cue'));
    if (state === 'standby') {
      if (c.trigger === 'human') btns.append(mkBtn('Entrance', 'ENTRANCE', 'Record the human entrance'));
      else btns.append(mkBtn('GO', 'GO', 'Call GO for this cue'));
    }
    if (state === 'acknowledged') btns.append(mkBtn('GO', 'GO', 'Call GO for this cue'));
    tr.append(act);
    tbody.append(tr);
  });
}

function renderHeld() {
  const held = snapshot.take.status === 'held';
  $('hold-panel').hidden = !held && snapshot.take.status !== 'active';
  $('hold-panel').hidden = snapshot.take.status === 'sealed';
  $('skip-panel').hidden = !held;
  $('resume-panel').hidden = !held;
  if (!held) return;
  const runnable = snapshot.cues.filter(
    (c) => c.state.state !== 'called' && c.state.state !== 'observed',
  );
  $('skip-cue').replaceChildren(...runnable.map((c) => new Option(c.id, c.id)));
  $('resume-dest').replaceChildren(...runnable.map((c) => new Option(c.id, c.id)));
}

async function renderLog() {
  const { data } = await api('GET', `/api/takes/${takeId}/events?after=0`, null, session);
  const tbody = document.querySelector('#event-table tbody');
  tbody.replaceChildren();
  const events = data?.events ?? [];
  for (const e of events) {
    const tr = document.createElement('tr');
    const detail = Object.entries(e.payload ?? {})
      .map(([k, v]) => `${k}=${v}`)
      .join(' ');
    tr.append(
      marginCell(e.seq),
      cell(e.epoch, 'Epoch', 'num'),
      cell(`${e.actorName} (${e.actorRole})`, 'Actor'),
      cell(e.kind, 'Kind'),
      cell(e.cueId ?? '—', 'Cue', 'cue-id'),
      cell(detail || '—', 'Detail'),
    );
    tbody.append(tr);
  }
  renderTakeChip(events.some((e) => e.kind === 'RESUME'));
}

/** The take's cue light: held is a standby, a resumed take reads RECOVERED. */
function renderTakeChip(resumed) {
  const status = snapshot?.take.status;
  const [tone, word] =
    status === 'held' ? ['standby', 'held']
    : status === 'sealed' ? ['unknown', 'sealed']
    : resumed ? ['recovered', 'recovered']
    : ['go', status ?? 'unknown'];
  $('take-chip').replaceWith(Object.assign(chip(tone, word), { id: 'take-chip' }));
}

$('hold-btn').addEventListener('click', () => {
  $('hold-panel').hidden = false;
  $('hold-reason').focus();
});
$('hold-confirm').addEventListener('click', async () => {
  const reason = $('hold-reason').value.trim();
  if (!reason) {
    $('hold-reason').setAttribute('aria-invalid', 'true');
    $('action-status').textContent = 'Write the hold reason first.';
    $('action-status').className = 'status-line error';
    $('hold-reason').focus();
    return;
  }
  $('hold-reason').removeAttribute('aria-invalid');
  await send('HOLD', undefined, { reason });
});
$('skip-confirm').addEventListener('click', async () => {
  await send('SKIP', $('skip-cue').value, {
    reason: $('skip-reason').value.trim(),
    path: $('skip-path').value,
  });
});
$('resume-confirm').addEventListener('click', async () => {
  await send('RESUME', undefined, {
    destination: $('resume-dest').value,
    reason: $('resume-reason').value.trim(),
  });
});
$('finish-btn').addEventListener('click', () => send('FINISH'));

await init();
