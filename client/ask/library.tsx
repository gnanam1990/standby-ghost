import './privateRenderer';
import { createContext, useContext, type ReactNode } from 'react';
import { createLibrary, defineComponent, useIsStreaming, useTriggerAction } from '@openuidev/react-lang';
import {
  ASK_ACTIONS,
  DESCRIPTIONS,
  answerProps,
  correctedSheetProps,
  cueTimelineProps,
  evidenceGapProps,
  firstWrongCueProps,
  noteProps,
  takeCompareProps,
  unresolvedListProps,
  type NoteTone,
} from '../../src/ask/spec';
import type { AskFacts } from '../../src/ask/types';

/*
 * React renderers for the Ask spec (src/ask/spec.ts). Programs carry ids
 * only; every component looks its values up in AskFactsContext, which the
 * server computed with the existing replay code. A component whose id is not
 * in the facts renders nothing.
 *
 * Layout follows the house order for an answer: hero (verdict, cue light,
 * subject, one key figure), notices, a KPI strip, then the blocks in the
 * program's order, with the one action at the end of its block. Every
 * status is a cue-light chip: an icon and a word, never colour alone.
 */

export const AskFactsContext = createContext<AskFacts | null>(null);
const useFacts = () => useContext(AskFactsContext);

const short = (id: string) => id.slice(-6);

type Tone = 'standby' | 'go' | 'missed' | 'recovered' | 'unknown' | 'wait';

function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className="cue-chip" data-cue={tone}>
      {children}
    </span>
  );
}

function Lane({ lane }: { lane: string }) {
  return <span className={`badge ${lane}`}>{lane}</span>;
}

function Card({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  return (
    <div className="ask-block" role="group" aria-label={label}>
      <h4 className="ask-block-title">{title}</h4>
      {children}
    </div>
  );
}

/** A labelled cell, so the sheet can stack into rows in a narrow column. */
function Td({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <td data-label={label} className={className}>
      {children}
    </td>
  );
}

const isNote = (node: unknown) => (node as { typeName?: unknown } | null)?.typeName === 'Note';

/** Hero: the verdict sentence, its cue light, the subject and one key figure. */
function AnswerHero({ title }: { title: string }) {
  const f = useFacts();
  const d = f?.divergence;
  return (
    <header className="ask-hero">
      <div className="hero-row">
        {d ? <Chip tone="missed">missed cue order</Chip> : <Chip tone="go">clean take</Chip>}
        {f && (
          <span className="hero-meta">
            Take {short(f.takeId)} · {f.status} · epoch {f.epoch}
          </span>
        )}
      </div>
      <h3>{title}</h3>
      {f && (
        <div className="hero-figure">
          {d ? (
            <>
              <b>seq {d.seq}</b>
              <span>
                first wrong cue: {d.cueId} (needs {d.violatedEdge.from} first)
              </span>
            </>
          ) : (
            <>
              <b>{f.observed.length}</b>
              <span>recorded steps, all in calling order</span>
            </>
          )}
        </div>
      )}
    </header>
  );
}

/** KPI strip: three counts from the facts, equal width and height. */
function AnswerFigures() {
  const f = useFacts();
  if (!f) return null;
  const recorded = new Set(f.observed.map((o) => o.cueId)).size;
  const items: [string, number][] = [
    ['Planned', f.expectedOrder.length],
    ['Recorded', recorded],
    ['Unresolved', f.unresolved.length],
  ];
  return (
    <div className="ask-kpis" role="group" aria-label="Take in figures">
      {items.map(([label, value]) => (
        <div className="kpi" key={label}>
          <span className="overline">{label}</span>
          <span className="kpi-value">{value}</span>
        </div>
      ))}
    </div>
  );
}

const Answer = defineComponent({
  name: 'Answer',
  description: DESCRIPTIONS.Answer,
  props: answerProps,
  component: function AnswerView({ props, renderNode }) {
    const blocks = Array.isArray(props.blocks) ? props.blocks : [];
    const notes = blocks.filter(isNote);
    const rest = blocks.filter((b) => !isNote(b));
    return (
      <article className="ask-answer" aria-label={props.title}>
        <AnswerHero title={props.title} />
        {notes.length > 0 && renderNode(notes)}
        <AnswerFigures />
        {renderNode(rest)}
      </article>
    );
  },
});

const NOTE_CHIP: Record<NoteTone, [Tone, string]> = {
  info: ['unknown', 'note'],
  warn: ['standby', 'check'],
  ok: ['go', 'clear'],
};

const Note = defineComponent({
  name: 'Note',
  description: DESCRIPTIONS.Note,
  props: noteProps,
  component: function NoteView({ props }) {
    const tone = props.tone ?? 'info';
    const [chipTone, word] = NOTE_CHIP[tone];
    return (
      <p className={`ask-note ${tone}`}>
        <Chip tone={chipTone}>{word}</Chip>
        <span>{props.text}</span>
      </p>
    );
  },
});

const FirstWrongCue = defineComponent({
  name: 'FirstWrongCue',
  description: DESCRIPTIONS.FirstWrongCue,
  props: firstWrongCueProps,
  component: function FirstWrongCueView({ props }) {
    const d = useFacts()?.divergence;
    if (!d || d.cueId !== props.cueId) return null;
    return (
      <Card label="First wrong cue" title="First wrong cue">
        <p className="ask-big">
          <strong className="mono">{d.cueId}</strong> <Chip tone="missed">missed</Chip> <Lane lane={d.lane} />
          <span className="muted small">recorded at seq {d.seq}</span>
        </p>
        <p className="small">
          Required predecessor: <strong className="mono">{d.violatedEdge.from}</strong> →{' '}
          <span className="mono">{d.violatedEdge.to}</span>
        </p>
        <p data-testid="ask-explanation">{d.explanation}</p>
        <p className="muted small">From the replay of the durable event log. Nothing here is a guess.</p>
      </Card>
    );
  },
});

const CueTimeline = defineComponent({
  name: 'CueTimeline',
  description: DESCRIPTIONS.CueTimeline,
  props: cueTimelineProps,
  component: function CueTimelineView({ props }) {
    const f = useFacts();
    if (!f || f.takeId !== props.takeId) return null;
    const lanes = new Map(f.cues.map((c) => [c.id, c.lane]));
    return (
      <Card label="Planned versus recorded" title="Planned versus recorded">
        <div className="table-scroll">
          <table className="sheet stack-cq">
            <caption className="sr-only">Planned calling order against the recorded sequence</caption>
            <thead>
              <tr>
                <th className="cue-no" scope="col">#</th>
                <th scope="col">Cue</th>
                <th scope="col">Lane</th>
                <th scope="col">Recorded at seq</th>
                <th scope="col">Note</th>
              </tr>
            </thead>
            <tbody>
              {f.expectedOrder.map((cueId, i) => {
                const seqs = f.observed.filter((o) => o.cueId === cueId).map((o) => o.seq);
                const wrong = f.divergence?.cueId === cueId;
                return (
                  <tr key={cueId} className={wrong ? 'is-missed' : undefined}>
                    <td className="cue-no">{i + 1}</td>
                    <Td label="Cue" className="cue-id">{cueId}</Td>
                    <Td label="Lane">
                      <Lane lane={lanes.get(cueId) ?? ''} />
                    </Td>
                    <Td label="Seq">{seqs.join(', ') || '—'}</Td>
                    <Td label="Note">
                      {wrong ? (
                        <Chip tone="missed">first divergence</Chip>
                      ) : seqs.length ? (
                        <Chip tone="go">recorded</Chip>
                      ) : (
                        <Chip tone="unknown">not observed</Chip>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    );
  },
});

const UnresolvedList = defineComponent({
  name: 'UnresolvedList',
  description: DESCRIPTIONS.UnresolvedList,
  props: unresolvedListProps,
  component: function UnresolvedListView({ props }) {
    const f = useFacts();
    // Keep the order the program asked for: most important first.
    const all = f?.unresolved ?? [];
    const rows = [...new Set(props.cueIds)].flatMap((id) => all.filter((u) => u.cueId === id));
    if (!rows.length) return null;
    return (
      <Card label="Unobserved outcomes" title="Unobserved outcomes">
        <ul className="plain">
          {rows.map((u) => (
            <li key={`${u.cueId}-${u.state}`}>
              <span className="hero-row">
                <strong className="mono">{u.cueId}</strong> <Chip tone="unknown">no record</Chip> <Lane lane={u.lane} />
              </span>
              <span className="note-text">{u.detail}</span>
            </li>
          ))}
        </ul>
      </Card>
    );
  },
});

const EvidenceGap = defineComponent({
  name: 'EvidenceGap',
  description: DESCRIPTIONS.EvidenceGap,
  props: evidenceGapProps,
  component: function EvidenceGapView({ props }) {
    const d = useFacts()?.divergence;
    if (!d || d.cueId !== props.cueId) return null;
    return (
      <Card label="Evidence gaps" title={`What the record cannot show about ${d.cueId}`}>
        <ul className="plain">
          {d.observationGaps.map((g) => (
            <li key={g}>{g}</li>
          ))}
        </ul>
        <p className="muted small">An absent observation is an evidence gap, not proof that a cue failed.</p>
      </Card>
    );
  },
});

const CorrectedSheet = defineComponent({
  name: 'CorrectedSheet',
  description: DESCRIPTIONS.CorrectedSheet,
  props: correctedSheetProps,
  component: function CorrectedSheetView({ props }) {
    const f = useFacts();
    const trigger = useTriggerAction();
    // The action only counts on the final, validated program.
    const streaming = useIsStreaming();
    const sheet = f?.sheet;
    if (!f || !sheet || sheet.id !== props.sheetId) return null;
    const changed = new Map(sheet.changes.map((c) => [c.cueId, c]));
    const byId = new Map(f.cues.map((c) => [c.id, c]));
    return (
      <Card label="Proposed corrected calling sheet" title="Proposed corrected calling sheet">
        <p className="hero-row">
          <span className="badge proposal">Proposal · not saved</span>
          <span className="muted small">based on revision {short(sheet.basedOnRevisionId)}</span>
        </p>
        <p className="small">{sheet.rule}</p>
        <div className="table-scroll">
          <table className="sheet stack-cq">
            <caption className="sr-only">Proposed calling order; changed cues are marked</caption>
            <thead>
              <tr>
                <th className="cue-no" scope="col">#</th>
                <th scope="col">Cue</th>
                <th scope="col">Lane</th>
                <th scope="col">After</th>
                <th scope="col">Label</th>
              </tr>
            </thead>
            <tbody>
              {sheet.callingOrder.map((id, i) => {
                const cue = byId.get(id);
                const change = changed.get(id);
                const after = change ? change.after : (cue?.deps ?? []);
                return (
                  <tr key={id} className={change ? 'is-changed' : undefined}>
                    <td className="cue-no">{i + 1}</td>
                    <Td label="Cue" className="cue-id">{id}</Td>
                    <Td label="Lane">
                      <Lane lane={cue?.lane ?? ''} />
                    </Td>
                    <Td label="After">
                      {after.join(', ') || '—'}
                      {change && (
                        <>
                          {' '}
                          <Chip tone="recovered">changed</Chip>
                          <span className="note-text">was {change.before.join(', ') || '—'}</span>
                        </>
                      )}
                    </Td>
                    <Td label="Label">{cue?.label ?? ''}</Td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          Only the owner's revision form can save this, with an approval note. Ask never saves.
        </p>
        {props.onPropose && (
          <div className="ask-actions">
            <button
              type="button"
              className="primary ask-propose"
              disabled={streaming}
              onClick={() => trigger('ProposeRevision', undefined, props.onPropose)}
            >
              Open in the revision form
            </button>
          </div>
        )}
      </Card>
    );
  },
});

const TakeCompare = defineComponent({
  name: 'TakeCompare',
  description: DESCRIPTIONS.TakeCompare,
  props: takeCompareProps,
  component: function TakeCompareView({ props }) {
    const f = useFacts();
    const rows = props.takeIds
      .map((id) => f?.takes.find((t) => t.takeId === id))
      .filter((t): t is NonNullable<typeof t> => !!t);
    if (!f || rows.length < 2) return null;
    return (
      <Card label="Compare takes" title="Compare takes">
        <ul className="plain">
          {rows.map((t) => (
            <li key={t.takeId}>
              <span className="hero-row">
                <strong className="mono">{short(t.takeId)}</strong>
                {t.takeId === f.takeId && <span className="muted small">(this take)</span>}
                {t.divergence ? (
                  <Chip tone="missed">
                    {t.divergence.cueId} at seq {t.divergence.seq}
                  </Chip>
                ) : (
                  <Chip tone="go">no divergence</Chip>
                )}
              </span>
              <span className="note-text">
                {t.status} · revision {short(t.scriptRevisionId)} · {t.eventCount} events · {t.unresolvedCount}{' '}
                unobserved
              </span>
            </li>
          ))}
        </ul>
      </Card>
    );
  },
});

export const askLibrary = createLibrary({
  root: 'Answer',
  components: [Answer, Note, FirstWrongCue, CueTimeline, UnresolvedList, EvidenceGap, CorrectedSheet, TakeCompare],
  actions: ASK_ACTIONS,
});
