# Expeditions: wrap-up, organising and Threads

## Wrap-up and field notes

`packages/extension/src/wrapup/`: closing an Expedition queues `expedition_wrap_up` (title, driving question, Learning or Non-learning, merge suggestions), which queues `field_notes` for learning Expeditions. `trail.ts` uses the privacy Page source module to build inputs from summaries, takeaways and trail metadata, not Page text; handlers in `handlers.ts` take a `request` seam for tests. `fieldNotesWritten` (`hooks.ts`) is the "notes written" hook for later tickets. Details: `docs/notes/notes-13.md`.

## Organising preferences

`packages/extension/src/learning-preferences/` reads effective Reclassifications and merge feedback from the Expeditions correction log. The shared switch defaults on. The guarded `learning_preferences` summary serves both kinds; `learning_relabels` uses Learning only. Each job has its own rolling 24-hour attempt limit. Read metadata through `privacy/learning-source.ts` and `privacy/merging-source.ts`; retain full batch provenance for Forget, separate from displayed `basedOn` refs. Wrap-up uses Learning advice with facts available at close and Merging advice only for same-day candidates. Accept relabels through `createExpeditionsCorrections` and keep dismissals on the Expedition. Timing and rebuild details: `docs/notes/notes-63.md` and `docs/notes/notes-64.md`.

## Thread matching

`packages/extension/src/threads/`: `description.ts` builds the text embedded for an Expedition (title, question, My notes, concepts, field-notes summary); `match.ts` holds `THREAD_BANDS`, `scoreMatch` and the `thread_match` handler, which waits for concept resolution and re-embeds a stored `threadSignature` whose `descriptionHash` changed; `runs.ts` is the diagnostics log (`threadMatchRuns`, ids and numbers only, part of the Forget cascade). Band thresholds are calibrated against recorded MiniLM vectors in `threads/fixtures/`: after changing `buildDescription` or the fixtures run `bun scripts/record-thread-fixtures.ts` (needs the network once) in `packages/extension`; `fixtures.test.ts` fails until you do. Details: `docs/notes/notes-28.md`.
