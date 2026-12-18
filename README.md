# standby-ghost

Multi-desk theatre rehearsal, cue recovery and ghost replay.

A substitute stage caller rehearses a missed entrance with the sound and
lighting desks, the system identifies the first wrong cue, and the crew gets a
corrected calling sheet. The app records **human rehearsal signals only** — it
never drives real stage equipment.

## Requirements

- Node.js **22.5+** (uses the built-in `node:sqlite` store and `node:test`; no
  external services needed)

## Run

```sh
npm ci
npm run build
npm start          # http://localhost:8080
```

The durable store defaults to `./data/standby-ghost.db`. Override with
`SG_DB=/path/to/file.db` (or `SG_DB=:memory:`), port with `PORT`.

## Test

```sh
npm test           # typecheck build + node:test suite (pack tests wired to T-xxx names)
npm run test:browser   # real Chromium specs via @playwright/test (starts its own server)
npm run typecheck
```

The browser suite covers the release-critical paths in real Chromium:
single-binding of room create / export, three-role live rehearsal with an
offline desk and epoch reconfirm, ghost-review divergence parity between the
overlay and the table, and keyboard-only hold/resume at 375px with reduced
motion.

## Demo

```sh
npm run seed:demo   # creates a flagged public demo production + room + join links
```

Only productions explicitly flagged `is_demo` are publicly readable; all
other production material requires the owner token or a live room-role
session.

The seed also records an **Ask demo review room** with two sealed takes:
take 1 diverges (the lights desk reports L1 before the sound chime S1 was
called) and take 2 is a clean run. It prints a public review link and a
judge-private owner link for take 1.

## Ask (OpenUI)

The review page has an **Ask about this take** section. You type a question
in plain words and get a screen built for that question, not one fixed
layout.

**What OpenUI does here.** A model (or, without a key, fixed code) writes a
short [OpenUI Lang](https://www.openui.com) program that picks and orders
components: `FirstWrongCue`, `CueTimeline`, `EvidenceGap`, `UnresolvedList`,
`CorrectedSheet`, `TakeCompare` and `Note`. The program carries ids only. The
existing replay code computes every value (`getReplay`, `loadCues`,
`topoOrder`, `exportCsv`), and the browser components look values up by id.

| Question | Screen it leads with |
|---|---|
| Which cue went wrong at the entrance? | `FirstWrongCue` + `EvidenceGap` |
| Planned versus what happened | `CueTimeline` |
| What couldn't you observe? | `EvidenceGap` + `UnresolvedList` |
| Fix the calling sheet | `CorrectedSheet` (owner: a button that opens the existing revision form) |
| Compare with the other take | `TakeCompare` |

**Run it.**

```sh
npm ci
npm run build                                  # server + the Ask island (public/ask/)
SG_DB=./data/demo.db npm run seed:demo         # prints the review links
SG_DB=./data/demo.db npm start                 # open a printed review link
```

Replay mode needs no key: the route streams a code-built program and the
page shows a **Replay · code-built screen** badge. For live mode set `THESYS_API_KEY` and
`MODEL_NAME` (optional `MODEL_BASE_URL`, default `https://api.thesys.dev/v1`).
`SG_ASK_MODE=replay` forces replay mode even with a key.

**Route.** `POST /api/takes/:id/ask` with `{ "question": "..." }` (1–500
characters). It needs the same read access as the replay (owner token, a
room seat, or a public demo production). The response is server-sent events
(`facts`, `delta`, `done`) with `X-Mode: live|replay` and `X-Facts-Digest`.

**Guardrails.**

- Code computes every value. The model only chooses components, their order
  and short text, and that text may hold no digits, links, people's names or
  blame words.
- Ask never drives sound or lights and never writes: no events, no takes, no
  revisions. Its only action, `ProposeRevision`, loads a code-built proposed
  sheet into the owner's existing form. Only the owner's approval note and
  "Create reviewed revision" save it. Desks and public readers never get the
  action.
- The corrected sheet comes from one fixed rule (`src/ask/sheet.ts`): the
  cue that ran early stops waiting for the predecessor it skipped and waits
  for that predecessor's own predecessors. It is checked by the existing
  importer's validator, and a blocked skip proposes nothing.
- Nothing blames anyone beyond what the replay says: `FirstWrongCue` shows
  the replay's own explanation word for word.
- The model gets ids and kinds only: no names, cue labels, explanations,
  desk notes or tokens. Names typed into the question are replaced with
  "someone", and the question is fenced in `<untrusted>` tags.
- Every model program is parsed with `createParser` and checked against the
  facts: known components, known ids, the offered action only, size caps
  (12,000 characters, 40 nodes, depth 6), no queries, mutations or state.
  Anything else falls back to the code-built screen, labelled
  "model output rejected" or "model unavailable".
- Replay is never labelled live. Each caller may ask 20 questions per take
  per minute, so one visitor cannot lock out the crew. Public readers are
  counted by address, since their bearer is never checked. Live model calls
  are capped at 60 per minute for the crew and 10 per minute for public
  readers, kept apart; past that, answers come from code and say so.
- Name checks fold look-alike text first (full-width letters, invisible
  characters, accents), so a hidden name is still caught.

**Limits.**

- Live mode has only been tested against a local fake provider, not against
  the real Thesys API.
- Replay mode picks the screen from keywords, so an unusual question may get
  the overview screen.
- The corrected sheet handles only the first divergence and only one fixed
  rule. The crew still decides whether it is the right fix.
- `@openuidev/lang-core` runs an install-time telemetry script. Set
  `DO_NOT_TRACK=1` (or `OPENUI_TELEMETRY_DISABLED=1`) before `npm ci` to turn
  it off.

## Architecture

```
src/
  domain/    script model, CSV parser/validator, cue engine, replay reducer (pure TS)
  db/        embedded SQLite store, ordered migrations, transactional writes
  http/      tiny router, REST API, static client, WebSocket stream
  ask/       OpenUI spec, Query tools, corrected-sheet rule, validator, model call
client/ask/  React island for the Ask section, built by Vite into public/ask/
public/      buildless ES-module client (caller desk, sound/lights desks, ghost review)
fixtures/    original authorized scene "The returning letter" (40s, 5 cues)
test/        node:test suites named after the pack's T-001…T-014 cases
test/browser/ Playwright specs driving the real client in Chromium
scripts/     seed-demo.mjs — one-command judge/demo initialization
```

Development notes: this repository was built without access to a Kiro CLI
session, so no `.kiro/` materials are shipped — claiming them would be
fabrication.

Key properties:

- **Immutable script revisions** — every take pins a revision; exports round-trip
  with identical cue identities and digest.
- **Serialized cue engine** — commands carry `commandId`, `epoch` and
  `expectedSeq`; writes are transactional, so every accepted command produces at
  most one event and stale epochs/generations are rejected.
- **Ghost replay** — the first evidenced divergence between planned dependency
  order and observed human testimony is recomputed from the durable event log.

## License

MIT — see [LICENSE](LICENSE).
