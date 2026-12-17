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
 */

export const AskFactsContext = createContext<AskFacts | null>(null);
const useFacts = () => useContext(AskFactsContext);

const short = (id: string) => id.slice(-6);

function Lane({ lane }: { lane: string }) {
  return <span className={`badge ${lane}`}>{lane}</span>;
}

function Card({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  return (
    <div className="panel ask-card" role="group" aria-label={label}>
      <h4 className="ask-card-title">{title}</h4>
      {children}
    </div>
  );
}

const TONE_MARK: Record<NoteTone, string> = { info: 'i', warn: '!', ok: '✓' };

const Answer = defineComponent({
  name: 'Answer',
  description: DESCRIPTIONS.Answer,
  props: answerProps,
  component: function AnswerView({ props, renderNode }) {
    return (
      <div className="ask-answer" aria-label={props.title}>
        <h3>{props.title}</h3>
        {renderNode(props.blocks)}
      </div>
    );
  },
});

const Note = defineComponent({
  name: 'Note',
  description: DESCRIPTIONS.Note,
  props: noteProps,
  component: function NoteView({ props }) {
    const tone = props.tone ?? 'info';
    return (
      <p className={`ask-note ${tone}`}>
        <span aria-hidden="true" className="ask-note-mark">
          {TONE_MARK[tone]}
        </span>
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
          <strong>{d.cueId}</strong> <Lane lane={d.lane} />{' '}
          <span className="muted small">recorded at seq {d.seq}</span>
        </p>
        <p className="small">
          Required predecessor: <strong>{d.violatedEdge.from}</strong> → {d.violatedEdge.to}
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
        <table className="ask-table">
          <thead>
            <tr>
              <th>Planned</th>
              <th>Cue</th>
              <th>Lane</th>
              <th>Recorded at seq</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody>
            {f.expectedOrder.map((cueId, i) => {
              const seqs = f.observed.filter((o) => o.cueId === cueId).map((o) => o.seq);
              const wrong = f.divergence?.cueId === cueId;
              return (
                <tr key={cueId} className={wrong ? 'ask-wrong' : undefined}>
                  <td>{i + 1}</td>
                  <td>{cueId}</td>
                  <td>
                    <Lane lane={lanes.get(cueId) ?? ''} />
                  </td>
                  <td>{seqs.join(', ') || '—'}</td>
                  <td>{wrong ? 'first divergence' : seqs.length ? 'recorded' : 'not observed'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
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
              <strong>{u.cueId}</strong> <Lane lane={u.lane} /> {u.detail}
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
        <p>
          <span className="badge ask-proposal">Proposal · not saved</span>{' '}
          <span className="muted small">based on revision {short(sheet.basedOnRevisionId)}</span>
        </p>
        <p className="small">{sheet.rule}</p>
        <table className="ask-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Cue</th>
              <th>Lane</th>
              <th>After</th>
              <th>Label</th>
            </tr>
          </thead>
          <tbody>
            {sheet.callingOrder.map((id, i) => {
              const cue = byId.get(id);
              const change = changed.get(id);
              const after = change ? change.after : (cue?.deps ?? []);
              return (
                <tr key={id} className={change ? 'ask-changed' : undefined}>
                  <td>{i + 1}</td>
                  <td>{id}</td>
                  <td>
                    <Lane lane={cue?.lane ?? ''} />
                  </td>
                  <td>
                    {after.join(', ') || '—'}
                    {change && <span className="muted small"> (was {change.before.join(', ') || '—'})</span>}
                  </td>
                  <td>{cue?.label ?? ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {props.onPropose && (
          <button
            type="button"
            className="primary ask-propose"
            disabled={streaming}
            onClick={() => trigger('ProposeRevision', undefined, props.onPropose)}
          >
            Open in the revision form
          </button>
        )}
        <p className="muted small">
          Only the owner's revision form can save this, with an approval note. Ask never saves.
        </p>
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
        <table className="ask-table">
          <thead>
            <tr>
              <th>Take</th>
              <th>Revision</th>
              <th>Status</th>
              <th>Events</th>
              <th>Unobserved</th>
              <th>First divergence</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.takeId}>
                <td>
                  {short(t.takeId)}
                  {t.takeId === f.takeId ? ' (this take)' : ''}
                </td>
                <td>{short(t.scriptRevisionId)}</td>
                <td>{t.status}</td>
                <td>{t.eventCount}</td>
                <td>{t.unresolvedCount}</td>
                <td>{t.divergence ? `${t.divergence.cueId} at seq ${t.divergence.seq}` : 'none'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    );
  },
});

export const askLibrary = createLibrary({
  root: 'Answer',
  components: [Answer, Note, FirstWrongCue, CueTimeline, UnresolvedList, EvidenceGap, CorrectedSheet, TakeCompare],
  actions: ASK_ACTIONS,
});
