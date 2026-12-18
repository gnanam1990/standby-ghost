/*
 * Cue-light chips and the calling margin, shared by every page.
 * A chip always carries an icon (CSS) and a word (text); the tone only says
 * which cue light it is. The word is the engine's own state, so tests and
 * screen readers read the same text the record holds.
 */

/** Engine cue state -> cue-light tone. */
const CUE_TONE = {
  waiting: 'wait',
  standby: 'standby',
  acknowledged: 'standby',
  called: 'go',
  observed: 'go',
  skipped: 'missed',
};

/** Take status -> cue-light tone. */
const TAKE_TONE = { active: 'go', held: 'standby', sealed: 'unknown' };

export function chip(tone, word) {
  const s = document.createElement('span');
  s.className = 'cue-chip';
  s.dataset.cue = tone;
  s.textContent = word;
  return s;
}

export const cueChip = (state, word = state) => chip(CUE_TONE[state] ?? 'unknown', word);
export const takeChip = (status) => chip(TAKE_TONE[status] ?? 'unknown', status);

export function laneTag(lane) {
  const b = document.createElement('span');
  b.className = `badge ${lane}`;
  b.textContent = lane;
  return b;
}

/** A calling-margin cell: the bold condensed cue number down the left of a sheet. */
export function marginCell(n) {
  const td = document.createElement('td');
  td.className = 'cue-no';
  td.textContent = String(n);
  return td;
}

/** A plain cell, labelled for the stacked phone layout. */
export function cell(value, label, className) {
  const td = document.createElement('td');
  if (label) td.dataset.label = label;
  if (className) td.className = className;
  if (value instanceof Node) td.append(value);
  else td.textContent = String(value);
  return td;
}

function span(className, text) {
  const s = document.createElement('span');
  s.className = className;
  s.textContent = text;
  return s;
}

/** A compact one-line row: optional chips, a title, muted meta, then actions. */
export function rowItem({ title, meta = '', lead = [], actions = [] }) {
  const li = document.createElement('li');
  const main = document.createElement('div');
  main.className = 'row-main';
  main.append(...lead, span('row-title', title));
  if (meta) main.append(span('row-meta', meta));
  li.append(main);
  if (actions.length) {
    const act = document.createElement('div');
    act.className = 'row-actions';
    act.append(...actions);
    li.append(act);
  }
  return li;
}

export function emptyItem(text) {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = text;
  return li;
}

/**
 * Rebuilds a polled list or table without dropping keyboard focus: the
 * control that had focus is found again by its data-key after the rebuild.
 */
export function keepFocus(container, rebuild) {
  const active = document.activeElement;
  const key = active && container.contains(active) ? active.dataset?.key : undefined;
  rebuild();
  if (key) container.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}
