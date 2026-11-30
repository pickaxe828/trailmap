import type { TrailmapDb } from '../db/db';
import { enqueueJob, JOB_PRIORITY } from '../jobs/queue';
import { removeLearnedEvidence } from '../concepts/learned';

/** Writing is bursty: wait for a pause before asking a model about the notes. */
export const NOTES_DEBOUNCE_MS = 60_000;

/** Call inside a write transaction over expeditions, jobs, conceptEvidence, concepts and edges. */
export async function enqueueNotesEnrichment(db: TrailmapDb, expeditionId: string, now: number, delayMs = NOTES_DEBOUNCE_MS) {
  const expedition = await db.expeditions.get(expeditionId);
  await db.jobs.filter(({ kind, status, payload }) => kind === 'notes_enrichment' && status === 'pending' &&
    'expeditionId' in payload && payload.expeditionId === expeditionId).delete();
  if (!expedition) return;
  if (!expedition.myNotes?.trim()) {
    await removeLearnedEvidence(db, expeditionId);
    return;
  }
  const stamp = expedition.myNotesAt ?? 0;
  await enqueueJob(db, {
    kind: 'notes_enrichment', key: JSON.stringify([expeditionId, stamp, expedition.myNotes.length]), priority: JOB_PRIORITY.fieldNotes,
    payload: { expeditionId, stamp }, delayMs,
  }, now);
}

/** The setting was switched back on: ask about every Expedition that has notes. */
export async function enqueueAllMyNotes(db: TrailmapDb, now: number) {
  const ids = (await db.expeditions.filter(({ myNotes }) => !!myNotes?.trim()).primaryKeys()) as string[];
  for (const id of ids) {
    await db.transaction('rw', [db.expeditions, db.jobs, db.conceptEvidence, db.concepts, db.edges],
      () => enqueueNotesEnrichment(db, id, now, 0));
  }
}
