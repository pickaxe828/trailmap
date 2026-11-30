import type { ForgottenCapture } from '../capture/forget';
import type { ForgetRule } from '../corrections/forget-rule';
import type { TrailmapDb } from '../db/db';
import { enqueuePageEnrichment } from '../enrichment/enqueue';

export async function readForgottenJobs(db: TrailmapDb, capture: ForgottenCapture, expeditions: { explicitIds: ReadonlySet<string>; affectedIds: ReadonlySet<string> }) {
  const { visitIds, removedUrls, invalidatedUrls } = capture;
  const jobs = await db.jobs.filter(({ kind, payload, status }) => 'canonicalUrl' in payload
    ? removedUrls.has(payload.canonicalUrl) || invalidatedUrls.has(payload.canonicalUrl) || visitIds.has(payload.visitId)
    : 'expeditionId' in payload && (expeditions.explicitIds.has(payload.expeditionId) ||
      (expeditions.affectedIds.has(payload.expeditionId) && (kind === 'thread_match' || kind === 'notes_enrichment' ||
        (status === 'leased' && (kind === 'expedition_wrap_up' || kind === 'field_notes')))))).toArray();
  return {
    ids: jobs.map(({ id }) => id),
    notesExpeditions: new Set(jobs.flatMap(({ kind, payload }) => kind === 'notes_enrichment' && 'expeditionId' in payload ? [payload.expeditionId] : [])),
  };
}

export const jobForgetRule: ForgetRule = {
  tables: (db) => [db.jobs, db.pages, db.visits],
  async apply(db, { capture, jobs }, { now, counts }) {
    await db.jobs.bulkDelete(jobs.ids);
    counts.jobs += jobs.ids.length;
    for (const url of new Set([...capture.candidateUrls, ...capture.invalidatedUrls])) {
      if (capture.removedUrls.has(url)) continue;
      const page = await db.pages.get(url);
      const remaining = await db.visits.where('canonicalUrl').equals(url).reverse().sortBy('startedAt');
      const engaged = remaining.find((v) => v.engagement !== 'bounced' && !v.privacyBlocked);
      if (engaged && page) await enqueuePageEnrichment(db, engaged, now(), page);
    }
  },
};
