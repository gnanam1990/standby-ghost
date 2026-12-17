/*
 * Facts for the "Ask" screens. Existing code computes every value here
 * (getReplay, loadCues, topoOrder, exportCsv and buildCorrectedSheet). The
 * model never sees these objects: it gets ids and kinds only. The browser
 * gets them so host components can look figures up by id.
 *
 * This file has no imports, so the server build and the browser island can
 * both use it.
 */

export type Viewer = 'owner' | 'member' | 'public';

export interface CueFact {
  id: string;
  lane: string;
  label: string;
  deps: string[];
  trigger: string;
}

export interface ObservedFact {
  seq: number;
  cueId: string;
  kind: string;
  actorRole: string;
  /** desk-reported stage time, or "unknown" */
  observedAt: string;
}

export interface DivergenceFact {
  seq: number;
  cueId: string;
  lane: string;
  actorRole: string;
  violatedEdge: { from: string; to: string };
  reason: string;
  /** The replay's own sentence. Shown as is, never rewritten. */
  explanation: string;
  observationGaps: string[];
}

export interface UnresolvedFact {
  cueId: string;
  lane: string;
  state: string;
  detail: string;
}

export interface TakeSummaryFact {
  takeId: string;
  scriptRevisionId: string;
  status: string;
  epoch: number;
  eventCount: number;
  observedCount: number;
  unresolvedCount: number;
  divergence: { cueId: string; seq: number } | null;
}

export interface SheetChange {
  cueId: string;
  before: string[];
  after: string[];
}

export interface CorrectedSheetFact {
  id: string;
  basedOnRevisionId: string;
  sourceTakeId: string;
  /** The fixed rule that produced the proposal, in plain words. */
  rule: string;
  changes: SheetChange[];
  callingOrder: string[];
  /** The proposed CSV. It is only ever loaded into the owner's form. */
  csv: string;
}

export interface AskFacts {
  takeId: string;
  status: string;
  epoch: number;
  scriptRevisionId: string;
  viewer: Viewer;
  cues: CueFact[];
  expectedOrder: string[];
  observed: ObservedFact[];
  divergence: DivergenceFact | null;
  unresolved: UnresolvedFact[];
  /** This take first, then up to three other takes in the same room. */
  takes: TakeSummaryFact[];
  sheet: CorrectedSheetFact | null;
  /** Why no sheet was proposed, when there is none. */
  sheetBlockedReason: 'no_divergence' | 'needs_crew_decision' | 'unsafe_change' | null;
}

export type AskMode = 'live' | 'replay';
export type AskFallback = 'provider_unavailable' | 'invalid_output' | 'live_quota';

export interface AskDone {
  mode: AskMode;
  intent: string;
  program: string;
  fallback?: AskFallback;
  errors?: string[];
}

export type AskEvent =
  | { event: 'facts'; data: { facts: AskFacts; digest: string; mode: AskMode } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'done'; data: AskDone };
