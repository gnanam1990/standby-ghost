import { api, sessionForTake } from '/api.js';
import { cell, chip, laneTag, marginCell } from '/cue.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const takeId = params.get('take');
const prodParam = params.get('prod');
let session = null;
let roomId = null;

// The demo seed prints an owner link with the token in the fragment, which
// never reaches the server. Keep it for this tab only, then drop it from the URL.
const hashOwner = new URLSearchParams(location.hash.slice(1)).get('owner');
if (hashOwner) {
  if (prodParam) sessionStorage.setItem(`owner:${prodParam}`, hashOwner);
  history.replaceState(null, '', location.pathname + location.search);
}

async function init() {
  const found = await sessionForTake(takeId);
  // A null session still reads explicitly public demo takes.
  const publicRead = !!found && !found.session;
  if (found) {
    session = found.session;
    roomId = found.take.roomId;
  }
  // Owner path: a production owner without a joined seat passes ?prod= and
  // the browser-session owner token authorizes the read.
  if (!session && prodParam) {
    const ownerToken = sessionStorage.getItem(`owner:${prodParam}`);
    if (ownerToken) {
      const { ok, data } = await api('GET', `/api/takes/${takeId}`, null, ownerToken);
      if (ok) {
        session = ownerToken;
        roomId = data.take.roomId;
      }
    }
  }
  if (!session && !publicRead) {
    $('review-sub').textContent = 'Take unavailable — owner or room role required.';
    showUnavailable('Join the room from an invitation, or open the owner link, to read this take.');
    return;
  }
  const res = await api('GET', `/api/takes/${takeId}/replay`, null, session);
  if (!res.ok) {
    $('review-sub').textContent = `Replay unavailable: ${res.data?.message ?? 'error'}`;
    showUnavailable('The replay could not be read. Reload the page to try again.');
    return;
  }
  render(res.data.replay);
  try {
    await initCompare();
    await initHandoff(res.data.replay);
  } finally {
    // Announced only after the handoff form is ready, so a proposal loaded
    // from Ask is never overwritten by the form's first export.
    announceToAsk();
  }
}

function setChip(id, tone, word) {
  $(id).replaceWith(Object.assign(chip(tone, word), { id }));
}

function showUnavailable(hint) {
  $('verdict-h').textContent = 'This take is not open to you.';
  $('divergence-text').textContent = hint;
  setChip('verdict-chip', 'unknown', 'no access');
}

function render(replay) {
  $('review-sub').textContent =
    `Take ${replay.takeId.slice(-6)} · ${replay.status} · epoch ${replay.epoch}`;
  renderTimeline(replay);
  renderTable(replay);
  renderDivergence(replay);
  renderRecovery(replay);
  renderUnresolved(replay);
  renderFigures(replay);
}

/** KPI strip: three counts straight from the replay. */
function renderFigures(replay) {
  $('kpi-planned').textContent = String(replay.expectedOrder.length);
  $('kpi-recorded').textContent = String(new Set(replay.observed.map((o) => o.cueId)).size);
  $('kpi-unresolved').textContent = String(replay.unresolved.length);  // called or on standby, no outcome
  $('kpis').hidden = false;
}

/**
 * The way back on book. A recorded RESUME is the recovered cue; without one
 * the hero only restates the planned order the divergence broke.
 */
function renderRecovery(replay) {
  const div = replay.firstDivergence;
  const resume = [...replay.events].reverse().find((e) => e.kind === 'RESUME');
  const hold = [...replay.events].reverse().find((e) => e.kind === 'HOLD');
  if (div) {
    $('verdict-figure').textContent = `seq ${div.seq}`;
    $('verdict-figure-label').textContent = `first wrong cue: ${div.cueId}`;
  } else {
    $('verdict-figure').textContent = String(replay.observed.length);
    $('verdict-figure-label').textContent = 'recorded steps, all in order';
  }
  if (resume) {
    const dest = resume.payload?.destination;
    setChip('recovery-chip', 'recovered', 'recovered');
    $('recovery-text').textContent =
      `The caller resumed${dest ? ` at ${dest}` : ''} at seq ${resume.seq} after a hold.`;
  } else if (hold) {
    setChip('recovery-chip', 'standby', 'held');
    $('recovery-text').textContent =
      `The caller held at seq ${hold.seq}; no resume was recorded.` +
      (div ? ` The calling order puts ${div.violatedEdge.from} before ${div.violatedEdge.to}.` : '');
  } else if (div) {
    setChip('recovery-chip', 'standby', 'standby');
    $('recovery-text').textContent =
      `The calling order puts ${div.violatedEdge.from} before ${div.violatedEdge.to}. No hold or resume was recorded in this take.`;
  } else {
    setChip('recovery-chip', 'go', 'on book');
    $('recovery-text').textContent = 'No recovery was needed: no hold, no divergence.';
  }
  $('recovery').hidden = false;
}

const W = 720, ROW = 56, PAD = 30, LEFT = 92;
const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(name, attrs, cls) {
  const el = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (cls) el.setAttribute('class', cls);
  return el;
}

function renderTimeline(replay) {
  const n = replay.expectedOrder.length;
  const h = ROW * 2 + PAD * 2;
  const x = (i) => LEFT + (n <= 1 ? 0 : (i * (W - LEFT - PAD)) / Math.max(1, n - 1));
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${h}`, width: '100%' }, 'ghost');

  // hatch for the divergence marker; colours come from tokens via classes
  const defs = svgEl('defs', {});
  const pattern = svgEl('pattern', {
    id: 'hatch', width: 6, height: 6, patternTransform: 'rotate(45)', patternUnits: 'userSpaceOnUse',
  });
  pattern.append(svgEl('rect', { width: 6, height: 6 }, 'hatch-bg'), svgEl('line', { x1: 0, y1: 0, x2: 0, y2: 6 }, 'hatch-line'));
  defs.append(pattern);
  svg.append(defs);

  const yPlan = PAD + 20;
  const yAct = PAD + ROW + 20;
  svg.append(
    svgEl('line', { x1: LEFT, x2: W - PAD, y1: yPlan, y2: yPlan }, 'track planned'),
    svgEl('line', { x1: LEFT, x2: W - PAD, y1: yAct, y2: yAct }, 'track'),
  );

  const label = (xPos, y, text, anchor = 'middle', cls = 'lbl') => {
    const t = svgEl('text', { x: xPos, y, 'text-anchor': anchor }, cls);
    t.textContent = text;
    svg.append(t);
  };
  label(8, yPlan + 4, 'PLANNED', 'start');
  label(8, yAct + 4, 'RECORDED', 'start');

  const obsByCue = new Map();
  for (const o of replay.observed) {
    if (!obsByCue.has(o.cueId)) obsByCue.set(o.cueId, o);
  }
  const div = replay.firstDivergence;

  replay.expectedOrder.forEach((cueId, i) => {
    const c = svgEl('circle', { cx: x(i), cy: yPlan, r: 7 }, 'node-planned');
    const title = svgEl('title', {});
    title.textContent = `planned ${cueId}`;
    c.append(title);
    svg.append(c);
    label(x(i), yPlan + 26, cueId, 'middle', 'lbl cue');
  });

  // actual nodes ordered by observed seq position on their cue's x slot
  for (const [cueId, o] of obsByCue) {
    const idx = replay.expectedOrder.indexOf(cueId);
    if (idx < 0) continue;
    const isDiv = div && div.cueId === cueId;
    const c = svgEl('circle', { cx: x(idx), cy: yAct, r: 8 }, isDiv ? 'node-missed' : 'node-actual');
    if (isDiv) c.setAttribute('fill', 'url(#hatch)');
    const title = svgEl('title', {});
    title.textContent = `${cueId} recorded at seq ${o.seq}${isDiv ? ' — first divergence' : ''}`;
    c.append(title);
    svg.append(c);
    // the last slot anchors right so its label stays inside the drawing
    label(x(idx), yAct + 26, `${cueId} · seq ${o.seq}`, idx === n - 1 && n > 1 ? 'end' : 'middle', 'lbl cue');
  }
  $('timeline').replaceChildren(svg);
  $('timeline').setAttribute('aria-label',
    `Ghost overlay: ${n} cues planned, ${obsByCue.size} recorded` +
    (div ? `, first divergence ${div.cueId} at seq ${div.seq}` : ', no divergence') +
    '. The table below holds the same information.');
}

function renderTable(replay) {
  const tbody = document.querySelector('#compare-table tbody');
  tbody.replaceChildren();
  const obsByCue = new Map();
  for (const o of replay.observed) {
    if (!obsByCue.has(o.cueId)) obsByCue.set(o.cueId, []);
    obsByCue.get(o.cueId).push(o);
  }
  const div = replay.firstDivergence;
  replay.expectedOrder.forEach((cueId, i) => {
    const obs = obsByCue.get(cueId) ?? [];
    const lane = replay.lanes[cueId] ?? '';
    const tr = document.createElement('tr');
    const isDiv = div && div.cueId === cueId;
    if (isDiv) tr.className = 'is-missed';
    const note = isDiv
      ? `FIRST DIVERGENCE — ${div.explanation}`
      : obs.length
        ? `${obs.length} recorded observation(s)`
        : 'not observed';
    const noteCell = cell(
      isDiv ? chip('missed', 'missed') : obs.length ? chip('go', 'recorded') : chip('unknown', 'no record'),
      'Note',
    );
    const text = document.createElement('span');
    text.className = 'note-text';
    text.textContent = note;
    noteCell.append(text);
    tr.append(
      marginCell(i + 1),
      cell(cueId, 'Cue', 'cue-id'),
      cell(lane ? laneTag(lane) : '—', 'Lane'),
      cell(obs.map((o) => o.seq).join(', ') || '—', 'Observed'),
      noteCell,
    );
    if (isDiv) {
      tr.tabIndex = 0;
      tr.setAttribute('aria-label', `first divergence: ${div.explanation}`);
    }
    tbody.append(tr);
  });
}

function renderDivergence(replay) {
  const div = replay.firstDivergence;
  if (!div) {
    $('verdict-h').textContent = 'Every recorded cue followed the calling order.';
    setChip('verdict-chip', 'go', 'clean take');
    $('divergence-text').textContent =
      'No divergence: every recorded execution respected the planned dependency order.';
    $('divergence-gaps').replaceChildren();
    $('table-divergence').textContent = 'No divergence recorded.';
    return;
  }
  // the replay proves L1 fired without its predecessor, not that both fired in that order
  $('verdict-h').textContent = div.reason === 'skipped_predecessor'
    ? `${div.cueId} fired after ${div.violatedEdge.from} was skipped.`
    : `${div.cueId} fired before any recorded ${div.violatedEdge.from}.`;
  setChip('verdict-chip', 'missed', 'missed cue order');
  $('divergence-text').textContent = div.explanation;
  $('divergence-gaps').replaceChildren();
  for (const g of div.observationGaps) {
    const li = document.createElement('li');
    li.textContent = g;
    $('divergence-gaps').append(li);
  }
  // the table identifies the same divergence in words (NFR-02)
  $('table-divergence').textContent = `First divergence: ${div.explanation}`;
}

function renderUnresolved(replay) {
  const list = $('unresolved-list');
  list.replaceChildren();
  const n = replay.unresolved.length;
  $('gap-alert').hidden = false;
  if (!n) {
    $('gap-alert').classList.add('ok');
    $('gap-alert').querySelector('summary .cue-chip').replaceWith(chip('go', 'all recorded'));
    $('gap-summary').textContent = 'Every intent in this take has a recorded outcome.';
    const li = document.createElement('li');
    li.textContent = 'None — every intent has a recorded outcome.';
    list.append(li);
    return;
  }
  const ids = [...new Set(replay.unresolved.map((u) => u.cueId))].join(', ');
  $('gap-summary').textContent =
    `${n} ${n === 1 ? 'cue has' : 'cues have'} no recorded outcome (${ids}). What happened there is unknown, not failed.`;
  for (const u of replay.unresolved) {
    const li = document.createElement('li');
    li.textContent = `${u.cueId} (${u.lane}): ${u.detail}`;
    list.append(li);
  }
}

// --- Ask island (OpenUI) ----------------------------------------------------

// The island asks read-only questions with the same take and credentials.
// The token stays in this closure, never on a global; the island may load
// before or after this page script, so it also asks with sg:ask-ready.
let askContext = null;
function announceToAsk() {
  // A verified owner token wins, so the owner sees the proposal action even
  // when this browser also holds a room seat.
  askContext = { takeId, token: ownerVerified ? ownerToken : session };
  document.dispatchEvent(new CustomEvent('sg:review-ready', { detail: askContext }));
}
document.addEventListener('sg:ask-ready', () => {
  if (askContext) document.dispatchEvent(new CustomEvent('sg:review-ready', { detail: askContext }));
});

// The island's only action: load a code-built proposed sheet into the
// owner's existing form. Nothing is saved until the owner adds an approval
// note and presses "Create reviewed revision".
document.addEventListener('sg:propose-revision', (e) => {
  const csv = e.detail?.csv;
  if (typeof csv !== 'string' || $('handoff-section').hidden) return;
  $('rev-csv').value = csv;
  $('rev-status').textContent =
    'Proposed sheet loaded. Review it, add the approval note, then create the revision.';
  $('rev-status').className = 'status-line';
  $('handoff-section').scrollIntoView({ block: 'start' });
  $('rev-note').focus({ preventScroll: true });
});

// --- take comparison (FR-12) ------------------------------------------------

let roomTakes = [];

async function initCompare() {
  const { ok, data } = await api('GET', `/api/rooms/${roomId}`, null, session);
  if (!ok) return;
  roomTakes = data.takes ?? [];
  const others = roomTakes.filter((t) => t.id !== takeId);
  if (!others.length) return;
  $('compare-section').hidden = false;
  $('compare-other').replaceChildren(
    ...others.map((t) => new Option(`${t.id.slice(-6)} · ${t.status} · epoch ${t.epoch}`, t.id)),
  );
}

$('compare-btn').addEventListener('click', async () => {
  const other = $('compare-other').value;
  if (!other) return;
  const { ok, data } = await api('GET', `/api/takes/${takeId}/compare?other=${encodeURIComponent(other)}`, null, session);
  if (!ok) return;
  const tbody = document.querySelector('#compare-result tbody');
  tbody.replaceChildren();
  for (const [label, s] of [['this take', data.a], ['other take', data.b]]) {
    const tr = document.createElement('tr');
    const divText = s.firstDivergence
      ? `${s.firstDivergence.cueId} at seq ${s.firstDivergence.seq}`
      : 'none';
    tr.append(
      cell(label),
      cell(s.takeId.slice(-6), '', 'mono'),
      cell(s.scriptRevisionId.slice(-6), '', 'mono'),
      cell(s.status),
      cell(s.eventCount, '', 'num'),
      cell(s.firstDivergence ? chip('missed', divText) : chip('go', divText)),
    );
    tbody.append(tr);
  }
  $('compare-result').hidden = false;
});

// --- reviewed revision handoff (FR-11) --------------------------------------

let ownerToken = null;
let ownerVerified = false;
let prodId = null;

async function initHandoff(replay) {
  prodId = prodParam ?? (await roomProduction());
  if (!prodId) return;
  ownerToken = sessionStorage.getItem(`owner:${prodId}`);
  if (!ownerToken) return; // desks see the review but not the owner handoff
  ownerVerified = (await api('GET', `/api/takes/${takeId}`, null, ownerToken)).ok;
  if (!ownerVerified) return;
  $('handoff-section').hidden = false;
  const res = await fetch(`/api/scripts/${replay.scriptRevisionId}/export.csv`, {
    headers: { authorization: `Bearer ${ownerToken}` },
  });
  if (res.ok) $('rev-csv').value = await res.text();
  const { data } = await api('GET', `/api/scripts/${replay.scriptRevisionId}`, null, ownerToken);
  if (data?.revision?.title) $('rev-title').value = `${data.revision.title} — corrected`;
}

async function roomProduction() {
  if (!roomId) return null;
  const { ok, data } = await api('GET', `/api/rooms/${roomId}`, null, session);
  return ok ? data.room.productionId : null;
}

$('rev-create').addEventListener('click', async () => {
  const csv = $('rev-csv').value;
  if (!csv.trim()) {
    $('rev-status').textContent = 'Paste or load the corrected CSV first.';
    $('rev-status').className = 'status-line error';
    $('rev-csv').focus();
    return;
  }
  const note = $('rev-note').value.trim();
  if (!note) {
    $('rev-status').textContent = 'Record the approval note — the exported sheet must match it.';
    $('rev-status').className = 'status-line error';
    return;
  }
  const { ok, data } = await api('POST', `/api/productions/${prodId}/scripts`, {
    csv,
    title: $('rev-title').value.trim() || 'Corrected scene',
    clientRequestId: crypto.randomUUID(),
    sourceTakeId: takeId,
    approvalNote: note,
  }, ownerToken);
  if (!ok) {
    $('rev-status').textContent = data?.message ?? 'Revision rejected.';
    $('rev-status').className = 'status-line error';
    return;
  }
  $('rev-status').textContent = data.existing
    ? `Already recorded as R${data.revision.seq} — idempotent retry returned the same revision.`
    : `Created R${data.revision.seq} — ${data.revision.cues.length} cues.`;
  $('rev-status').className = 'status-line ok';
  $('rev-done').hidden = false;
  $('rev-export').dataset.rev = data.revision.id;
  $('repin-btn').dataset.rev = data.revision.id;
});

$('rev-export').addEventListener('click', async (e) => {
  e.preventDefault();
  const revId = $('rev-export').dataset.rev;
  const res = await fetch(`/api/scripts/${revId}/export.csv`, {
    headers: { authorization: `Bearer ${ownerToken}` },
  });
  if (!res.ok) {
    $('rev-status').textContent = 'Export denied.';
    $('rev-status').className = 'status-line error';
    return;
  }
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${revId}-calling-sheet.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
});

$('repin-btn').addEventListener('click', async () => {
  const { ok, data } = await api('POST', `/api/rooms/${roomId}/revision`,
    { scriptRevisionId: $('repin-btn').dataset.rev }, ownerToken);
  $('repin-status').textContent = ok
    ? 'Room now starts new takes on the corrected revision. The take above is unchanged.'
    : data?.message ?? 'Could not repin.';
  $('repin-status').className = `status-line ${ok ? 'ok' : 'error'}`;
});

await init();
