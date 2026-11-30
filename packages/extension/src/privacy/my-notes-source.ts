import type { Expedition, Note, Query, Visit } from '@trailmap/shared';
import type { TrailmapDb } from '../db/db';
import { eligibleMetadata, usesMyNotes, type RecordingSettings } from './policy';
import { modelSources, type SourceProvenance } from './sources';

export const myNotesSourceTables = (db: TrailmapDb) => [db.expeditions, db.visits, db.queries, db.notes];

export type NotesSources = { expedition: Expedition; visits: Visit[]; queries: Query[]; notes: Note[] };

/** Raw lookup for notes enrichment and its local enqueue check. Apply the sendability reads below before model use. */
export async function readNotesSources(db: TrailmapDb, expeditionId: string): Promise<NotesSources | undefined> {
  const expedition = await db.expeditions.get(expeditionId);
  if (!expedition) return;
  const [visits, queries] = await Promise.all([
    db.visits.where('expeditionId').equals(expeditionId).toArray(),
    db.queries.where('expeditionId').equals(expeditionId).toArray(),
  ]);
  const notes = await db.notes.where('nodeId').anyOf([...visits.map(({ id }) => id), ...queries.map(({ id }) => id)]).toArray();
  return { expedition, visits, queries, notes };
}

/** What the user wrote about an Expedition, in trail order, including notes kept only locally. */
export function collectMyNotes({ expedition, visits, queries, notes }: NotesSources) {
  const visitOf = new Map(visits.map((visit) => [visit.id, visit]));
  const queryVisit = new Map(queries.flatMap((query) => query.visitId ? [[query.id, query.visitId] as const] : []));
  const stops = notes.flatMap((note) => {
    const visit = visitOf.get(queryVisit.get(note.nodeId) ?? note.nodeId);
    return visit && note.text.trim() ? [{ visit, text: note.text.trim() }] : [];
  }).sort((a, b) => a.visit.startedAt - b.visit.startedAt || a.visit.id.localeCompare(b.visit.id));
  return { mine: expedition.myNotes?.trim() ?? '', stops };
}

export const allowsMyNotes = (settings: RecordingSettings) => !settings.paused && usesMyNotes(settings);

/** An Expedition's own notes are the user's words, not derived from the sites it visited. */
export function expeditionMyNotes(expedition: Expedition | undefined, settings: RecordingSettings) {
  if (!allowsMyNotes(settings) || !expedition?.myNotes?.trim()) return;
  const provenance: SourceProvenance = { visitIds: [], canonicalUrls: [], expeditionIds: [expedition.id] };
  return { text: expedition.myNotes, expedition, provenance };
}

export function readMyNotes(db: TrailmapDb, expeditionId: string, settings: RecordingSettings) {
  return db.expeditions.get(expeditionId).then((expedition) => expeditionMyNotes(expedition, settings));
}

/** Stop notes also require their own Visit to be eligible (including bounced Visits). */
export const allowsStopNote = (visit: Visit | undefined, settings: RecordingSettings): visit is Visit =>
  allowsMyNotes(settings) && eligibleMetadata(visit, settings);

export function stopNote(visit: Visit | undefined, text: string, settings: RecordingSettings) {
  if (!text.trim() || !allowsStopNote(visit, settings)) return;
  return { text, visit, provenance: modelSources([visit]) };
}

export function readStopNote(db: TrailmapDb, noteId: string, settings: RecordingSettings) {
  return db.notes.get(noteId).then((note) => {
    if (!note?.text.trim() || !allowsMyNotes(settings)) return;
    return db.queries.get(note.nodeId).then((query) => db.visits.get(query?.visitId ?? note.nodeId)).then((visit) => {
      const source = stopNote(visit, note.text, settings);
      if (!source) return;
      const withExpedition = (expedition?: Expedition) => {
        const provenance: SourceProvenance = { ...source.provenance, expeditionIds: expedition ? [expedition.id] : [] };
        return { ...source, expedition, provenance };
      };
      return source.visit.expeditionId ? db.expeditions.get(source.visit.expeditionId).then(withExpedition) : withExpedition();
    });
  });
}
