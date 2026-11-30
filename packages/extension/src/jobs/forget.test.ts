import { expect, test } from 'bun:test';
import type { Visit } from '@trailmap/shared';
import { forgetCascade } from '../corrections/forget';
import { openTrailmapDb } from '../db/db';
import { enqueueJob } from './queue';

test('Forget drops the old Page job and queues enrichment with the Visit that captured the surviving Page', async () => {
  const db = openTrailmapDb(crypto.randomUUID());
  try {
    const url = 'https://learn.test/topic';
    const lost: Visit = { id: 'lost', canonicalUrl: url, url, title: 'Topic', expeditionId: null, tabId: 1,
      parentVisitId: null, transition: 'link', startedAt: 1, activeMs: 60_000, scrollDepth: 1, engagement: 'read' };
    await db.visits.bulkAdd([lost, { ...lost, id: 'retained', startedAt: 2 }]);
    await db.pages.add({ canonicalUrl: url, sourceUrl: url, sourceVisitId: 'retained', text: 'Retained content', textHash: 'hash',
      summary: 'Derived from the forgotten Visit', takeaways: [], pageKind: 'article', embedding: null, enrichmentVisitId: 'lost', enrichedAt: 3 });
    await enqueueJob(db, { kind: 'page_enrichment', key: 'old', priority: 0,
      payload: { visitId: 'lost', canonicalUrl: url, textHash: 'hash' } }, 3);
    await forgetCascade(db, { kind: 'forget-visits', visitIds: ['lost'] }, { now: () => 4, newId: () => 'unused' });
    expect(await db.pages.get(url)).toMatchObject({ sourceVisitId: 'retained', text: 'Retained content', summary: null });
    expect(await db.jobs.toArray()).toEqual([
      expect.objectContaining({ kind: 'page_enrichment', status: 'pending', payload: expect.objectContaining({ visitId: 'retained' }) }),
    ]);
  } finally {
    await db.delete();
  }
});
