import { action, createLibrary, defineAction, defineComponent } from '@openuidev/lang-core';
import { z } from 'zod';

/*
 * The "Ask" vocabulary for a rehearsal review, without renderers. The ask
 * route (prompt, parser, validator) and the browser island (React renderers
 * in client/ask/library.tsx) both import this one file, so the model, the
 * validator and the browser share one contract.
 *
 * Programs carry references only: a take id, a cue id, a sheet id. Host
 * components look every figure up in facts that the replay code computed.
 * No action drives sound or lights, and no action saves anything: the only
 * action opens the owner's existing revision form.
 */

export const proposeRevisionAction = defineAction({
  name: 'ProposeRevision',
  description:
    "Open the owner's existing revision form with this proposed sheet loaded. Never saves: the owner adds an approval note and creates the revision.",
  params: z.object({ sheetId: z.string().describe('The sheet reference from the request') }),
});

export const ASK_ACTIONS = [proposeRevisionAction];
export const ACTION_NAMES = ['ProposeRevision'] as const;
export type AskActionName = (typeof ACTION_NAMES)[number];

export const NOTE_TONES = ['info', 'warn', 'ok'] as const;
export type NoteTone = (typeof NOTE_TONES)[number];

export const MAX_NOTE_CHARS = 160;
export const MAX_TITLE_CHARS = 80;
export const MAX_BLOCKS = 5;
export const MAX_COMPARE = 4;

export const noteProps = z.object({
  text: z
    .string()
    .describe('One plain sentence, at most 160 characters, with no digits, names, blame or links'),
  tone: z.enum(NOTE_TONES).optional().describe('info, warn or ok'),
});

export const firstWrongCueProps = z.object({
  cueId: z.string().describe('The divergence cue reference from the request'),
});

export const cueTimelineProps = z.object({
  takeId: z.string().describe('The take reference from the request'),
});

export const unresolvedListProps = z.object({
  cueIds: z.array(z.string()).describe('Unresolved cue references from the request, most important first'),
});

export const evidenceGapProps = z.object({
  cueId: z.string().describe('The divergence cue reference from the request'),
});

export const correctedSheetProps = z.object({
  sheetId: z.string().describe('The sheet reference from the request'),
  onPropose: action().optional().describe('@ProposeRevision with the same sheet reference'),
});

export const takeCompareProps = z.object({
  takeIds: z
    .array(z.string())
    .describe('Two to four take references from the request, this take first'),
});

export const DESCRIPTIONS = {
  Answer: 'The single root of an answer. Holds one to five blocks, the most useful one first.',
  Note: 'One short sentence of guidance for the crew. Never repeats figures or names anyone.',
  FirstWrongCue:
    "The earliest recorded cue that broke the planned order, with the replay's own explanation.",
  CueTimeline: 'The planned calling order against what the crew recorded, cue by cue.',
  UnresolvedList: 'Cues that were expected or called but have no recorded outcome.',
  EvidenceGap: 'What the record could not show about the first wrong cue, as the replay lists it.',
  CorrectedSheet:
    'A proposed corrected calling sheet built by a fixed rule. It is only a proposal until the owner confirms it.',
  TakeCompare: 'Takes from the same room side by side: status, events and first divergence.',
} as const;

export type ComponentName = keyof typeof DESCRIPTIONS;
export const COMPONENT_NAMES = Object.keys(DESCRIPTIONS) as ComponentName[];

const spec = <P extends z.ZodObject>(name: ComponentName, props: P) =>
  defineComponent({ name, description: DESCRIPTIONS[name], props, component: null });

const NoteSpec = spec('Note', noteProps);
const FirstWrongCueSpec = spec('FirstWrongCue', firstWrongCueProps);
const CueTimelineSpec = spec('CueTimeline', cueTimelineProps);
const UnresolvedListSpec = spec('UnresolvedList', unresolvedListProps);
const EvidenceGapSpec = spec('EvidenceGap', evidenceGapProps);
const CorrectedSheetSpec = spec('CorrectedSheet', correctedSheetProps);
const TakeCompareSpec = spec('TakeCompare', takeCompareProps);

export const answerProps = z.object({
  title: z.string().describe('A short heading that answers the question, with no digits or names'),
  blocks: z
    .array(
      z.union([
        NoteSpec.ref,
        FirstWrongCueSpec.ref,
        CueTimelineSpec.ref,
        UnresolvedListSpec.ref,
        EvidenceGapSpec.ref,
        CorrectedSheetSpec.ref,
        TakeCompareSpec.ref,
      ]),
    )
    .describe('One to five blocks in reading order, the most useful first'),
});

const AnswerSpec = spec('Answer', answerProps);

/** Renderer-free library: prompt generation and the JSON schema for the parser. */
export const askSpec = createLibrary({
  root: 'Answer',
  components: [
    AnswerSpec,
    NoteSpec,
    FirstWrongCueSpec,
    CueTimelineSpec,
    UnresolvedListSpec,
    EvidenceGapSpec,
    CorrectedSheetSpec,
    TakeCompareSpec,
  ],
  actions: ASK_ACTIONS,
});
