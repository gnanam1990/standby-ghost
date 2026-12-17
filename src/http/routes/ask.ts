import { createHash } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { HttpError, Router, bearer } from '../router.js';
import { canReadTake } from '../../domain/authz.js';
import { getTake } from '../../domain/takes.js';
import type { AskConfig } from '../../config.js';
import { buildAskFacts } from '../../ask/facts.js';
import { streamCompletion } from '../../ask/live.js';
import {
  classifyIntent,
  extractProgram,
  modelInput,
  replayProgram,
  systemPrompt,
  validateProgram,
  type Intent,
} from '../../ask/program.js';
import type { AskDone, AskFacts } from '../../ask/types.js';

/*
 * POST /api/takes/:id/ask — the OpenUI "Ask" section of the review page.
 * Server-sent events:
 *   facts  { facts, digest, mode }  every value the answer may show, computed by existing code
 *   delta  { text }                 pieces of the OpenUI Lang program as they arrive
 *   done   { mode, intent, program, fallback?, errors? }  the validated program to render
 * Live mode asks the model to pick and order components. Replay mode (no
 * key) streams the code-built program. A provider failure or an invalid
 * program falls back to the code-built program, labelled. Nothing here
 * writes: no events, no revisions, no takes.
 */

const MAX_QUESTION = 500;
const MINUTE_MS = 60_000;
const MAX_TRACKED_KEYS = 1_000;

function parseQuestion(body: unknown): string {
  const raw = body && typeof body === 'object' ? (body as { question?: unknown }).question : undefined;
  const question = typeof raw === 'string' ? raw.trim() : '';
  if (question.length === 0 || question.length > MAX_QUESTION) {
    throw new HttpError(422, 'invalid_input', `question must be 1 to ${MAX_QUESTION} characters`);
  }
  return question;
}

function rateLimiter(perMinute: number) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const now = Date.now();
    if (hits.size > MAX_TRACKED_KEYS) {
      for (const [k, times] of hits) if (times.every((t) => now - t >= MINUTE_MS)) hits.delete(k);
    }
    const recent = (hits.get(key) ?? []).filter((t) => now - t < MINUTE_MS);
    if (recent.length >= perMinute) return false;
    hits.set(key, [...recent, now]);
    return true;
  };
}

/**
 * Who is asking, for the rate limit. A verified owner or room member is keyed
 * by a hash of their token. A public reader is keyed by remote address: on a
 * demo take the bearer is never checked, so a made-up one must not buy a
 * fresh quota. One caller filling the limit cannot lock out the crew.
 */
function callerKey(viewer: AskFacts['viewer'], token: string | null, remote: string | undefined): string {
  return viewer !== 'public' && token
    ? `t:${createHash('sha256').update(token).digest('hex').slice(0, 32)}`
    : `ip:${remote ?? 'unknown'}`;
}

type Send = (event: 'facts' | 'delta' | 'done', data: unknown) => void;

function sse(res: ServerResponse): Send {
  return (event, data) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Streams a code-built program line by line, so the screen builds in front of the reviewer. */
async function streamReplay(send: Send, program: string, delayMs: number, signal: AbortSignal) {
  for (const text of program.split(/(?<=\n)/)) {
    if (signal.aborted) return;
    send('delta', { text });
    if (delayMs > 0) await sleep(delayMs);
  }
}

interface LiveInput {
  ask: AskConfig;
  question: string;
  intent: Intent;
  facts: AskFacts;
  names: string[];
  signal: AbortSignal;
}

/** Streams the model's pieces through, then validates the whole program against the facts. */
async function streamLive(send: Send, i: LiveInput): Promise<AskDone> {
  const fallback = replayProgram(i.intent, i.facts);
  let text = '';
  try {
    const pieces = streamCompletion(
      {
        baseUrl: i.ask.baseUrl,
        model: i.ask.model ?? '',
        apiKey: i.ask.apiKey ?? '',
        timeoutMs: i.ask.timeoutMs,
        signal: i.signal,
      },
      systemPrompt(),
      modelInput(i.question, i.intent, i.facts, i.names),
    );
    for await (const piece of pieces) {
      if (i.signal.aborted) break;
      text += piece;
      send('delta', { text: piece });
    }
  } catch (e) {
    console.error('[ask] provider failed:', e instanceof Error ? e.message : 'unknown');
    return { mode: 'replay', intent: i.intent, program: fallback, fallback: 'provider_unavailable' };
  }
  const program = extractProgram(text);
  const check = validateProgram(program, i.facts, { names: i.names });
  return check.ok
    ? { mode: 'live', intent: i.intent, program }
    : { mode: 'replay', intent: i.intent, program: fallback, fallback: 'invalid_output', errors: [...check.errors] };
}

export function registerAskRoutes(router: Router, db: DatabaseSync, ask: AskConfig): void {
  const allow = rateLimiter(ask.perMinute);
  const allowLive = rateLimiter(ask.livePerMinute);
  const allowLivePublic = rateLimiter(ask.livePublicPerMinute);
  const live = !ask.forceReplay && !!ask.apiKey && !!ask.model;

  router.add('POST', '/api/takes/:id/ask', async (ctx) => {
    const take = getTake(db, ctx.params.id!);
    if (!take) throw new HttpError(404, 'not_found', 'unknown take');
    const token = bearer(ctx.req);
    if (!canReadTake(db, take, token)) {
      throw new HttpError(403, 'forbidden', 'owner or authorized room role required');
    }
    const question = parseQuestion(ctx.body);
    // Facts are a read; they come first so the limit knows who is verified.
    const { facts, names } = buildAskFacts(db, take, token);
    if (!allow(`${take.id}|${callerKey(facts.viewer, token, ctx.req.socket.remoteAddress)}`)) {
      throw new HttpError(429, 'rate_limited', 'Too many questions. Wait a minute.');
    }
    const intent = classifyIntent(question);
    const digest = createHash('sha256').update(JSON.stringify(facts)).digest('hex');
    // The server-wide live budget is checked before any header, so a spent budget is never labelled live.
    const useLive = live && (facts.viewer === 'public' ? allowLivePublic('live') : allowLive('live'));
    const mode = useLive ? 'live' : 'replay';
    const res = ctx.res;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'x-facts-digest': digest,
      'x-mode': mode,
    });
    const upstream = new AbortController();
    res.on('close', () => upstream.abort());
    const send = sse(res);
    send('facts', { facts, digest, mode });

    let done: AskDone;
    if (useLive) {
      done = await streamLive(send, { ask, question, intent, facts, names, signal: upstream.signal });
    } else {
      // A spent live budget answers from code, labelled, at no cost.
      done = { mode: 'replay', intent, program: replayProgram(intent, facts), ...(live ? { fallback: 'live_quota' as const } : {}) };
      await streamReplay(send, done.program, ask.delayMs, upstream.signal);
    }
    send('done', done);
    res.end();
  });
}
