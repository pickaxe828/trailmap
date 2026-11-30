import type { Page, Visit } from '@trailmap/shared';
import Dexie from 'dexie';
import type { TrailmapDb } from '../db/db';
import { maySendToModel, type RecordingSettings } from './policy';
import { allowsSources, modelSources, type SourceProvenance } from './sources';

export const pageSourceTables = (db: TrailmapDb) => [db.pages, db.visits];

/** The same gate for a capture from a current transaction or an already-loaded trail. */
export function pageCapture(visit: Visit, page: Page | undefined, settings: RecordingSettings,
  lookupVisit: (id: string) => Visit | undefined) {
  const sourceVisit = page?.sourceVisitId ? lookupVisit(page.sourceVisitId) : undefined;
  if (!page || !maySendToModel(visit, page, settings, sourceVisit)) return;
  const provenance: SourceProvenance = {
    ...modelSources([visit], { visitIds: sourceVisit ? [sourceVisit.id] : [], canonicalUrls: page.sourceUrl ? [page.sourceUrl] : [] }),
    expeditionIds: visit.expeditionId ? [visit.expeditionId] : [],
  };
  return { text: page.text, page, visit, sourceVisit, provenance };
}

export type PageSource = NonNullable<ReturnType<typeof pageCapture>>;

/** Resolve the capture Visit alongside other input reads; `pageCapture` applies the current settings once they finish. */
export function readPageCaptureVisit(db: TrailmapDb, visit: Visit, page: Page) {
  if (!page.sourceVisitId || page.sourceVisitId === visit.id) return Dexie.Promise.resolve(visit);
  return db.visits.get(page.sourceVisitId);
}

/** The specified Visit, or the newest eligible Visit for a ranked Page. Uses `pageSourceTables`. */
export function readPageSource(db: TrailmapDb, canonicalUrl: string, settings: RecordingSettings, visitId?: string) {
  return db.pages.get(canonicalUrl).then((page) => {
    if (!page?.text.trim() || settings.paused) return;
    if (visitId !== undefined) {
      return db.visits.bulkGet([visitId, page.sourceVisitId ?? visitId]).then(([visit, source]) =>
        visit && pageCapture(visit, page, settings, () => source));
    }
    return Dexie.Promise.all([db.visits.where('canonicalUrl').equals(canonicalUrl).toArray(),
      page.sourceVisitId ? db.visits.get(page.sourceVisitId) : undefined]).then(([visits, source]) => {
      for (const visit of visits.sort((a, b) => b.startedAt - a.startedAt)) {
        const found = pageCapture(visit, page, settings, () => source);
        if (found) return found;
      }
    });
  });
}

/** Summary/takeaways have their own (possibly older) capture and input dependencies. */
export function pageEnrichment({ page }: PageSource, visits: ReadonlyMap<string, Visit>, settings: RecordingSettings) {
  if (page.enrichedAt === null || !page.summary) return;
  const inputs = modelSources([], page.enrichmentSources, {
    visitIds: [page.enrichmentVisitId, page.enrichmentSourceVisitId].filter((id): id is string => !!id),
    canonicalUrls: page.enrichmentSourceUrl ? [page.enrichmentSourceUrl] : [],
  });
  if (!allowsSources(inputs, visits, settings)) return;
  return { summary: page.summary, takeaways: page.takeaways, inputs, capture: {
    visitIds: page.sourceVisitId ? [page.sourceVisitId] : [], canonicalUrls: page.sourceUrl ? [page.sourceUrl] : [],
  } };
}
