# Ticket 64 — Merging preferences (#141)

## Effective merge feedback

- Use undoable Expeditions corrections. A same-day merge compares the destination to each absorbed Expedition. A wrap-up suggestion or confirmed earlier merge dismissal makes it Accepted; otherwise it is Missed. A later merge supersedes a dismissal for that pair. Undo restores the prior signal if still active. Splits, cross-day merges and Thread or relabel dismissals do not train Merging.
- Dismissals use the Expedition's `dismissedSuggestions` and the active correction. New records distinguish a `merge_with` dismissal from a Thread dismissal, even if both were offered for the same pair. Legacy snapshots are used only when the target and kind can be inferred without guessing.
- Merges use both participants' pre-merge Visit membership from the undo snapshot, with current privacy and shared Concept visibility gates. `merging-source.ts` sends only titles, driving questions, sites, a nonnegative time gap, a shared Concept count, suggestion status and the action. It never sends Page text or Concept names. An absorbed Expedition's Based on link keeps its original title and points to the current owner of its trail.

## Scheduling, wrap-up and Forget

- Both kinds run in one `learning_preferences` call and one table. Each starts at three sendable signals and can return at most ten preferences. A new effective signal of either kind can wake the scheduler, subject to the same rolling 24-hour turn. Only a kind due for an update sends examples; both can be sent together. Merge-only updates do not invalidate existing relabels.
- Settings → **Organising preferences** reads both kinds, with shared Remove, Restore and Reset all actions. The switch is now **Learn from my corrections**. The `#learning-preferences` link and stored switch are unchanged; turning it off keeps both kinds of advice without sending or applying it.
- Wrap-up sends active Merging advice only with allowed same-day candidates, for `merge_with` only. It includes the advice's sources in the result's provenance. Learning advice remains separate. Neither kind queues past wrap-ups.
- The full batch feeds provenance, not just the cited `Based on` refs. Undo or replacement invalidates dependent advice. Forget deletes active and removed rows affected by either participant, a forgotten Visit, or a purged correction. The next eligible summary can rebuild from the remaining signals. The first read of the guarded model snapshot uses an explicitly async Dexie scope to keep nested projections in the same transaction.

## Proof

`proof/64/settings-table.png` shows both Merging and Learning rows after two dismissed suggestions and a missed merge. `proof/64/learn-from-my-corrections.png` shows the shared switch. Both come from the Playwright companion/provider mock, using `MERGING_PREFERENCES_PROOF_DIR`.
