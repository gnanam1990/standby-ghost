import { exportCsv, parseCsv, topoOrder, validateScene, type CueDef } from '../domain/script.js';
import type { Divergence } from '../domain/replay.js';
import type { CorrectedSheetFact } from './types.js';

export type SheetBlockedReason = 'no_divergence' | 'needs_crew_decision' | 'unsafe_change';

export interface SheetInput {
  takeId: string;
  scriptRevisionId: string;
  firstDivergence: Divergence | null;
}

export interface SheetOutcome {
  sheet: CorrectedSheetFact | null;
  blockedReason: SheetBlockedReason | null;
}

const RULE =
  'The cue that ran early no longer waits for the predecessor it skipped. It waits for what that predecessor waited for. Every other cue is unchanged.';

/**
 * build_corrected_sheet: a pure proposal, never saved. For the first
 * evidenced divergence `from → to`, the cue `to` drops `from` and takes
 * `from`'s own predecessors instead. This only removes an edge and adds
 * edges from `from`'s ancestors, so it cannot create a cycle; the result is
 * still checked by the existing importer's validator before it is offered.
 *
 * A skip with its dependents blocked is a crew decision, so no sheet is
 * proposed for it.
 */
export function buildCorrectedSheet(cues: readonly CueDef[], input: SheetInput): SheetOutcome {
  const div = input.firstDivergence;
  if (!div) return { sheet: null, blockedReason: 'no_divergence' };
  if (div.reason !== 'no_preceding_signal') return { sheet: null, blockedReason: 'needs_crew_decision' };

  const { from, to } = div.violatedEdge;
  const byId = new Map(cues.map((c) => [c.id, c]));
  const early = byId.get(to);
  const skipped = byId.get(from);
  if (!early || !skipped) return { sheet: null, blockedReason: 'unsafe_change' };

  const after = [...new Set([...early.deps.filter((d) => d !== from), ...skipped.deps])];
  const corrected: CueDef[] = cues.map((c) => (c.id === to ? { ...c, deps: after } : { ...c, deps: [...c.deps] }));
  const csv = exportCsv(corrected);

  const parsed = parseCsv(csv);
  if (!parsed.ok || validateScene(parsed.rows).errors.length > 0) {
    return { sheet: null, blockedReason: 'unsafe_change' };
  }

  return {
    sheet: {
      id: `sheet_${input.scriptRevisionId}_${to}`,
      basedOnRevisionId: input.scriptRevisionId,
      sourceTakeId: input.takeId,
      rule: RULE,
      changes: [{ cueId: to, before: [...early.deps], after }],
      callingOrder: topoOrder(corrected),
      csv,
    },
    blockedReason: null,
  };
}
