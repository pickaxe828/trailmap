# Ticket 33: durable Journal undo

- No new table or `version(n)`. Undo was already read from the `corrections` log (`journal-*` rows with a reversible payload in `before`); #68's "page-local" part was only the React history stack. Now `journal/recent.ts` (`readRecentChanges`, `undoRefusal`) reads the log directly via `liveQuery`, latest 20 undoable rows. An undone row keeps a record with `before: null`, so it leaves Recent changes.
- Refusal reasons are derived after the fact from the log row: missing row = forgotten (the Forget cascade deletes rows), `before === null` = already undone, otherwise = conflict. The service worker still replies `null`; the page asks Dexie for the reason (`useJournalCorrection`).
- Labels come from the snapshot titles, plus a new optional `toKind` on the stored `Undo` (Learning / Not learning). Older rows without it get a generic label.
- The toast uses `useToast` (self-mounted viewport, no provider needed). Its Undo only targets the change just made; earlier ones are in the Recent changes list. E2E that used to press the same Undo twice now uses the list for the second.
- Recent change Undo buttons are named `Undo: <label>` so `getByRole('button', { name: 'Undo', exact: true })` still means the toast.
