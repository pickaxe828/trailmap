import { readVisibleConcepts, visibleConceptTables } from '../concepts/read';
import type { TrailmapDb } from '../db/db';
import type { MergeFeedback } from '../learning-preferences/merge-feedback';
import { conceptSourceTables, readConceptSources } from './concept-source';
import { briefMetadata, combineLearningSources } from './learning-source';
import { eligibleMetadata, siteKey, type RecordingSettings } from './policy';
import { modelSources, readSourceVisits, sourceVisitsTables, type SourceProvenance } from './sources';

export const mergingFactsTables = (db: TrailmapDb) => [db.corrections, ...sourceVisitsTables(db), ...visibleConceptTables(db), ...conceptSourceTables(db)];

/** Metadata only. Membership before the merge comes from the log; privacy and Concept visibility are current. */
export function mergingFactsReader(db: TrailmapDb, settings: RecordingSettings) {
  let visible: ReturnType<typeof readVisibleConcepts> | undefined;
  const concepts = new Map<string, ReturnType<typeof readConceptSources>>();

  async function readMember({ expedition, visitIds }: MergeFeedback['pair'][number]) {
    if (settings.paused || expedition.endedAt === null) return;
    const dependencies = expedition.wrapUpSource ? await readSourceVisits(db, expedition.wrapUpSource, settings) : [];
    if (!dependencies) return;
    const visits = (visitIds ? await db.visits.bulkGet(visitIds) : await db.visits.where('expeditionId').equals(expedition.id).toArray())
      .filter((visit): visit is NonNullable<typeof visit> => eligibleMetadata(visit, settings) && visit.startedAt <= expedition.endedAt!);
    if (!visits.length) return;
    const hasRoot = visits.some(({ id }) => id === expedition.rootVisitId);
    const owners = [...new Set([...visits, ...dependencies].flatMap(({ expeditionId }) => expeditionId ? [expeditionId] : []))];
    const sources: SourceProvenance = { ...modelSources(visits, expedition.wrapUpSource), expeditionIds: owners };
    return { facts: {
      title: hasRoot ? briefMetadata(expedition.title) : 'Browsing Expedition',
      drivingQuestion: hasRoot && expedition.drivingQuestion ? briefMetadata(expedition.drivingQuestion) : null,
      sites: [...new Set(visits.flatMap(({ url }) => siteKey(url) ?? []))].sort(),
    }, sources, visitIds: visits.map(({ id }) => id) };
  }

  async function conceptIds(visitIds: string[], expeditionId: string) {
    const evidence = await db.conceptEvidence.where('visitId').anyOf([...visitIds, expeditionId]).toArray();
    return new Set(evidence.map(({ conceptId }) => conceptId));
  }

  return async ({ pair, action, signal }: MergeFeedback) => {
    const earlier = await readMember(pair[0]);
    const later = await readMember(pair[1]);
    if (!earlier || !later) return;
    const [first, second] = pair;
    const earlierIds = await conceptIds(earlier.visitIds, first.expedition.id);
    const laterIds = await conceptIds(later.visitIds, second.expedition.id);
    const shared = new Set([...earlierIds].filter((id) => laterIds.has(id)));
    const conceptSources: SourceProvenance[] = [];
    if (shared.size) {
      visible ??= readVisibleConcepts(db);
      for (const concept of await visible) {
        if (!shared.has(concept.id)) continue;
        let source = concepts.get(concept.id);
        if (!source) concepts.set(concept.id, source = readConceptSources(db, concept, settings));
        const allowed = await source;
        if (allowed) conceptSources.push({ ...modelSources([], allowed.provenance, allowed.captureProvenance),
          expeditionIds: allowed.provenance.expeditionIds });
      }
    }
    return {
      signal, sources: combineLearningSources([earlier.sources, later.sources, ...conceptSources]),
      facts: { earlier: earlier.facts, later: later.facts, gapMs: Math.max(0, second.expedition.startedAt - first.expedition.endedAt!),
        sharedConceptCount: conceptSources.length, suggested: action !== 'missed', action },
    };
  };
}
