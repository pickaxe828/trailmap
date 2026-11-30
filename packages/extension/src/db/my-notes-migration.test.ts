import { expect, test } from 'bun:test';
import Dexie from 'dexie';
import { MY_NOTES_LIMIT } from '../corrections/messages';
import { createExpeditionsCorrections } from '../expeditions/corrections';
import { readRecentChanges, undoRefusal } from '../expeditions/recent';
import { openTrailmapDb } from './db';

test('v16 stop notes become one Expedition’s My notes in Trail order without losing overflow', async () => {
  const name = `trailmap-notes-migration-${crypto.randomUUID()}`;
  const previous = new Dexie(name);
  previous.version(16).stores({
    expeditions: 'id, startedAt, endedAt, threadId, kind, unseenNotes', notes: 'id, nodeId, at',
    visits: 'id, canonicalUrl, tabId, parentVisitId, startedAt, expeditionId, [segmentationPending+startedAt], captureDocumentId',
    queries: 'id, expeditionId, at, visitId', corrections: 'id, at, *targetIds',
    conceptEvidence: 'id, conceptId, visitId, sourceVisitId, canonicalUrl, expeditionId',
  });
  const db = openTrailmapDb(name);
  try {
    const original = 'Already written. ' + 'x'.repeat(MY_NOTES_LIMIT - 17);
    await previous.table('expeditions').add({ id: 'exp', title: 'Replication', kind: 'learning', startedAt: 1, endedAt: 10, myNotes: original });
    await previous.table('visits').bulkAdd([
      { id: 'b', expeditionId: 'exp', title: 'Replicated lists', startedAt: 2 },
      { id: 'a', expeditionId: 'exp', title: 'Generic search title', startedAt: 2 },
      { id: 'c', expeditionId: 'exp', title: '', url: 'https://learn.test/c', startedAt: 3 },
    ]);
    await previous.table('queries').add({ id: 'query', visitId: 'a', expeditionId: 'exp', q: 'crdt deletes', at: 2 });
    await previous.table('notes').bulkAdd([
      { id: 'n0', nodeId: 'c', text: 'Read next.', at: 4 },
      { id: 'n1', nodeId: 'b', text: '  Keep the indentation.', at: 5 },
      { id: 'n2', nodeId: 'query', text: 'Look up tombstones.', at: 6 },
    ]);
    const evidence = { role: 'learned', expeditionId: 'exp', canonicalUrl: '', startedAt: 1, name: 'Tombstone', kind: 'concept', gloss: 'g', salience: 'central' };
    await previous.table('conceptEvidence').bulkAdd([
      { ...evidence, id: 'from-stop', conceptId: 't', visitId: 'b' },
      { ...evidence, id: 'from-notes', conceptId: 't', visitId: 'exp' },
      { ...evidence, id: 'new-anchor', conceptId: 'r', visitId: 'query' },
    ]);
    await previous.table('corrections').add({ id: 'old', at: 5, kind: 'note', targetIds: ['b'],
      before: { text: 'Old edit' }, after: { text: '  Keep the indentation.' } });
    previous.close();

    expect((await db.expeditions.get('exp'))?.myNotes).toBe(`${original}\n\n### crdt deletes\n\nLook up tombstones.\n\n### Replicated lists\n\n  Keep the indentation.\n\n### learn.test\n\nRead next.`);
    expect(db.tables.map(({ name }) => name)).not.toContain('notes');
    expect(await db.conceptEvidence.toArray()).toMatchObject([
      { id: 'from-notes', conceptId: 't', visitId: 'exp' }, { id: 'new-anchor', conceptId: 'r', visitId: 'exp' },
    ]);
    expect(await db.jobs.toArray()).toMatchObject([{ kind: 'notes_enrichment', status: 'pending', payload: { expeditionId: 'exp' } }]);
    expect(await db.corrections.where('targetIds').equals('exp').toArray()).toContainEqual(expect.objectContaining({
      kind: 'my-notes', before: { length: original.length }, after: { length: original.length + 114 },
    }));
    const correct = createExpeditionsCorrections({ db, now: () => 12, newId: () => 'undo' });
    expect(await readRecentChanges(db)).toEqual([]);
    expect(await correct({ action: 'undo', correctionId: 'old' })).toBeNull();
    expect(await undoRefusal(db, 'old')).toBe('conflict');
  } finally {
    previous.close();
    db.close();
    await db.delete();
  }
});
