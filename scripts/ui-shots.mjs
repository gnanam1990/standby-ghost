/**
 * Screenshots of every page at phone and desktop width, from a synthetic
 * in-memory demo (no keys, replay mode). Usage, after `npm run build`:
 *
 *   node scripts/ui-shots.mjs docs/ui/after [--dark]
 *
 * The owner token only ever lives in the headless browser's storage; it is
 * never written into a URL, so no screenshot shows it.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.resolve(root, process.argv[2] ?? 'docs/ui/after');
const dark = process.argv.includes('--dark');
const PORT = 8191;
const BASE = `http://127.0.0.1:${PORT}`;
const CSV = readFileSync(path.join(root, 'fixtures/the-returning-letter.csv'), 'utf8');
const SIZES = [
  ['375', { width: 375, height: 812 }],
  ['1280', { width: 1280, height: 800 }],
];
const QUESTIONS = [
  ['ask-divergence', 'Which cue went wrong at the entrance?'],
  ['ask-timeline', 'Planned versus what happened'],
  ['ask-gaps', "What couldn't you observe?"],
  ['ask-sheet', 'Fix the calling sheet'],
  ['ask-compare', 'Compare with the other take'],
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
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status}`);
  return data;
}

async function waitForServer() {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${BASE}/`)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not start');
}

/** The seeded demo story: one diverging take, one clean take, one take in progress. */
async function seed() {
  const prod = await api('POST', '/api/productions', { name: 'The returning letter', isDemo: true });
  const rev = await api('POST', `/api/productions/${prod.id}/scripts`,
    { csv: CSV, title: 'The returning letter' }, prod.ownerToken);
  const room = (await api('POST', `/api/productions/${prod.id}/rooms`,
    { scriptRevisionId: rev.revision.id, name: 'Ask demo review room' }, prod.ownerToken)).room;
  const seats = {};
  for (const [role, name] of [['caller', 'Priya'], ['sound', 'Theo'], ['lights', 'June']]) {
    const inv = await api('POST', `/api/rooms/${room.id}/invitations`, { role, name, ttlMinutes: 60 }, prod.ownerToken);
    seats[role] = await api('POST', '/api/join', { token: inv.token, name });
  }
  await api('POST', `/api/rooms/${room.id}/invitations`, { role: 'lights', name: 'Swing', ttlMinutes: 60 }, prod.ownerToken);
  let n = 0;
  const run = async (take, steps) => {
    for (const [role, kind, cueId] of steps) {
      await api('POST', `/api/takes/${take.id}/commands`,
        { commandId: `shot-${n++}`, epoch: 1, kind, ...(cueId ? { cueId } : {}), payload: {} },
        seats[role].sessionToken);
    }
  };
  const newTake = async () =>
    (await api('POST', `/api/rooms/${room.id}/takes`, {}, seats.caller.sessionToken)).take;
  const diverging = await newTake();
  await run(diverging, [
    ['caller', 'STANDBY', 'E1'], ['caller', 'ENTRANCE', 'E1'], ['caller', 'STANDBY', 'S1'],
    ['lights', 'OBSERVED_GO', 'L1'], ['caller', 'FINISH'],
  ]);
  const clean = await newTake();
  await run(clean, [
    ['caller', 'STANDBY', 'E1'], ['caller', 'ENTRANCE', 'E1'], ['caller', 'STANDBY', 'S1'],
    ['sound', 'ACK', 'S1'], ['caller', 'GO', 'S1'], ['caller', 'STANDBY', 'L1'], ['caller', 'GO', 'L1'],
    ['lights', 'OBSERVED_GO', 'L2'], ['sound', 'OBSERVED_GO', 'S2'], ['caller', 'FINISH'],
  ]);
  const live = await newTake();
  await run(live, [['caller', 'STANDBY', 'E1'], ['caller', 'ENTRANCE', 'E1'], ['caller', 'STANDBY', 'S1']]);
  return { prod, rev: rev.revision, room, seats, diverging, live };
}

async function context(browser, size, init) {
  const ctx = await browser.newContext({ viewport: size, colorScheme: dark ? 'dark' : 'light' });
  await ctx.addInitScript(init.fn, init.args);
  return ctx;
}

function seatInit(d, role, takeIds) {
  return {
    fn: ([rid, tids, session, member]) => {
      localStorage.setItem('sg-rooms', JSON.stringify([rid]));
      localStorage.setItem(`sg-session:${rid}`, session);
      localStorage.setItem(`sg-member:${rid}`, member);
      for (const t of tids) localStorage.setItem(`sg-take-room:${t}`, rid);
    },
    args: [d.room.id, takeIds, d.seats[role].sessionToken, JSON.stringify(d.seats[role].member)],
  };
}

function ownerInit(d) {
  return {
    fn: ([pid, rid, token, name]) => {
      sessionStorage.setItem(`owner:${pid}`, token);
      sessionStorage.setItem(`room-owner:${rid}`, token);
      localStorage.setItem('sg-productions', JSON.stringify([{ id: pid, name }]));
    },
    args: [d.prod.id, d.room.id, d.prod.ownerToken, d.prod.name],
  };
}

async function shoot(page, name, w) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(outDir, `${name}-${w}${dark ? '-dark' : ''}.png`), fullPage: true });
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  const server = spawn(process.execPath, ['dist/index.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), SG_DB: ':memory:', SG_STATIC: 'public', SG_ASK_MODE: 'replay' },
    stdio: 'ignore',
  });
  try {
    await waitForServer();
    const d = await seed();
    const browser = await chromium.launch();
    for (const [w, size] of SIZES) {
      // home: production opened, calling order previewed
      let ctx = await context(browser, size, ownerInit(d));
      let page = await ctx.newPage();
      await page.goto(`${BASE}/`);
      await page.getByRole('button', { name: `Open ${d.prod.name}` }).first().click();
      await page.getByRole('button', { name: 'Preview calling order' }).first().click();
      await page.locator('#preview-section').waitFor();
      await page.evaluate(() => window.scrollTo(0, 0));
      await shoot(page, 'home', w);
      await page.goto(`${BASE}/sheet.html?rev=${d.rev.id}&prod=${d.prod.id}`);
      await page.locator('#sheet-table tbody tr').first().waitFor();
      await shoot(page, 'sheet', w);
      await page.goto(`${BASE}/review.html?take=${d.diverging.id}&prod=${d.prod.id}`);
      await page.locator('#ask-section').waitFor({ state: 'visible' });
      await shoot(page, 'review-owner', w);
      for (const [name, q] of QUESTIONS) {
        await page.locator('#ask-section').getByRole('button', { name: q }).click();
        await page.locator('details', { hasText: 'View OpenUI Lang' }).waitFor();
        const ask = page.locator('#ask-section');
        await ask.scrollIntoViewIfNeeded();
        await ask.screenshot({ path: path.join(outDir, `${name}-${w}${dark ? '-dark' : ''}.png`) });
      }
      await ctx.close();

      // room as the owner with the caller seat
      ctx = await context(browser, size, {
        fn: ([[pid, rid, token], [, tids, session, member]]) => {
          sessionStorage.setItem(`owner:${pid}`, token);
          sessionStorage.setItem(`room-owner:${rid}`, token);
          localStorage.setItem('sg-rooms', JSON.stringify([rid]));
          localStorage.setItem(`sg-session:${rid}`, session);
          localStorage.setItem(`sg-member:${rid}`, member);
          for (const t of tids) localStorage.setItem(`sg-take-room:${t}`, rid);
        },
        args: [ownerInit(d).args, seatInit(d, 'caller', [d.live.id, d.diverging.id]).args],
      });
      page = await ctx.newPage();
      await page.goto(`${BASE}/room.html?room=${d.room.id}`);
      await page.locator('#roster-table tbody tr').first().waitFor();
      await shoot(page, 'room', w);
      await page.goto(`${BASE}/caller.html?take=${d.live.id}`);
      await page.locator('#cue-table tbody tr').first().waitFor();
      await shoot(page, 'caller', w);
      await ctx.close();

      // sound desk with S1 on standby
      ctx = await context(browser, size, seatInit(d, 'sound', [d.live.id]));
      page = await ctx.newPage();
      await page.goto(`${BASE}/desk.html?take=${d.live.id}`);
      await page.locator('#standby-line', { hasText: 'S1' }).waitFor();
      await shoot(page, 'desk', w);
      await ctx.close();

      // public review: no credentials, a demo production
      ctx = await browser.newContext({ viewport: size, colorScheme: dark ? 'dark' : 'light' });
      page = await ctx.newPage();
      await page.goto(`${BASE}/review.html?take=${d.diverging.id}`);
      await page.locator('#compare-table tbody tr').first().waitFor();
      await shoot(page, 'review-public', w);
      await page.goto(`${BASE}/join/not-a-real-invite`);
      await shoot(page, 'join', w);
      await ctx.close();
    }
    await browser.close();
    console.log(`screenshots written to ${path.relative(root, outDir)}`);
  } finally {
    server.kill();
  }
}

await main();
