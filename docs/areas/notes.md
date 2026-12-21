# My notes

## Side panel notes

`entrypoints/sidepanel/ThisPage.tsx` follows the admitted current Visit and reads its Expedition (with `myNotes`) and Page summary live. There is one My notes editor, the same on every page of the Expedition; key the `NoteEditor` to the Expedition so blur or a switch flushes `notes/autosave.ts` to the original target. Autosaves update one counts-only `my-notes` correction per session (not undoable: the log never holds the text); use the existing notes enrichment and Forget paths. Forgetting a Visit keeps My notes, and its confirmation says so. Dexie v17 (`db/unify-my-notes.ts`) folded the old stop notes into `myNotes` and dropped the `notes` table; never write into My notes again from code. Details: `docs/notes/notes-49.md`.

## My notes

`Expedition.myNotes` is the user's own Markdown, kept beside the generated `fieldNotes` (which never carry user edits). `packages/extension/src/notes/` builds the `notes_enrichment` input (`input.ts`, user text only, setting-aware), debounces and queues it (`enqueue.ts`) and runs it (`handler.ts`). Its concepts are `ConceptEvidence` rows with role `learned` (`concepts/learned.ts`), anchored at the Expedition (`visitId === expeditionId`). Model tasks read sendable notes through `privacy/my-notes-source.ts`; local ranking still honours `usesMyNotes(settings)`. Details: `docs/notes/notes-25.md`.
