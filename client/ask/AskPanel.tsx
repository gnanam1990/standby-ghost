import './privateRenderer';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Renderer, type ActionEvent } from '@openuidev/react-lang';
import { ACTION_NAMES } from '../../src/ask/spec';
import type { AskDone, AskEvent, AskFacts, AskMode } from '../../src/ask/types';
import { AskFactsContext, askLibrary } from './library';
import { AskError, askStream } from './askStream';

/** The demo questions; any other question works too. */
export const ASK_SUGGESTIONS = [
  'Which cue went wrong at the entrance?',
  'Planned versus what happened',
  "What couldn't you observe?",
  'Fix the calling sheet',
  'Compare with the other take',
] as const;

const FALLBACK_LABEL: Record<NonNullable<AskDone['fallback']>, string> = {
  provider_unavailable: 'model unavailable',
  invalid_output: 'model output rejected',
  live_quota: 'live quota used up',
};

/** Strips a code fence the model may open with, so the streaming preview can still parse. */
const unfence = (text: string) => text.replace(/^\s*```[^\n]*\n?/, '').replace(/```\s*$/, '');

function modeLabel(done: AskDone | null): { live: boolean; text: string } {
  if (!done) return { live: false, text: 'Streaming…' };
  if (done.mode === 'live') return { live: true, text: 'Generated live · every value from the replay' };
  const why = done.fallback ? ` (${FALLBACK_LABEL[done.fallback]})` : ' · no model';
  return { live: false, text: `Replay layout${why} · every value from the replay` };
}

/** Narrows a renderer event to the one navigation action with its sheet id; anything else is dropped. */
function toProposal(event: ActionEvent): string | null {
  if (!(ACTION_NAMES as readonly string[]).includes(event.type)) return null;
  const sheetId = (event.params ?? {}).sheetId;
  return typeof sheetId === 'string' ? sheetId : null;
}

export function AskPanel({ takeId, token }: { takeId: string; token: string | null }) {
  const [question, setQuestion] = useState('');
  const [asked, setAsked] = useState<string | null>(null);
  const [facts, setFacts] = useState<AskFacts | null>(null);
  const [mode, setMode] = useState<AskMode | null>(null);
  const [preview, setPreview] = useState('');
  const [done, setDone] = useState<AskDone | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  async function ask(q: string) {
    const text = q.trim();
    if (!text) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setAsked(text);
    setFacts(null);
    setMode(null);
    setPreview('');
    setDone(null);
    setError(null);
    let gotDone = false;
    const onEvent = (e: AskEvent) => {
      if (e.event === 'facts') {
        setFacts(e.data.facts);
        setMode(e.data.mode);
      } else if (e.event === 'delta') {
        setPreview((p) => p + e.data.text);
      } else {
        gotDone = true;
        setDone(e.data);
      }
    };
    try {
      await askStream(takeId, text, token, onEvent, controller.signal);
      if (!gotDone && !controller.signal.aborted) setError('The answer was cut off. Try again.');
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(
        e instanceof AskError && e.status === 429
          ? 'Too many questions. Wait a minute and ask again.'
          : 'Could not reach the review server. Try again.',
      );
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void ask(question);
  }

  // The Renderer may keep the first onAction it was given, so the handler
  // reads the latest answer through refs instead of a stale closure.
  const doneRef = useRef<AskDone | null>(null);
  const factsRef = useRef<AskFacts | null>(null);
  doneRef.current = done;
  factsRef.current = facts;

  function onAction(event: ActionEvent) {
    // Actions work only on the final, validated program, and they only open the existing form.
    const current = factsRef.current;
    const sheetId = doneRef.current ? toProposal(event) : null;
    const sheet = current?.sheet;
    if (!sheetId || !sheet || sheet.id !== sheetId || current?.viewer !== 'owner') return;
    document.dispatchEvent(
      new CustomEvent('sg:propose-revision', { detail: { sheetId: sheet.id, csv: sheet.csv } }),
    );
  }

  const streaming = asked !== null && done === null && error === null;
  // Live deltas are unvalidated model text, so only replay (code-built) deltas render before done.
  const program = done ? done.program : mode === 'replay' ? unfence(preview) : '';
  const label = modeLabel(done);

  return (
    <div className="ask-panel">
      <p className="muted small">
        OpenUI picks and orders the screen. The replay code supplies every value. Ask never drives
        sound or lights and never saves a revision.
      </p>
      <form className="row" onSubmit={onSubmit}>
        <label htmlFor="ask-question" className="ask-grow">
          Ask about this take
          <input
            id="ask-question"
            type="text"
            maxLength={500}
            placeholder="Which cue went wrong? What couldn't you observe?"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
        </label>
        <button className="primary" type="submit" disabled={!question.trim() || streaming}>
          Ask
        </button>
      </form>
      <div className="ask-suggestions" role="group" aria-label="Example questions">
        {ASK_SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={streaming}
            onClick={() => {
              setQuestion(s);
              void ask(s);
            }}
          >
            {s}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="status-line error">
          {error}
        </p>
      )}
      {asked && !error && (
        <div aria-live="polite" aria-busy={streaming}>
          <p className="ask-asked">
            <span className="muted small">You asked: “{asked}”</span>{' '}
            <span data-testid="ask-mode" className={`badge ${label.live ? 'ask-live' : 'ask-replay'}`}>
              {label.text}
            </span>
          </p>
          <div data-testid="ask-answer">
            <AskFactsContext.Provider value={facts}>
              {streaming && !program && <p className="muted small">Building the answer…</p>}
              {facts && program && (
                <Renderer response={program} library={askLibrary} isStreaming={streaming} onAction={onAction} />
              )}
            </AskFactsContext.Provider>
          </div>
          {done && (
            <details className="small muted">
              <summary>View OpenUI Lang</summary>
              <pre data-testid="openui-source" className="ask-source">
                {done.program}
              </pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
