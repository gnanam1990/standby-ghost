import type { AskEvent } from '../../src/ask/types';

/*
 * Reads POST /api/takes/:id/ask: server-sent events over a POST, so
 * EventSource cannot be used. The token is the same one the review page
 * already uses for the replay.
 */

export class AskError extends Error {
  constructor(readonly status: number) {
    super(`ask failed with ${status}`);
  }
}

function parseBlock(block: string): AskEvent | null {
  let event = 'message';
  const data: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (!data.length || !['facts', 'delta', 'done'].includes(event)) return null;
  return { event, data: JSON.parse(data.join('\n')) } as AskEvent;
}

export async function askStream(
  takeId: string,
  question: string,
  token: string | null,
  onEvent: (e: AskEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`/api/takes/${encodeURIComponent(takeId)}/ask`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ question }),
    cache: 'no-store',
    signal,
  });
  if (!res.ok || !res.body) throw new AskError(res.status);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/g, '\n');
    const blocks = buffer.split('\n\n');
    buffer = done ? '' : (blocks.pop() ?? '');
    for (const block of blocks) {
      const ev = parseBlock(block);
      if (ev) onEvent(ev);
    }
    if (done) return;
  }
}
