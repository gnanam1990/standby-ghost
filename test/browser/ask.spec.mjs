import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CSV = readFileSync(path.join(root, 'fixtures/the-returning-letter.csv'), 'utf8');
const BASE = 'http://127.0.0.1:8189';

async function api(method, p, body, token) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: {
      ...(body != null ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body == null ? undefined : JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${method} ${p} → ${res.status}: ${JSON.stringify(data)}`);
  return data;
}

/** The seeded demo story: at the entrance the lights desk reports L1 before S1 was called. */
async function divergingTake() {
  const prod = await api('POST', '/api/productions', { name: 'Ask E2E' });
  const rev = await api('POST', `/api/productions/${prod.id}/scripts`,
    { csv: CSV, title: 'The returning letter' }, prod.ownerToken);
  const room = await api('POST', `/api/productions/${prod.id}/rooms`,
    { scriptRevisionId: rev.revision.id }, prod.ownerToken);
  const sessions = {};
  for (const [role, name] of [['caller', 'Priya'], ['sound', 'Theo'], ['lights', 'June']]) {
    const inv = await api('POST', `/api/rooms/${room.room.id}/invitations`,
      { role, name, ttlMinutes: 60 }, prod.ownerToken);
    sessions[role] = await api('POST', '/api/join', { token: inv.token, name });
  }
  const take = (await api('POST', `/api/rooms/${room.room.id}/takes`, {},
    sessions.caller.sessionToken)).take;
  const cmd = (kind, cueId, session) =>
    api('POST', `/api/takes/${take.id}/commands`,
      { commandId: `ask-${kind}-${cueId ?? 'x'}`, epoch: 1, kind, cueId, payload: {} }, session);
  await cmd('STANDBY', 'E1', sessions.caller.sessionToken);
  await cmd('ENTRANCE', 'E1', sessions.caller.sessionToken);
  await cmd('STANDBY', 'S1', sessions.caller.sessionToken);
  await cmd('OBSERVED_GO', 'L1', sessions.lights.sessionToken);
  await cmd('FINISH', undefined, sessions.caller.sessionToken);
  return { prod, room: room.room, sessions, take };
}

function watchOffsite(page) {
  const offsite = [];
  page.on('request', (r) => {
    if (!r.url().startsWith(BASE) && !r.url().startsWith('data:')) offsite.push(r.url());
  });
  return offsite;
}

test('owner asks: replay screens differ per question, and the only action fills the form', async ({ browser }) => {
  const { prod, take } = await divergingTake();
  const ctx = await browser.newContext();
  await ctx.addInitScript(
    ([pid, token]) => sessionStorage.setItem(`owner:${pid}`, token),
    [prod.id, prod.ownerToken],
  );
  const page = await ctx.newPage();
  const offsite = watchOffsite(page);
  await page.goto(`/review.html?take=${take.id}&prod=${prod.id}`);

  const section = page.locator('#ask-section');
  const answer = page.getByTestId('ask-answer');
  await expect(section).toBeVisible();

  await section.getByRole('button', { name: 'Which cue went wrong at the entrance?' }).click();
  await expect(answer.getByRole('group', { name: 'First wrong cue' })).toBeVisible();
  await expect(answer.getByTestId('ask-explanation')).toContainText('preceded its required predecessor S1');
  await expect(page.getByTestId('ask-mode')).toContainText('Replay · code-built screen');

  await section.getByRole('button', { name: "What couldn't you observe?" }).click();
  await expect(answer.getByRole('group', { name: 'Evidence gaps' })).toBeVisible();
  await expect(answer.getByRole('group', { name: 'First wrong cue' })).toHaveCount(0);

  await section.getByRole('button', { name: 'Planned versus what happened' }).click();
  await expect(answer.getByRole('group', { name: 'Planned versus recorded' })).toBeVisible();

  await section.getByRole('button', { name: 'Fix the calling sheet' }).click();
  const sheet = answer.getByRole('group', { name: 'Proposed corrected calling sheet' });
  await expect(sheet).toContainText('Proposal · not saved');
  // the button stays disabled until the program is final and validated
  await expect(page.getByTestId('ask-mode')).toContainText('Replay · code-built screen');
  await sheet.getByRole('button', { name: 'Open in the revision form' }).click();

  // the action only loads the proposal into the existing owner form
  await expect(page.locator('#rev-csv')).toHaveValue(/L1,lights,Warm front light up,E1,caller/);
  await expect(page.locator('#rev-status')).toContainText('Proposed sheet loaded');
  await expect(page.locator('#rev-note')).toBeFocused();
  await expect(page.locator('#rev-done')).toBeHidden();
  const after = await api('GET', `/api/productions/${prod.id}`, null, prod.ownerToken);
  expect(after.revisions).toHaveLength(1);

  expect(offsite).toEqual([]);
  await ctx.close();
});

test('a desk asks: same facts, no revision form', async ({ browser }) => {
  const { room, sessions, take } = await divergingTake();
  const ctx = await browser.newContext();
  await ctx.addInitScript(
    ([rid, tid, session]) => {
      localStorage.setItem('sg-rooms', JSON.stringify([rid]));
      localStorage.setItem(`sg-session:${rid}`, session);
      localStorage.setItem(`sg-take-room:${tid}`, rid);
    },
    [room.id, take.id, sessions.sound.sessionToken],
  );
  const page = await ctx.newPage();
  await page.goto(`/review.html?take=${take.id}`);
  await page.locator('#ask-section').getByRole('button', { name: 'Fix the calling sheet' }).click();
  const sheet = page.getByTestId('ask-answer').getByRole('group', { name: 'Proposed corrected calling sheet' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button')).toHaveCount(0);
  await expect(page.getByTestId('ask-answer')).toContainText('Only the production owner');
  await ctx.close();
});
