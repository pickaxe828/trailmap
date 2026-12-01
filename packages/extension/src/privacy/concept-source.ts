import type { Concept, Expedition, Visit } from '@trailmap/shared';
import type { TrailmapDb } from '../db/db';
import { allowsMyNotes } from './my-notes-source';
import { pageSourceTables, readPageSource } from './page-source';
import type { RecordingSettings } from './policy';
import { modelSources, type SourceProvenance } from './sources';

export const conceptSourceTables = (db: TrailmapDb) => [db.conceptEvidence, db.expeditions, ...pageSourceTables(db)];

type Anchor = { kind: 'expedition'; expedition: Expedition } | { kind: 'visit'; visit: Visit };

/** Use a current Concept projection (e.g. the concept map) from the same transaction. One blocked evidence row hides the whole Concept. */
export async function readConceptSources(db: TrailmapDb, { id, name, gloss }: Pick<Concept, 'id' | 'name' | 'gloss'>, settings: RecordingSettings) {
  const rows = await db.conceptEvidence.where('conceptId').equals(id).toArray();
  if (settings.paused) return;
  const visits: Visit[] = [];
  const captures: SourceProvenance[] = [];
  const expeditionIds = new Set<string>();
  let anchor: Anchor | undefined;
  for (const row of rows) {
    if (row.role === 'learned' && row.visitId === row.expeditionId) {
      if (!allowsMyNotes(settings)) return;
      const expedition = await db.expeditions.get(row.visitId);
      if (!expedition) return;
      expeditionIds.add(expedition.id);
      anchor ??= { kind: 'expedition', expedition };
      continue;
    }
    // Learned evidence is always anchored at its Expedition (handled above).
    if (row.role === 'learned') return;
    const page = await readPageSource(db, row.canonicalUrl, settings, row.visitId);
    if (!page) return;
    const visit = page.visit;
    visits.push(visit);
    captures.push(page.provenance);
    const expedition = visit.expeditionId ? await db.expeditions.get(visit.expeditionId) : undefined;
    if (expedition) expeditionIds.add(expedition.id);
    anchor ??= expedition ? { kind: 'expedition', expedition } : { kind: 'visit', visit };
  }
  if (!anchor) return;
  // Existing audit scopes: Ask/Digest track Visit URLs as well; Review records the canonical URL of each evidence Visit.
  const provenance: SourceProvenance = { ...modelSources(visits), expeditionIds: [...expeditionIds] };
  return { text: { name, gloss }, provenance, anchor, canonicalVisitUrls: visits.map(({ canonicalUrl }) => canonicalUrl),
    captureProvenance: modelSources([], ...captures) };
}
