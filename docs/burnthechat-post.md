# Burn The Chat — entry post (draft)

Draft only. Not posted anywhere.

- **Name:** Cue recovery (standby-ghost)
- **One line:** Ask a rehearsal take what went wrong, and get a screen built for that question: the first wrong cue, the gaps, or a corrected calling sheet. Every value comes from the replay, never from the model.
- **Track:** Application
- **Repo:** https://github.com/gnanam1990/standby-ghost
- **Video:** _link to add after recording_
- **Teammates:** _add names and tags here, or "solo"_

## What OpenUI does

The model picks and orders OpenUI components (`FirstWrongCue`, `CueTimeline`, `EvidenceGap`, `UnresolvedList`, `CorrectedSheet`, `TakeCompare`). The program carries ids only; the existing replay code computes every value. The only action opens the owner's existing revision form. Ask never drives sound or lights and never saves anything. Without a key it runs in replay mode with a visible badge.

## 1-minute video script

Record with the seeded synthetic demo (`npm run seed:demo`), owner link, on the diverging take.

| Time | On screen | Voice-over |
|---|---|---|
| 0–5 s | Review page header | "A substitute caller's rehearsal went wrong at the entrance. Which cue broke first?" |
| 5–17 s | Ask: **Which cue went wrong at the entrance?** → First wrong cue + evidence gaps stream in | "OpenUI builds a screen for the question. L1, the lights cue, ran before the sound chime it waits for. That sentence is the replay's own, word for word." |
| 17–28 s | Ask: **Planned versus what happened** → timeline table | "A different question gets a different screen: the planned order against what the crew recorded." |
| 28–37 s | Ask: **What couldn't you observe?** → evidence gaps + unobserved outcomes | "And what the record can't show. A missing observation is a gap, not proof of failure." |
| 37–47 s | Ask: **Fix the calling sheet** → proposed sheet; click **Open in the revision form**; the existing form fills, cursor in the approval note | "It proposes a corrected sheet by a fixed rule. The button only fills my existing form. Nothing is saved until I approve it." |
| 47–55 s | Zoom on the **Replay · code-built screen** badge and "Proposal · not saved" | "The model can't drive sound or lights, can't save, and can't blame anyone. Replay is labelled as replay." |
| 55–60 s | Repo link on screen | "standby-ghost on GitHub. OpenUI picks the screen; the replay supplies every fact." |

## Before posting

- [ ] Video recorded with the seeded synthetic data only.
- [ ] Video link and teammates filled in above.
- [ ] Owner's OK given for the post.
