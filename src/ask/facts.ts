import type { DatabaseSync } from 'node:sqlite';
import { getReplay, type ReplayResult } from '../domain/replay.js';
import { loadCues } from '../domain/engine.js';
import { topoOrder, type CueDef } from '../domain/script.js';
import { listTakes, type Take } from '../domain/takes.js';
import { isOwner } from '../domain/store.js';
import { memberBySession, roomRoster } from '../domain/rooms.js';
import { buildCorrectedSheet } from './sheet.js';
import { MAX_COMPARE } from './spec.js';
import type { AskFacts, CueFact, TakeSummaryFact, Viewer } from './types.js';

/*
 * The Query tools. Each one is a thin call into existing code and returns
 * plain JSON with ids. The ask route runs them all for the take, after the
 * read check, and the result is the only data an answer may show.
 */

/** get_replay: the existing ghost replay for one take. */
export const getReplayTool = (db: DatabaseSync, takeId: string): ReplayResult => getReplay(db, takeId);

/** get_script: the cues of the revision the take is pinned to. */
export function getScriptTool(cues: readonly CueDef[]): CueFact[] {
  return cues.map((c) => ({
    id: c.id,
    lane: c.lane,
    label: c.label,
    deps: [...c.deps],
    trigger: c.trigger,
  }));
}

/** get_expected_order: the planned calling order. */
export const getExpectedOrderTool = (cues: readonly CueDef[]): string[] => topoOrder([...cues]);

function summarize(take: Take, r: ReplayResult): TakeSummaryFact {
  return {
    takeId: take.id,
    scriptRevisionId: take.scriptRevisionId,
    status: r.status,
    epoch: r.epoch,
    eventCount: r.events.length,
    observedCount: r.observed.length,
    unresolvedCount: r.unresolved.length,
    divergence: r.firstDivergence ? { cueId: r.firstDivergence.cueId, seq: r.firstDivergence.seq } : null,
  };
}

/**
 * compare_takes: this take, then the most recent other takes in the same
 * room — the same summaries GET /api/takes/:id/compare returns.
 */
export function compareTakesTool(db: DatabaseSync, take: Take, replay: ReplayResult): TakeSummaryFact[] {
  const others = listTakes(db, take.roomId)
    .filter((t) => t.id !== take.id)
    .reverse()
    .slice(0, MAX_COMPARE - 1);
  return [summarize(take, replay), ...others.map((t) => summarize(t, getReplay(db, t.id)))];
}

/** The role comes from the credentials on the request, never from the question. */
function viewerOf(db: DatabaseSync, take: Take, token: string | null): Viewer {
  const room = db.prepare('SELECT production_id FROM rooms WHERE id = ?').get(take.roomId) as
    | { production_id: string }
    | undefined;
  if (room && isOwner(db, room.production_id, token)) return 'owner';
  const member = memberBySession(db, token);
  return member && member.roomId === take.roomId ? 'member' : 'public';
}

export interface BuiltFacts {
  facts: AskFacts;
  /** People's names in this room. Never sent to the model; model text may not use them. */
  names: string[];
}

export function buildAskFacts(db: DatabaseSync, take: Take, token: string | null): BuiltFacts {
  const replay = getReplayTool(db, take.id);
  const cueDefs = loadCues(db, take.scriptRevisionId);
  const { sheet, blockedReason } = buildCorrectedSheet(cueDefs, replay);
  const div = replay.firstDivergence;
  const facts: AskFacts = {
    takeId: take.id,
    status: replay.status,
    epoch: replay.epoch,
    scriptRevisionId: take.scriptRevisionId,
    viewer: viewerOf(db, take, token),
    cues: getScriptTool(cueDefs),
    expectedOrder: getExpectedOrderTool(cueDefs),
    observed: replay.observed.map((o) => ({
      seq: o.seq,
      cueId: o.cueId,
      kind: o.kind,
      actorRole: o.actorRole,
      observedAt: o.observedAt,
    })),
    divergence: div
      ? {
          seq: div.seq,
          cueId: div.cueId,
          lane: replay.lanes[div.cueId] ?? '',
          actorRole: div.actorRole,
          violatedEdge: { ...div.violatedEdge },
          reason: div.reason,
          explanation: div.explanation,
          observationGaps: [...div.observationGaps],
        }
      : null,
    unresolved: replay.unresolved.map((u) => ({ ...u })),
    takes: compareTakesTool(db, take, replay),
    sheet,
    sheetBlockedReason: blockedReason,
  };
  const names = [
    ...new Set([
      ...replay.events.map((e) => e.actorName),
      ...roomRoster(db, take.roomId).members.map((m) => m.name),
    ]),
  ].filter((n) => n.trim().length > 0);
  return { facts, names };
}
