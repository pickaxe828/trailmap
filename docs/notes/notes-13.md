# Notes from ticket 13 (wrap-up and field notes)

Code: `packages/extension/src/wrapup/`, UI in `entrypoints/sidepanel/FieldNotes.tsx` + the Wrap up button in `LiveTrail.tsx`. E2E: `e2e/wrap-up.e2e.ts` (mock model in `e2e/mock-page-summary.ts` answers `expedition_wrap_up` and `field_notes` by `text.format.name`).

## Flow
- `ExpeditionRecorder.close(at, only?)` sets `endedAt` and calls `enqueueWrapUp` **inside the closure transaction** (`db.jobs` in scope). Idle closes all open Expeditions; Wrap up (side panel message `trailmap.wrapUp`, sender must be `sidepanel.html`) passes one id.
- Job `expedition_wrap_up` -> one LLM pass: title, driving question, `learning|errand`, merge suggestions. Its commit enqueues `field_notes` only for `learning`. Both use the `fieldNotes` priority slot and wait (`retryAt` +5 s) while a Page of the Expedition is still pending/leased in the queue, so summaries exist first. If nothing eligible can be sent, the job is discarded (title stays provisional).
- Keys: `[expeditionId, endedAt, revision]`. A later ticket can request a fresh pass with `enqueueWrapUp(db, expedition, now, revision + 1)`.
- Field notes: the model returns structured JSON (`FieldNotesDraft`: found, key_ideas[{idea, page ref}], trail, loose_ends). Code renders the Markdown (`renderFieldNotes`) so citations are links to Pages we actually sent; ideas citing unknown refs are dropped, and zero valid citations = `invalid_output` (job fails, nothing stored). The Question section is `Expedition.drivingQuestion` (fallback title). Unread tabs = bounced, non-private, non-skipped Visits (local only, never sent to the model), listed first under Loose ends.
- Model input never includes Page text: only summaries, takeaways, highlights, titles, URLs, search queries, in trail order with `cameFrom`. Bounced/skipped/private Visits are excluded entirely. Same-day candidates for merging are shown under ids `e1..` and only if their root Visit is recordable.

## For later tickets
- **14 (Journal/Expedition page):** stored fields on `Expedition`: `title`, `drivingQuestion`, `kind`, `fieldNotes` (Markdown), `userEdited`, `wrappedUpAt`, `mergeSuggestions: {expeditionId, reason}[]`, `notesWrittenAt`, `unseenNotes` (1 until viewed; indexed). When the user edits notes set `fieldNotes` and `userEdited: true`; regeneration then never overwrites them (rule: notes are written when `fieldNotes === null || !userEdited`; the title is only replaced when `!userEdited`). `userEdited` is shared with ticket 10's rename, so a renamed Expedition with no notes yet still gets notes. Call `markNotesSeen(db, id)` (`wrapup/badge.ts`) when the notes are shown; the toolbar badge is the live count of `unseenNotes`. Merge suggestions can point at an Expedition that was later merged away/forgotten; check it exists before showing. Forget removes suggestions to a forgotten Expedition.
- **15 (Obsidian):** subscribe via the notes-written hook below, or reconcile on `notesWrittenAt`.
- **19 (threads):** `fieldNotesWritten.register(hook)` from `wrapup/hooks.ts` (call it during `startJobs`). Hooks run inside the commit transaction of the `field_notes` job, so enqueue your matching job with `enqueueJob` there (add your tables to the `resultTables` in `jobs/background.ts`). Never fires for errands or when user-edited notes blocked the write. Don't call a model from a hook.
- **Audit rows (Forget):** wrap-up/notes requests record `expeditionId` and `canonicalUrls` on `sentToModel` rows. `forgetCascade` deletes rows by those and deletes `expedition_wrap_up`/`field_notes` jobs of forgotten Expeditions; `repairExpedition(derivedContentRemoved)` clears `mergeSuggestions`, and also `unseenNotes`/`notesWrittenAt` when it nulls the notes (the pending field-notes job can write fresh notes from remaining Visits).

## Decisions the ticket didn't cover
- The toolbar badge text is per tab (recording ON/OFF/SKIP), so the unseen-notes count replaces that text while it is > 0 (`createRecordingPrivacy(unseenNotes)`); the tab title says both.
- Viewing = expanding the notes in the side panel's "Field notes" section (Journal comes with ticket 14).
- Dexie v6 only adds the `unseenNotes` index (ticket 10 took v5).
- E2E clock: the `allow()` guard uses the injected `now()`, not `Date.now()`, so handlers are testable with a fake clock.
- Known flaky local test again: `navigation.e2e.ts` background-tab active time returned 0 ms.
