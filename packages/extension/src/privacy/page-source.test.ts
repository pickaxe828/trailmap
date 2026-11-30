import { expect, test } from 'bun:test';
import type { Page, Visit } from '@trailmap/shared';
import { openTrailmapDb } from '../db/db';
import { pageSourceTables, readPageSource } from './page-source';

const url = 'https://learn.test/crdts';
const sourceUrl = 'https://capture.test/crdts';
const visit: Visit = { id: 'read', tabId: 1, url, canonicalUrl: url, title: 'CRDTs', parentVisitId: null, transition: 'link',
  startedAt: 2, activeMs: 60_000, scrollDepth: 1, engagement: 'read', expeditionId: 'expedition' };
const page: Page = { canonicalUrl: url, sourceUrl, sourceVisitId: 'capture', text: 'Replicas converge.', textHash: 'hash',
  summary: null, takeaways: [], embedding: null, pageKind: null, enrichedAt: null };
const settings = { paused: false, skippedHosts: [] };

test.each([
  { name: 'sendable', expected: page.text },
  { name: 'paused', settings: { paused: true } },
  { name: 'skipped capture site', settings: { skippedHosts: ['capture.test'] as string[] } },
  { name: 'denied capture', sourceUrl: 'https://mail.google.com/inbox' },
  { name: 'forgotten capture Visit', forget: 'capture' },
  { name: 'forgotten Page', forget: 'page' },
  { name: 'My notes off', settings: { useMyNotes: false }, expected: page.text },
])('a Page source: $name', async (scenario) => {
  const db = openTrailmapDb(crypto.randomUUID());
  try {
    await db.visits.bulkAdd([visit, { ...visit, id: 'capture', startedAt: 1, url: scenario.sourceUrl ?? sourceUrl, engagement: 'bounced' },
      { ...visit, id: 'bounce', startedAt: 3, engagement: 'bounced' }]);
    await db.pages.add({ ...page, sourceUrl: scenario.sourceUrl ?? sourceUrl });
    if (scenario.forget === 'capture') await db.visits.delete('capture');
    if (scenario.forget === 'page') await db.pages.delete(url);
    const result = await db.transaction('r', pageSourceTables(db), () => readPageSource(db, url, { ...settings, ...scenario.settings }));
    if (!scenario.expected) expect(result).toBeUndefined();
    else expect(result).toMatchObject({ text: scenario.expected, visit: { id: 'read' },
      provenance: { visitIds: ['capture', 'read'], canonicalUrls: [sourceUrl, url], expeditionIds: ['expedition'] } });
  } finally { await db.delete(); }
});
