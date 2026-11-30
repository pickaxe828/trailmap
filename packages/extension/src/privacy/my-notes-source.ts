import type { Expedition } from '@trailmap/shared';
import type { TrailmapDb } from '../db/db';
import { usesMyNotes, type RecordingSettings } from './policy';
import type { SourceProvenance } from './sources';

export const myNotesSourceTables = (db: TrailmapDb) => [db.expeditions];

export const allowsMyNotes = (settings: RecordingSettings) => !settings.paused && usesMyNotes(settings);

/** An Expedition's notes are the user's words, not derived from the sites it visited. */
export function expeditionMyNotes(expedition: Expedition | undefined, settings: RecordingSettings) {
  if (!allowsMyNotes(settings) || !expedition?.myNotes?.trim()) return;
  const provenance: SourceProvenance = { visitIds: [], canonicalUrls: [], expeditionIds: [expedition.id] };
  return { text: expedition.myNotes, expedition, provenance };
}

export function readMyNotes(db: TrailmapDb, expeditionId: string, settings: RecordingSettings) {
  return db.expeditions.get(expeditionId).then((expedition) => expeditionMyNotes(expedition, settings));
}
