import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Layout contract for the "prompt book" UI: at phone and desktop width no
// page scrolls sideways, KPI cards in a row share one height, the verdict is
// above the fold, the Ask answer keeps the house order, and its error state
// offers Retry. Every page loads without console errors.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CSV = readFileSync(path.join(root, 'fixtures/the-returning-letter.csv'), 'utf8');
const BASE = 'http://127.0.0.1:8189';
const SIZES = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
];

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

/** The seeded story: L1 reported before S1 was called, plus a take still running. */
async function seed() {
  const prod = await api('POST', '/api/productions', { name: 'Layout E2E' });
  const rev = await api('POST', `/api/productions/${prod.id}/scripts`,
    { csv: CSV, title: 'The returning letter' }, prod.ownerToken);
  const room = (await api('POST', `/api/productions/${prod.id}/rooms`,
    { scriptRevisionId: rev.revision.id }, prod.ownerToken)).room;
  const seats = {};
  for (const [role, name] of [['caller', 'Priya'], ['sound', 'Theo'], ['lights', 'June']]) {
    const inv = await api('POST', `/api/rooms/${room.id}/invitations`, { role, name, ttlMinutes: 60 }, prod.ownerToken);
    seats[role] = await api('POST', '/api/join', { token: inv.token, name });
  }
  let n = 0;
  const run = async (take, steps) => {
    for (const [role, kind, cueId] of steps) {
      await api('POST', `/api/takes/${take.id}/commands`,
        { commandId: `layout-${n++}`, epoch: 1, kind, ...(cueId ? { cueId } : {}), payload: {} },
        seats[role].sessionToken);
    }
  };
  const take = (await api('POST', `/api/rooms/${room.id}/takes`, {}, seats.caller.sessionToken)).take;
  await run(take, [
    ['caller', 'STANDBY', 'E1'], ['caller', 'ENTRANCE', 'E1'], ['caller', 'STANDBY', 'S1'],
    ['lights', 'OBSERVED_GO', 'L1'], ['caller', 'FINISH'],
  ]);
  const live = (await api('POST', `/api/rooms/${room.id}/takes`, {}, seats.caller.sessionToken)).take;
  await run(live, [['caller', 'STANDBY', 'E1'], ['caller', 'ENTRANCE', 'E1'], ['caller', 'STANDBY', 'S1']]);
  return { prod, room, seats, take, live };
}

async function seatedContext(browser, d, role, size, extra = {}) {
  const ctx = await browser.newContext({ viewport: size, ...extra });
  await ctx.addInitScript(
    ([pid, rid, owner, tids, session, member]) => {
      sessionStorage.setItem(`owner:${pid}`, owner);
      sessionStorage.setItem(`room-owner:${rid}`, owner);
      localStorage.setItem('sg-productions', JSON.stringify([{ id: pid, name: 'Layout E2E' }]));
      localStorage.setItem('sg-rooms', JSON.stringify([rid]));
      localStorage.setItem(`sg-session:${rid}`, session);
      localStorage.setItem(`sg-member:${rid}`, member);
      for (const t of tids) localStorage.setItem(`sg-take-room:${t}`, rid);
    },
    [d.prod.id, d.room.id, d.prod.ownerToken, [d.take.id, d.live.id],
      d.seats[role].sessionToken, JSON.stringify(d.seats[role].member)],
  );
  return ctx;
}

function watchErrors(page) {
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function expectNoSidewaysScroll(page) {
  const width = page.viewportSize().width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}

/** Cards that share a row (same top edge) have the same height, within 1px. */
async function expectEqualHeights(locator) {
  const boxes = await locator.evaluateAll((els) =>
    els.map((e) => ({ top: Math.round(e.getBoundingClientRect().top), h: e.getBoundingClientRect().height })));
  const rows = new Map();
  for (const b of boxes) rows.set(b.top, [...(rows.get(b.top) ?? []), b.h]);
  const shared = [...rows.values()].filter((r) => r.length > 1);
  expect(shared.length).toBeGreaterThan(0);
  for (const row of shared) for (const h of row) expect(Math.abs(h - row[0])).toBeLessThanOrEqual(1);
}

for (const size of SIZES) {
  test(`every page fits ${size.width}px without sideways scroll or console errors`, async ({ browser }) => {
    const d = await seed();
    const ctx = await seatedContext(browser, d, 'caller', size);
    const page = await ctx.newPage();
    const errors = watchErrors(page);
    const pages = [
      ['/', '#prod-list li'],
      [`/room.html?room=${d.room.id}`, '#roster-table tbody tr'],
      [`/caller.html?take=${d.live.id}`, '#cue-table tbody tr'],
      [`/desk.html?take=${d.live.id}`, '#event-table tbody tr'],
      [`/review.html?take=${d.take.id}&prod=${d.prod.id}`, '#compare-table tbody tr'],
      [`/sheet.html?rev=${(await api('GET', `/api/takes/${d.take.id}`, null, d.prod.ownerToken)).take.scriptRevisionId}&prod=${d.prod.id}`, '#sheet-table tbody tr'],
      ['/join/not-a-real-invite', '#join-btn'],
    ];
    for (const [url, ready] of pages) {
      await page.goto(url);
      await page.locator(ready).first().waitFor();
      await expectNoSidewaysScroll(page);
    }
    expect(errors).toEqual([]);
    await ctx.close();
  });

  test(`review at ${size.width}px: verdict above the fold, even KPI cards, calling margin`, async ({ browser }) => {
    const d = await seed();
    const ctx = await seatedContext(browser, d, 'lights', size);
    const page = await ctx.newPage();
    await page.goto(`/review.html?take=${d.take.id}&prod=${d.prod.id}`);
    const verdict = page.locator('#verdict-h');
    await expect(verdict).toHaveText('L1 fired before any recorded S1.');
    const box = await verdict.boundingBox();
    expect(box.y + box.height).toBeLessThanOrEqual(size.height);
    await expect(page.locator('#verdict-chip')).toHaveText('missed cue order');
    await expect(page.locator('#kpis')).toBeVisible();
    await expectEqualHeights(page.locator('#kpis .kpi'));
    // the alert strip sits right under the hero
    const heroBottom = (await page.locator('#divergence-panel').boundingBox());
    const alertTop = (await page.locator('#gap-alert').boundingBox());
    expect(alertTop.y).toBeGreaterThan(heroBottom.y + heroBottom.height - 1);
    expect(alertTop.y - (heroBottom.y + heroBottom.height)).toBeLessThanOrEqual(32);
    // the cue sheet numbers its rows down the calling margin
    await expect(page.locator('#compare-table tbody td.cue-no')).toHaveText(['1', '2', '3', '4', '5']);
    await expect(page.locator('#compare-table tr.is-missed .cue-chip')).toHaveText('missed');
    await expectNoSidewaysScroll(page);
    await ctx.close();
  });

  test(`Ask at ${size.width}px: house order, even figures, replay badge, no overflow`, async ({ browser }) => {
    const d = await seed();
    const ctx = await seatedContext(browser, d, 'lights', size);
    const page = await ctx.newPage();
    await page.goto(`/review.html?take=${d.take.id}&prod=${d.prod.id}`);
    const section = page.locator('#ask-section');
    await expect(section.locator('.ask-empty')).toBeVisible();
    await section.getByRole('button', { name: 'Fix the calling sheet' }).click();
    await expect(page.getByTestId('ask-mode')).toContainText('Replay · code-built screen');
    const answer = page.getByTestId('ask-answer');
    await expect(answer.getByRole('group', { name: 'Proposed corrected calling sheet' })).toBeVisible();
    // hero, then notices, then the figures, then the blocks
    const order = await answer.locator('.ask-answer > *').evaluateAll((els) => els.map((e) => e.className));
    expect(order[0]).toContain('ask-hero');
    const firstNote = order.findIndex((c) => c.includes('ask-note'));
    const figures = order.findIndex((c) => c.includes('ask-kpis'));
    const firstBlock = order.findIndex((c) => c.includes('ask-block'));
    expect(firstNote).toBeGreaterThan(0);
    expect(figures).toBeGreaterThan(firstNote);
    expect(firstBlock).toBeGreaterThan(figures);
    await expectEqualHeights(answer.locator('.ask-kpis .kpi'));
    await expect(answer.locator('tr.is-changed .cue-chip')).toHaveText('changed');
    await expect(section.locator('details.ask-disclosure')).not.toHaveAttribute('open', '');
    await expectNoSidewaysScroll(page);
    await ctx.close();
  });
}

test('Ask error keeps the last answer and offers Retry', async ({ browser }) => {
  const d = await seed();
  const ctx = await seatedContext(browser, d, 'lights', { width: 1280, height: 800 });
  const page = await ctx.newPage();
  await page.goto(`/review.html?take=${d.take.id}&prod=${d.prod.id}`);
  const section = page.locator('#ask-section');
  await section.getByRole('button', { name: 'Which cue went wrong at the entrance?' }).click();
  await expect(page.getByTestId('ask-answer').getByRole('group', { name: 'First wrong cue' })).toBeVisible();

  await page.route('**/api/takes/*/ask', (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"unavailable"}' }));
  await section.getByRole('button', { name: "What couldn't you observe?" }).click();
  const alert = section.getByRole('alert');
  await expect(alert).toContainText('Try again');
  await expect(alert.getByRole('button', { name: 'Retry' })).toBeVisible();
  // the last good answer stays on screen
  await expect(section.getByRole('group', { name: 'First wrong cue' })).toBeVisible();

  await page.unroute('**/api/takes/*/ask');
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('ask-answer').getByRole('group', { name: 'Evidence gaps' })).toBeVisible();
  await expect(section.getByRole('alert')).toHaveCount(0);
  await ctx.close();
});

test('blackout theme follows the system setting before first paint', async ({ browser }) => {
  const d = await seed();
  const light = await seatedContext(browser, d, 'lights', { width: 1280, height: 800 }, { colorScheme: 'light' });
  const dark = await seatedContext(browser, d, 'lights', { width: 1280, height: 800 }, { colorScheme: 'dark' });
  const bg = async (ctx) => {
    const page = await ctx.newPage();
    await page.goto(`/review.html?take=${d.take.id}`);
    return page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  };
  const [l, k] = [await bg(light), await bg(dark)];
  expect(l).not.toEqual(k);
  await light.close();
  await dark.close();
});
