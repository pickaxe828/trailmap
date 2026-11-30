import type { ForgetRule } from '../corrections/forget-rule';
import { myNotesSourceTables } from '../privacy/my-notes-source';
import { enqueueNotesEnrichment } from './enqueue';

export const nodeNoteForgetRule: ForgetRule = {
  tables: (db) => [db.notes],
  async apply(db, { sourceNodeIds }, { counts }) {
    const notes = await db.notes.where('nodeId').anyOf([...sourceNodeIds]).primaryKeys();
    await db.notes.bulkDelete(notes);
    counts.notes = notes.length;
  },
};

export const notesEnrichmentForgetRule: ForgetRule = {
  tables: (db) => [...myNotesSourceTables(db), db.jobs, db.conceptEvidence, db.concepts, db.edges],
  async apply(db, { concepts, jobs, expeditions }, { now }) {
    // What was learned from a forgotten stop's note is gone; ask about the notes that remain.
    for (const id of new Set([...concepts.learnedExpeditions, ...jobs.notesExpeditions])) {
      if (!expeditions.removedIds.has(id) && await db.expeditions.get(id)) await enqueueNotesEnrichment(db, id, now());
    }
  },
};
