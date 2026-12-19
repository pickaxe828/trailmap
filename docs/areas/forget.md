# Corrections, Forget and undo

## Corrections and Forget

`packages/extension/src/corrections/` holds the side panel's one-click fixes (star, note, split, move, merge, rename, ignore site, forget).

- `createCorrections` (`corrections.ts`, `forget.ts`) works on Dexie only. Each correction is one transaction that also writes a `corrections` log row with before/after state. `service.ts` handles admitted side panel requests; ignore-site goes through the privacy controller's `setSiteSkipped`, and forgets go through `recorder.forgetVisits` so an open tab can't write the forgotten Visit back.
- **New derived data must join Forget.** Put its rule in the owning feature folder, declare every table the rule reads or writes, and register it in `FORGET_RULES` (`corrections/forget.ts`). Use the shared source impact from `forget-impact.ts`; the coordinator computes it before applying the ordered rules in one transaction. Keep Expedition repair before Thread refresh and clear signatures before re-queuing matches. Test the rule in its feature folder. `corrections/forget.test.ts` checks table coverage and scans every table for forgotten text. Correction-log entries that mention derived data must carry its `targetIds`.

## Expeditions undo

`packages/extension/src/expeditions/recent.ts` reads Recent changes (latest 20 undoable `expeditions-*` corrections; legacy `note` rows were marked not undoable, so they report `conflict`) and explains refused undos (`forgotten | undone | conflict`). Undo is the log row's `before` payload, so new derived data must keep joining the Forget cascade, which deletes the row. Details: `docs/notes/notes-33.md`.
