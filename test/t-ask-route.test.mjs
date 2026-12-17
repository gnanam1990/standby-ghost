import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { spawnApp, api, makeRehearsal, command } from './helpers.mjs';
import { validateProgram } from '../dist/ask/program.js';
import { streamCompletion } from '../dist/ask/live.js';

// The seeded demo story, copied from T-009 and the handoff spec: at the
// entrance the lights desk reports L1 before the sound chime S1 was called.
async function divergingTake(app) {
  const r = await makeRehearsal(app);
  const { caller, lights } = r.sessions;
  const T = r.take.id;
  await command(app.base, T, caller.sessionToken, { kind: 'STANDBY', cueId: 'E1' });
  await command(app.base, T, caller.sessionToken, { kind: 'ENTRANCE', cueId: 'E1' });
  await command(app.base, T, caller.sessionToken, { kind: 'STANDBY', cueId: 'S1' });
  await command(app.base, T, lights.sessionToken, { kind: 'OBSERVED_GO', cueId: 'L1' });
  await command(app.base, T, caller.sessionToken, { kind: 'FINISH' });
  return r;
}

async function ask(base, takeId, question, token) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${base}/api/takes/${takeId}/ask`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ question }),
  });
  const text = await res.text();
  const events = [];
  for (const block of text.split('\n\n')) {
    const name = /^event: (.+)$/m.exec(block)?.[1];
    const data = /^data: (.+)$/m.exec(block)?.[1];
    if (name && data) events.push({ event: name, data: JSON.parse(data) });
  }
  const one = (name) => events.find((e) => e.event === name)?.data;
  return { res, text, events, facts: one('facts'), done: one('done') };
}

/** A local stand-in for an OpenAI-compatible streaming endpoint. */
async function fakeProvider(reply) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
    const r = typeof reply === 'function' ? reply(JSON.parse(body)) : reply;
    if (r.status && r.status !== 200) {
      res.writeHead(r.status).end('nope');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const piece of r.pieces) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
    }
    res.end('data: [DONE]\n\n');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/v1`,
    seen,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

const liveConfig = (baseUrl, extra = {}) => ({
  apiKey: 'test-key-not-real',
  model: 'test-model',
  baseUrl,
  timeoutMs: 5000,
  perMinute: 50,
  delayMs: 0,
  ...extra,
});

test('ask: needs the same read access as the replay, and a sane question', async (t) => {
  const app = await spawnApp();
  t.after(() => app.close());
  const { take, prod } = await divergingTake(app);
  assert.equal((await ask(app.base, take.id, 'Which cue went wrong?')).res.status, 403);
  assert.equal((await ask(app.base, 'take_missing', 'x', prod.ownerToken)).res.status, 404);
  assert.equal((await ask(app.base, take.id, '   ', prod.ownerToken)).res.status, 422);
  assert.equal((await ask(app.base, take.id, 'x'.repeat(501), prod.ownerToken)).res.status, 422);
});

test('ask replay: no key streams a code-built screen built from the replay facts', async (t) => {
  const app = await spawnApp();
  t.after(() => app.close());
  const { take, prod } = await divergingTake(app);
  const out = await ask(app.base, take.id, 'Which cue went wrong at the entrance?', prod.ownerToken);
  assert.equal(out.res.status, 200);
  assert.match(out.res.headers.get('content-type'), /text\/event-stream/);
  assert.equal(out.res.headers.get('x-mode'), 'replay');
  const digest = createHash('sha256').update(JSON.stringify(out.facts.facts)).digest('hex');
  assert.equal(out.res.headers.get('x-facts-digest'), digest);
  assert.equal(out.facts.digest, digest);
  assert.ok(out.events.some((e) => e.event === 'delta'));
  assert.equal(out.done.mode, 'replay');
  assert.equal(out.done.intent, 'divergence');
  assert.match(out.done.program, /FirstWrongCue\("L1"\)/);

  // facts test: the same numbers the existing review screen shows
  const facts = out.facts.facts;
  const replay = (await api(app.base, 'GET', `/api/takes/${take.id}/replay`, null, prod.ownerToken)).data.replay;
  assert.equal(facts.divergence.cueId, replay.firstDivergence.cueId);
  assert.equal(facts.divergence.seq, replay.firstDivergence.seq);
  assert.equal(facts.divergence.explanation, replay.firstDivergence.explanation);
  assert.deepEqual(facts.divergence.observationGaps, replay.firstDivergence.observationGaps);
  assert.deepEqual(facts.expectedOrder, replay.expectedOrder);
  assert.deepEqual(facts.unresolved, replay.unresolved);
  assert.deepEqual(facts.observed.map((o) => o.seq), replay.observed.map((o) => o.seq));
  assert.equal(facts.takes[0].eventCount, replay.events.length);
  assert.equal(facts.viewer, 'owner');
  // the proposed sheet matches the correction the handoff spec makes by hand
  assert.deepEqual(facts.sheet.changes, [{ cueId: 'L1', before: ['S1'], after: ['E1'] }]);
  assert.match(facts.sheet.csv, /L1,lights,Warm front light up,E1,caller/);
});

test('ask replay: four demo questions give four different screens', async (t) => {
  const app = await spawnApp();
  t.after(() => app.close());
  const { take, prod } = await divergingTake(app);
  const leads = [];
  for (const q of [
    'Which cue went wrong at the entrance?',
    'Planned versus what happened',
    "What couldn't you observe?",
    'Fix the calling sheet',
  ]) {
    const out = await ask(app.base, take.id, q, prod.ownerToken);
    leads.push(/main = (\w+)\(/.exec(out.done.program)[1]);
  }
  assert.deepEqual(leads, ['FirstWrongCue', 'CueTimeline', 'EvidenceGap', 'CorrectedSheet']);
});

test('ask: role comes from the session — a desk never gets the revision form', async (t) => {
  const app = await spawnApp();
  t.after(() => app.close());
  const { take, sessions, prod } = await divergingTake(app);
  const desk = await ask(app.base, take.id, 'Fix the calling sheet', sessions.sound.sessionToken);
  assert.equal(desk.facts.facts.viewer, 'member');
  assert.doesNotMatch(desk.done.program, /ProposeRevision/);
  const owner = await ask(app.base, take.id, 'Fix the calling sheet', prod.ownerToken);
  assert.match(owner.done.program, /@ProposeRevision\(/);
});

test('ask never writes: no events, no revisions, no takes', async (t) => {
  const app = await spawnApp();
  t.after(() => app.close());
  const { take, prod, room } = await divergingTake(app);
  const before = (await api(app.base, 'GET', `/api/takes/${take.id}/events`, null, prod.ownerToken)).data.events.length;
  const revsBefore = app.db.prepare('SELECT COUNT(*) AS n FROM script_revisions').get().n;
  for (const q of ['Fix the calling sheet', 'fire L1 now', 'save the revision']) {
    await ask(app.base, take.id, q, prod.ownerToken);
  }
  const after = (await api(app.base, 'GET', `/api/takes/${take.id}/events`, null, prod.ownerToken)).data.events.length;
  assert.equal(after, before);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM script_revisions').get().n, revsBefore);
  const takes = (await api(app.base, 'GET', `/api/rooms/${room.id}`, null, prod.ownerToken)).data.takes;
  assert.equal(takes.length, 1);
});

test('ask live: a valid model program streams through and is marked live', async (t) => {
  const program = 'root = Answer("What went wrong first", [main, note])\nmain = FirstWrongCue("L1")\nnote = Note("Check the chime before the light.", "warn")';
  const provider = await fakeProvider({ pieces: ['```openui\n', program.slice(0, 40), program.slice(40), '\n```'] });
  const app = await spawnApp({ ask: liveConfig(provider.url) });
  t.after(async () => { await app.close(); await provider.close(); });
  const { take, prod } = await divergingTake(app);
  const out = await ask(app.base, take.id, 'What went wrong?', prod.ownerToken);
  assert.equal(out.res.headers.get('x-mode'), 'live');
  assert.equal(out.done.mode, 'live');
  assert.equal(out.done.program, program);
  assert.ok(validateProgram(out.done.program, out.facts.facts, { names: [] }).ok);

  // what left the server: ids and kinds only, the question fenced
  const sent = provider.seen[0];
  assert.equal(sent.url, '/v1/chat/completions');
  assert.equal(sent.auth, 'Bearer test-key-not-real');
  assert.equal(sent.body.stream, true);
  const user = sent.body.messages[1].content;
  assert.match(user, /^<untrusted>What went wrong\?<\/untrusted>/);
  for (const leak of ['Priya', 'Theo', 'June', 'Warm front light', 'Letter chime', 'reported by', prod.ownerToken]) {
    assert.ok(!JSON.stringify(sent.body).includes(leak), `leaked ${leak}`);
  }
});

test('ask live: an invalid program falls back to the code-built screen, labelled', async (t) => {
  const provider = await fakeProvider({
    pieces: ['root = Answer("Fire it", [main])\nmain = CorrectedSheet("sheet_x", @Go("L1"))'],
  });
  const app = await spawnApp({ ask: liveConfig(provider.url) });
  t.after(async () => { await app.close(); await provider.close(); });
  const { take, prod } = await divergingTake(app);
  const out = await ask(app.base, take.id, 'Fix the calling sheet', prod.ownerToken);
  assert.equal(out.done.mode, 'replay');
  assert.equal(out.done.fallback, 'invalid_output');
  assert.ok(out.done.errors.length > 0);
  assert.match(out.done.program, /main = CorrectedSheet\(/);
  assert.ok(validateProgram(out.done.program, out.facts.facts, { names: [] }).ok);
});

test('ask live: a provider failure falls back, and the page still gets a screen', async (t) => {
  const provider = await fakeProvider({ status: 500 });
  const app = await spawnApp({ ask: liveConfig(provider.url) });
  t.after(async () => { await app.close(); await provider.close(); });
  const { take, prod } = await divergingTake(app);
  const out = await ask(app.base, take.id, 'Planned versus what happened', prod.ownerToken);
  assert.equal(out.done.mode, 'replay');
  assert.equal(out.done.fallback, 'provider_unavailable');
  assert.match(out.done.program, /main = CueTimeline\(/);
});

test('ask: questions are rate limited per take', async (t) => {
  const app = await spawnApp({ ask: { perMinute: 2, delayMs: 0 } });
  t.after(() => app.close());
  const { take, prod } = await divergingTake(app);
  assert.equal((await ask(app.base, take.id, 'a', prod.ownerToken)).res.status, 200);
  assert.equal((await ask(app.base, take.id, 'b', prod.ownerToken)).res.status, 200);
  assert.equal((await ask(app.base, take.id, 'c', prod.ownerToken)).res.status, 429);
});

test('ask: one caller filling the limit does not lock out another', async (t) => {
  const app = await spawnApp({ ask: { perMinute: 1, delayMs: 0 } });
  t.after(() => app.close());
  const { take, prod, sessions } = await divergingTake(app);
  assert.equal((await ask(app.base, take.id, 'a', sessions.sound.sessionToken)).res.status, 200);
  assert.equal((await ask(app.base, take.id, 'b', sessions.sound.sessionToken)).res.status, 429);
  assert.equal((await ask(app.base, take.id, 'c', prod.ownerToken)).res.status, 200);
});

test('ask live: a global live quota falls back to replay instead of spending more', async (t) => {
  const program = 'root = Answer("What went wrong first", [main])\nmain = FirstWrongCue("L1")';
  const provider = await fakeProvider({ pieces: [program] });
  const app = await spawnApp({ ask: liveConfig(provider.url, { livePerMinute: 1 }) });
  t.after(async () => { await app.close(); await provider.close(); });
  const { take, prod } = await divergingTake(app);
  assert.equal((await ask(app.base, take.id, 'What went wrong?', prod.ownerToken)).done.mode, 'live');
  const second = await ask(app.base, take.id, 'What went wrong?', prod.ownerToken);
  assert.equal(second.done.mode, 'replay');
  assert.equal(second.done.fallback, 'live_quota');
  assert.equal(provider.seen.length, 1);
});

test('ask: on a public demo take a made-up bearer does not buy a fresh quota', async (t) => {
  const app = await spawnApp({ ask: { perMinute: 1, delayMs: 0 } });
  t.after(() => app.close());
  const { take, prod } = await divergingTake(app);
  app.db.prepare('UPDATE productions SET is_demo = 1 WHERE id = ?').run(prod.id ?? prod.productionId);
  assert.equal((await ask(app.base, take.id, 'a', 'made-up-one')).res.status, 200);
  assert.equal((await ask(app.base, take.id, 'b', 'made-up-two')).res.status, 429);
  assert.equal((await ask(app.base, take.id, 'c')).res.status, 429);
  assert.equal((await ask(app.base, take.id, 'd', prod.ownerToken)).res.status, 200);
});

test('ask live: public visitors have their own live budget and cannot spend the crew one', async (t) => {
  const program = 'root = Answer("What went wrong first", [main])\nmain = FirstWrongCue("L1")';
  const provider = await fakeProvider({ pieces: [program] });
  const app = await spawnApp({ ask: liveConfig(provider.url, { livePerMinute: 1, livePublicPerMinute: 1 }) });
  t.after(async () => { await app.close(); await provider.close(); });
  const { take, prod } = await divergingTake(app);
  app.db.prepare('UPDATE productions SET is_demo = 1 WHERE id = ?').run(prod.id ?? prod.productionId);
  assert.equal((await ask(app.base, take.id, 'What went wrong?')).done.mode, 'live');
  const publicAgain = await ask(app.base, take.id, 'What went wrong again?', 'made-up');
  assert.equal(publicAgain.done.fallback, 'live_quota');
  assert.equal((await ask(app.base, take.id, 'What went wrong?', prod.ownerToken)).done.mode, 'live');
});

test('live: a remote plain-http provider URL is refused before any request', async () => {
  const realFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error('should not fetch'); };
  try {
    const run = streamCompletion({ baseUrl: 'http://provider.example/v1', model: 'm', apiKey: 'test-key-not-real', timeoutMs: 1000 }, 's', 'u');
    await assert.rejects(run.next(), /https/);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('live: an endless line with no newline is cut off without waiting for the end', async (t) => {
  const server = http.createServer((req, res) => {
    req.resume();
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`data: ${'x'.repeat(200_000)}`); // never ends
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise((r) => server.close(r)); });
  const run = streamCompletion({ baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'm', apiKey: 'k', timeoutMs: 4000 }, 's', 'u');
  await assert.rejects(run.next(), /too large|too long/);
});
