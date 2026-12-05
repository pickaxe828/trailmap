# Notes from ticket 10 (live trail corrections)

Code: `packages/extension/src/corrections/`, UI in `entrypoints/sidepanel/LiveTrail.tsx` and `corrections-client.ts`. AGENTS.md has a short "Corrections and Forget" section.

## For later tickets

- **Every new derived table/field must join `forgetCascade`** (`corrections/forget.ts`). `forget.test.ts` scans every table for the forgotten text, so add your data to its seed and it will fail if the cascade misses it. Ticket 17 (concepts): the cascade already removes Edge evidence (and Edges left with none, or touching a forgotten id), but it does **not** remove or re-score Concepts; do that there. Ticket 13 (field notes): forgetting a Visit sets `fieldNotes`/`drivingQuestion` to null on a surviving, non-user-edited Expedition (they were derived from removed content); user-edited Expeditions keep theirs. Re-run wrap-up if needed. Ticket 19 (threads): Thread rows/`threadId` are not touched yet.
- **Correction log** = Dexie table `corrections` (`{id, at, kind, targetIds, before, after}`, `targetIds` is a multiEntry index). Kinds: `star`, `note`, `rename`, `split`, `move`, `merge`, `ignore-site`, `forget-page|expedition|site`. `before`/`after` for split/move/merge hold `visits: { [visitId]: expeditionId }`. Forget removes entries whose `targetIds` include any forgotten id (`site:<host>` for ignore-site entries when forgetting that site) and writes one `forget-*` entry with **counts only**, so the log never keeps forgotten content.
- **Audit log (`sentToModel`)**: the ticket-12 note says to delete rows by `canonicalUrl` on Forget (they hold page text), so rows are deleted, not rewritten. One content-free row (`task: 'forgotten'`, provider `trailmap`) records how many were removed, so the Settings log doesn't silently lose entries. Limitation: another Page's audit row can quote a forgotten Visit's *title* as `parentTitle` or as the Expedition driving question; those rows are kept (we only match by `canonicalUrl`).
- **Visit.starred** (`true | undefined`) is the key-page flag; it lives on the Visit, not the Page. Notes are one per node (`nodeId` = Visit or Expedition id); saving replaces, empty text deletes.
- Forget of a Page that still has Visits elsewhere (Forget Expedition) keeps the Page and re-points `sourceVisitId`/`enrichmentVisitId` to a surviving Visit, deletes jobs pointing at the forgotten Visit, and re-enqueues enrichment from a surviving Visit if the Page isn't enriched yet.
- `VisitRecorder.forgetVisits(remove)` runs a deletion in the recorder's queue and ends the trail for any tab showing a removed Visit; without it an open tab could recreate the Page text. Use it for any future delete path.
- Split/move clear `segmentationPending` on the moved Visits (user decision wins). Split at an Expedition's root or an unassigned Visit is a no-op. Merge keeps the target's title/notes; Notes on the source are retargeted. Moving the last Visit out deletes the empty Expedition; moving the root hands the root (and, if not user-edited, the title) to the earliest remaining Visit.
- Merge/move targets in the UI are only the *open* Expeditions (what the live snapshot holds). Visits listed under "Today" (closed or unassigned) get star/note/ignore/forget but no split/move.

## Decisions the ticket didn't cover

- "You are here" comes from `getCurrentVisit(activeTab)` in the service worker (`current-visit` message), refreshed on tab/window events and whenever the trail changes.
- Forget Site and Ignore Site are separate actions: forgetting deletes history, ignoring (ticket 08's skip list via `privacy.setSiteSkipped`) stops capture. No second list exists.
- Only `sidepanel.html` may send correction messages (same sender check as the recording controls).

## E2E

- `e2e/corrections.e2e.ts`. The panel runs as a normal tab, so "active tab" is whichever page last had `bringToFront()`. Expedition action buttons are in the tree header, outside `role=tree`, so locate them by `Actions for expedition <title>`.
- `readCapture` now also reads `expeditions`, `notes`, `corrections`; it returns rows in key order, so sort by `at` when order matters. `PROOF_DIR=<dir>` keeps the test's screenshots (`proof/10/`).
- Full local run: typecheck, 265 unit tests, both builds; E2E 34/35. The only failure was the known background-tab active-time test (`navigation.e2e.ts`, 0 ms), as in notes-07/08/12.
