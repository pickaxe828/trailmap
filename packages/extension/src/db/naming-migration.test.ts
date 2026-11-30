import { expect, test } from 'bun:test';
import Dexie from 'dexie';
import { createExpeditionsCorrections } from '../expeditions/corrections';
import { readRecentChanges } from '../expeditions/recent';
import { openTrailmapDb } from './db';

test('v15 Expeditions and their reversible corrections keep working under the new names', async () => {
  const name = `trailmap-naming-test-${crypto.randomUUID()}`;
  const previous = new Dexie(name);
  previous.version(15).stores({ expeditions: 'id, startedAt, endedAt, threadId, kind, unseenNotes', corrections: 'id, at, *targetIds' });
  const db = openTrailmapDb(name);
  try {
    // One reclassification in each direction exercises the saved snapshot and the conflict guard.
    // Using the old vocabulary in IDs and user text verifies the upgrade changes only schema values.
    const title = 'Journal for an errand';
    const rows = [
      { id: 'errand', title, kind: 'errand', priorKind: 'learning', logKind: 'journal-classify' },
      { id: 'research', title: 'Research', kind: 'learning', priorKind: 'errand', logKind: 'journal-change' },
    ];
    for (const { id, title, kind, priorKind, logKind } of rows) {
      const session = { id, title, startedAt: 1, endedAt: 2, drivingQuestion: null, threadId: null,
        userEdited: false, fieldNotes: null, myNotes: 'Journal, Atlas, errand' };
      await previous.table('expeditions').add({ ...session, kind, kindOverride: true });
      await previous.table('corrections').add({ id: `change:${id}`, kind: logKind, at: 3,
        targetIds: [id], before: { snapshot: { expeditions: [{ ...session, kind: priorKind }], threads: [], visits: [], queries: [], notes: [] },
          action: 'classify', toKind: kind, selected: [id], scope: [id], threadIds: [], autoMatchable: [], sourceUrls: [] },
        after: JSON.stringify([[[id, null, kind, true, null, 1, 2]], [], [], [], [], []]) });
    }
    await previous.table('corrections').bulkAdd([
      { id: 'old-undo', kind: 'journal-undo', at: 4, targetIds: ['errand'], before: 'errand', after: null },
      { id: 'rename', kind: 'rename', at: 4, targetIds: ['unrelated'], before: { title: 'errand' }, after: { title: 'journal-change' } },
    ]);
    previous.close();

    expect(await db.expeditions.where('kind').equals('non_learning').first()).toMatchObject({ id: 'errand', title });
    expect(await db.corrections.get('change:errand')).toMatchObject({ kind: 'expeditions-classify' });
    expect(await db.corrections.get('change:research')).toMatchObject({ kind: 'expeditions-change' });
    expect(await db.corrections.get('old-undo')).toMatchObject({ kind: 'expeditions-undo', before: 'errand' });
    expect(await db.corrections.get('rename')).toMatchObject({ before: { title: 'errand' }, after: { title: 'journal-change' } });
    expect(await readRecentChanges(db)).toContainEqual({ id: 'change:errand', at: 3, label: `Marked “${title}” as non-learning` });
    let sequence = 0;
    const correct = createExpeditionsCorrections({ db, now: () => 5, newId: () => `undo:${++sequence}` });
    expect(await correct({ action: 'undo', correctionId: 'change:errand' })).not.toBeNull();
    expect(await correct({ action: 'undo', correctionId: 'change:research' })).not.toBeNull();
    expect(await db.expeditions.get('errand')).toMatchObject({ kind: 'learning', title, myNotes: 'Journal, Atlas, errand' });
    expect(await db.expeditions.get('research')).toMatchObject({ kind: 'non_learning' });
    expect(await readRecentChanges(db)).toEqual([]);
  } finally {
    previous.close();
    db.close();
    await db.delete();
  }
});
