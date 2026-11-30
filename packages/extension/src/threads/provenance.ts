import type { Expedition } from '@trailmap/shared';
import type { TrailmapDb } from '../db/db';
import { readNotesProvenance } from '../privacy/field-notes-source';

/** Keep the original sources of legacy notes before moving Visits between sessions. */
export async function preserveLegacyNotesSources(db: TrailmapDb, sessions: (Expedition | undefined)[]) {
  for (const session of sessions) {
    if (!session?.fieldNotes?.trim() || session.notesSource) continue;
    const source = await readNotesProvenance(db, session);
    if (source.visitIds.length) await db.expeditions.update(session.id, { notesSource: source });
  }
}
