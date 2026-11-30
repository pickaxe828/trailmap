import type { Expedition, ModelSources } from '@trailmap/shared';
import Dexie from 'dexie';
import type { TrailmapDb } from '../db/db';
import type { RecordingSettings } from './policy';
import { modelSources, readSourceVisits, sourceVisitsTables, type SourceProvenance } from './sources';

export const notesProvenanceTables = (db: TrailmapDb) => [...sourceVisitsTables(db), db.pages];
export const fieldNotesSourceTables = (db: TrailmapDb) => [db.expeditions, ...notesProvenanceTables(db)];

const unique = (values: string[]) => [...new Set(values)].sort();

/** For legacy notes, conservatively include every Expedition Visit and its Page provenance. */
export function readNotesProvenance(db: TrailmapDb, expedition: Expedition): Promise<ModelSources> {
  if (expedition.notesSource) return Dexie.Promise.resolve(expedition.notesSource);
  return db.visits.where('expeditionId').equals(expedition.id).toArray().then((visits) =>
    db.pages.bulkGet(unique(visits.map(({ canonicalUrl }) => canonicalUrl))).then((rows) => {
      const pages = rows.filter((page) => page !== undefined);
      const present = (ids: (string | undefined)[]) => ids.filter((id): id is string => !!id);
      return {
        visitIds: unique([...visits.map(({ id }) => id), ...pages.flatMap(({ sourceVisitId, enrichmentVisitId, enrichmentSourceVisitId }) =>
          present([sourceVisitId, enrichmentVisitId, enrichmentSourceVisitId]))]),
        canonicalUrls: unique([...visits.map(({ canonicalUrl }) => canonicalUrl), ...pages.flatMap(({ canonicalUrl, sourceUrl, enrichmentSourceUrl }) =>
          present([canonicalUrl, sourceUrl, enrichmentSourceUrl]))]),
      };
    }));
}

/** Ask/digest require recorded provenance. Living notes can recover legacy provenance and validate it together with prior inputs. */
export function readFieldNotes(db: TrailmapDb, key: string | Expedition, settings: RecordingSettings,
  livingNote?: { prior: ModelSources[] }) {
  const check = (expedition: Expedition | undefined) => {
    const text = expedition?.fieldNotes;
    if (settings.paused || !expedition || !text?.trim()) return;
    const read = (source: ModelSources) => {
      const dependencies = livingNote ? modelSources([], source, ...livingNote.prior) : source;
      if (livingNote && !dependencies.visitIds.length) return;
      return readSourceVisits(db, dependencies, settings).then((visits) => {
        if (!visits) return;
        const provenance: SourceProvenance = { ...modelSources(visits, dependencies), expeditionIds: [expedition.id] };
        return { text, expedition, source, dependencies, provenance };
      });
    };
    if (expedition.notesSource) return read(expedition.notesSource);
    if (livingNote) return readNotesProvenance(db, expedition).then(read);
  };
  return typeof key === 'string' ? db.expeditions.get(key).then(check) : (check(key) ?? Dexie.Promise.resolve(undefined));
}
