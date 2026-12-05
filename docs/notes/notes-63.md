# Ticket 63 — Learning preferences (#140)

## Signals and timing

- One effective Reclassification per Expedition: compare its current user label to Trailmap's label in the first still-active classification snapshot. The Undo path nulls out that log entry; a toggle back to Trailmap's label, a dismissal, and missing/unsendable Expeditions do not contribute. A bulk action can supply three distinct examples. Undoing or replacing a contributing label invalidates the preferences that used it; the next daily run can rebuild from remaining examples.
- The first summary needs three sendable examples. After that a new effective Reclassification triggers a summary, or Forget can trigger a rebuild from fewer surviving examples. Reset all clears active and removed preferences and keeps the processed checkpoint, so it does not immediately rebuild the table.
- The jobs reserve a rolling 24-hour turn in Dexie before invoking the model. A failed, invalid or stale attempt consumes its turn; the next daily turn can retry an unprocessed input. Startup and an hourly alarm catch up; a Reclassification also wakes the scheduler. A successful summary immediately queues a relabel batch if it is due. A seven-day milestone can trigger the batch without a new summary.
- A relabel batch checks closed, classified Expeditions up to 14 days old that have no still-active Reclassification. Unclassified Expeditions keep their original manual affordance. Rows are keyed to the exact active preference set; turning the switch off or removing a supporting preference hides them, and restoring the same set can show still-current rows. Accept uses the normal undoable classification correction. Dismissal is remembered by label, not by the batch it came from. An Expedition in a Thread has its suggestion attached to the Thread card, with a link to the Expedition.

## Privacy and reconstruction

- `privacy/learning-source.ts` sends titles/questions only from eligible metadata; only count/boolean projections from Queries, Highlights and My notes enter inputs. It reports known follow-up so far and whether the seven-day window is complete. A revisit, a later Expedition's Thread join, or an edit to My notes can establish follow-up. New Thread joins have a timestamp; older records use the later Expedition's close/start time as the best available proxy.
- Guarded reads are repeated at dispatch and commit. Use `Based on` only for model-cited, sent refs. Both new jobs and their outputs track full batch provenance (including follow-up evidence and earlier preferences), so an echoed piece of metadata cannot escape Forget. The model is told not to paraphrase removed preferences; exact normalized duplicates are also rejected locally. Large histories are trimmed newest-first to the Native Messaging limit.
- Wrap-up sees just the active Learning preferences and close-time counts, not follow-up. It records the preference sources in the wrap-up's own provenance so a generated result cannot outlive the source. The public privacy line describes both daily calls.

## Proof

`proof/63/`: `settings-table.png`, `removed-list.png`, `suggestion-row.png`, `settings-tour.png`, all from Playwright and the mock companion/provider. `LEARNING_PREFERENCES_PROOF_DIR` sets the output path for the targeted E2E.
