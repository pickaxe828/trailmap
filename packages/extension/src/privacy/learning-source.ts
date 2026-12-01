import type { Expedition, Visit } from '@trailmap/shared';
import { googleSearchSurface } from '../capture/search';
import type { TrailmapDb } from '../db/db';
import type { OrganisingPreference } from '../learning-preferences/types';
import { allowsMyNotes, myNotesSourceTables } from './my-notes-source';
import { eligibleMetadata, recordingState, siteKey, type RecordingSettings } from './policy';
import { modelSources, readSourceVisits, sourceVisitsTables, type SourceProvenance } from './sources';

export const learningFactsTables = (db: TrailmapDb) => [...new Set([
  ...sourceVisitsTables(db), ...myNotesSourceTables(db), db.queries, db.highlights, db.corrections,
])];
export const learnedPreferenceSourceTables = (db: TrailmapDb) => [db.expeditions, ...sourceVisitsTables(db)];

export function combineLearningSources(sources: SourceProvenance[]): SourceProvenance {
  return { ...modelSources([], ...sources), expeditionIds: [...new Set(sources.flatMap(({ expeditionIds }) => expeditionIds))].sort() };
}

/** Model-generated preferences are sendable only while every input dependency is still sendable. */
export async function readLearnedPreferences<T extends OrganisingPreference>(db: TrailmapDb, rows: T[], settings: RecordingSettings) {
  const allowed: T[] = [];
  for (const row of rows) {
    if (!(await db.expeditions.bulkGet(row.sources.expeditionIds)).every(Boolean)) continue;
    if (await readSourceVisits(db, row.sources, settings)) allowed.push(row);
  }
  return allowed;
}

export const briefMetadata = (value: string) => value.trim().replace(/\s+/g, ' ').slice(0, 240);

/** Privacy projection for Learning classification. No Page, Query, Highlight, or My notes text is read into the input. */
export async function readLearningFacts(db: TrailmapDb, expedition: Expedition, settings: RecordingSettings,
  options: { at: number; followUpThrough?: number; previous?: Expedition }) {
  const endedAt = expedition.endedAt;
  if (endedAt === null || settings.paused) return;
  const { id, wrapUpSource } = expedition;
  const previousSource = options.previous?.wrapUpSource;
  // A title, question, or model-generated label can depend on other Expeditions.
  if (wrapUpSource && !await readSourceVisits(db, wrapUpSource, settings)) return;
  if (previousSource && previousSource !== wrapUpSource && !await readSourceVisits(db, previousSource, settings)) return;
  const visits = await db.visits.where('expeditionId').equals(id).filter((visit) =>
    visit.startedAt <= endedAt && eligibleMetadata(visit, settings)).toArray();
  if (!visits.length) return;
  const visitIds = new Set(visits.map((visit) => visit.id));
  const queryIds = new Set((await db.queries.where('expeditionId').equals(id)
    .filter((query) => !!query.visitId && visitIds.has(query.visitId!)).toArray()).map(({ visitId }) => visitId));
  const pageVisits = visits.filter((visit) => !queryIds.has(visit.id) && (visit.aiConversation || !googleSearchSurface(visit.url)));
  const hasHighlight = !!await db.highlights.where('visitId').anyOf([...visitIds]).filter(({ canonicalUrl, at }) =>
    at <= options.at && (!canonicalUrl || recordingState(canonicalUrl, settings) === 'recording')).first();
  const noteEdits = allowsMyNotes(settings) ? await db.corrections.where('targetIds').equals(id).filter((row) =>
    row.kind === 'my-notes' && row.targetIds[0] === id && row.at <= options.at).toArray() : [];
  const hasMyNotes = allowsMyNotes(settings) && ((!!expedition.myNotes?.trim() &&
    (expedition.myNotesAt ?? endedAt) <= options.at) || noteEdits.some(({ after }) => !!(after as { length?: number } | null)?.length));
  const noteInWindow = allowsMyNotes(settings) && options.followUpThrough !== undefined &&
    [expedition.myNotesAt, ...noteEdits.map(({ at }) => at)].some((at) => at !== undefined && at > endedAt && at <= options.followUpThrough!);

  const sources = new Map(visits.map((visit) => [visit.id, visit]));
  const expeditionIds = new Set([id]);
  const useName = !!expedition.rootVisitId && visitIds.has(expedition.rootVisitId);
  const followUpThrough = options.followUpThrough;
  let followUp = noteInWindow;
  if (!followUp && followUpThrough !== undefined) {
    const revisited = await db.visits.where('canonicalUrl').anyOf([...new Set(pageVisits.map(({ canonicalUrl }) => canonicalUrl))])
      .filter((visit) => visit.startedAt > endedAt && visit.startedAt <= followUpThrough && eligibleMetadata(visit, settings)).first();
    if (revisited) {
      followUp = true;
      sources.set(revisited.id, revisited);
      if (revisited.expeditionId) expeditionIds.add(revisited.expeditionId);
    } else {
      const thread = expedition.threadId ?? options.previous?.threadId;
      const later = thread ? await db.expeditions.where('threadId').equals(thread).filter((row) => row.id !== id &&
        row.startedAt > endedAt && row.startedAt <= followUpThrough && (row.threadJoinedAt ?? row.endedAt ?? row.startedAt) <= followUpThrough).toArray() : [];
      for (const member of later) {
        const root = member.rootVisitId ? await db.visits.get(member.rootVisitId) : undefined;
        if (!eligibleMetadata(root, settings)) continue;
        followUp = true;
        sources.set(root.id, root);
        expeditionIds.add(member.id);
        break;
      }
    }
  }
  const engagement: Record<Visit['engagement'], number> = { read: 0, skimmed: 0, bounced: 0 };
  for (const visit of pageVisits) engagement[visit.engagement]++;
  return {
    facts: {
      title: useName ? briefMetadata(expedition.title) : 'Browsing Expedition',
      drivingQuestion: useName && expedition.drivingQuestion ? briefMetadata(expedition.drivingQuestion) : null,
      sites: [...new Set(visits.flatMap(({ url }) => siteKey(url) ?? []))].sort(),
      pageCount: pageVisits.length, searchCount: queryIds.size, activeMs: visits.reduce((total, visit) => total + visit.activeMs, 0),
      engagement, wroteNotesOrHighlight: hasMyNotes || hasHighlight,
      ...(followUpThrough === undefined ? {} : { followUp }),
    },
    sources: { ...modelSources([...sources.values()], wrapUpSource, previousSource),
      expeditionIds: [...expeditionIds].sort() } satisfies SourceProvenance,
  };
}