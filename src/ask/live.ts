import { MAX_PROGRAM_CHARS } from './program.js';

/*
 * One streaming OpenAI-compatible chat completion against Thesys (or
 * MODEL_BASE_URL): no tools, no retries, bounded in time and size. It yields
 * text pieces as they arrive. The route validates the whole program at the
 * end, so nothing here is trusted.
 */

export interface LiveOptions {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
  /** Aborts the upstream request when the reviewer's connection goes away. */
  signal?: AbortSignal;
}

const MAX_STREAM_CHARS = MAX_PROGRAM_CHARS * 2;
/** One SSE line may not grow past this, even before it parses. */
const MAX_LINE_CHARS = 64_000;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The key and question go only over https; plain http is for a local stand-in. */
function providerUrl(baseUrl: string): string {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new ProviderError('provider URL is not valid');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname))) {
    throw new ProviderError('provider URL must use https');
  }
  return `${baseUrl.replace(/\/$/, '')}/chat/completions`;
}

export class ProviderError extends Error {}

function deltaOf(line: string): string | null {
  if (!line.startsWith('data:')) return null;
  const payload = line.slice(5).trim();
  if (!payload || payload === '[DONE]') return null;
  try {
    const json = JSON.parse(payload) as { choices?: { delta?: { content?: unknown } }[] };
    const content = json.choices?.[0]?.delta?.content;
    return typeof content === 'string' ? content : null;
  } catch {
    throw new ProviderError('provider sent a malformed stream event');
  }
}

export async function* streamCompletion(o: LiveOptions, system: string, user: string): AsyncGenerator<string> {
  const endpoint = providerUrl(o.baseUrl);
  const timeout = AbortSignal.timeout(o.timeoutMs);
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${o.apiKey}` },
    body: JSON.stringify({
      model: o.model,
      stream: true,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: o.signal ? AbortSignal.any([timeout, o.signal]) : timeout,
  });
  if (!res.ok || !res.body) throw new ProviderError(`provider status ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let total = 0;
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = done ? '' : (lines.pop() ?? '');
      if (buffer.length > MAX_LINE_CHARS) throw new ProviderError('provider stream line too long');
      for (const line of lines) {
        const piece = deltaOf(line.trim());
        if (!piece) continue;
        total += piece.length;
        if (total > MAX_STREAM_CHARS) throw new ProviderError('provider response too large');
        yield piece;
      }
      if (done) {
        finished = true;
        return;
      }
    }
  } finally {
    // Stopping early closes the upstream stream so it stops spending tokens.
    if (!finished) await reader.cancel().catch(() => undefined);
  }
}
