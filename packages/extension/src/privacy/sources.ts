import type { ModelSources, Visit } from '@trailmap/shared';
import Dexie from 'dexie';
import type { TrailmapDb } from '../db/db';
import { eligibleMetadata, recordingState, type RecordingSettings } from './policy';

export type SourceProvenance = ModelSources & { expeditionIds: string[] };

export function modelSources(visits: Visit[], ...dependencies: (ModelSources | undefined)[]): ModelSources {
  return {
    visitIds: [...new Set([...visits.map(({ id }) => id), ...dependencies.flatMap((value) => value?.visitIds ?? [])])].sort(),
    canonicalUrls: [...new Set([...visits.flatMap(({ url, canonicalUrl }) => [url, canonicalUrl]),
      ...dependencies.flatMap((value) => value?.canonicalUrls ?? [])])].sort(),
  };
}

export function allowsSources(source: ModelSources | undefined, visits: ReadonlyMap<string, Visit>, settings: RecordingSettings): boolean {
  return !source || (source.visitIds.every((id) => eligibleMetadata(visits.get(id), settings)) &&
    source.canonicalUrls.every((url) => recordingState(url, settings) === 'recording'));
}

export const sourceVisitsTables = (db: TrailmapDb) => [db.visits];

/** Validate recorded provenance against current Visits and settings. Keep the result in the caller's Dexie transaction. */
export function readSourceVisits(db: TrailmapDb, source: ModelSources, settings: RecordingSettings) {
  if (settings.paused) return Dexie.Promise.resolve(undefined);
  return db.visits.bulkGet(source.visitIds).then((rows) => {
    const visits = rows.filter((visit) => visit !== undefined);
    if (allowsSources(source, new Map(visits.map((visit) => [visit.id, visit])), settings)) return visits;
  });
}
