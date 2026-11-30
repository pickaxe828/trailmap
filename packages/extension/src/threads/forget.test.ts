import { expect, test } from 'bun:test';
import type { Expedition, Visit } from '@trailmap/shared';
import { createCorrections } from '../corrections/corrections';
import { openTrailmapDb } from '../db/db';
import { enqueueThreadMatch } from './match';
import { newThread } from './model';

const url = (id: string) => `https://learn.test/${id}`;
const visit = (id: string, expeditionId: string, startedAt: number): Visit => ({
  id, url: url(id), canonicalUrl: url(id), expeditionId, startedAt, title: `Title ${id}`, engagement: 'read',
  tabId: 1, parentVisitId: null, transition: 'link', activeMs: 60_000, scrollDepth: 1,
});

test('Forget repairs the Thread title and only queues a new match for members whose field notes survived', async () => {
  const db = openTrailmapDb(crypto.randomUUID());
  try {
    const first: Expedition = { id: 'first', rootVisitId: 'lost', title: 'Forgotten title', drivingQuestion: 'Forgotten question',
      startedAt: 1, endedAt: 3, kind: 'learning', fieldNotes: 'Forgotten notes', userEdited: false, threadId: 'thread', notesWrittenAt: 3 };
    const second: Expedition = { ...first, id: 'second', rootVisitId: 'other', title: 'Other', drivingQuestion: null,
      startedAt: 4, endedAt: 5, fieldNotes: 'Other notes', notesWrittenAt: 5 };
    const signature = { vector: Int8Array.of(127), conceptIds: ['tombstone'] };
    await db.expeditions.bulkAdd([{ ...first, threadSignature: signature }, { ...second, threadSignature: signature }]);
    await db.threads.add({ ...newThread('thread', 6), title: first.title, livingNote: 'Forgotten synthesis', conceptIds: signature.conceptIds });
    await db.visits.bulkAdd([visit('lost', first.id, 1), visit('kept', first.id, 2), visit('other', second.id, 4)]);
    await db.conceptEvidence.bulkAdd(['lost', 'other'].map((id) => ({ id, conceptId: 'tombstone', name: 'Tombstone', kind: 'concept', gloss: 'Deletion marker',
      visitId: id, canonicalUrl: url(id), startedAt: 1, embedding: null, role: 'explains', salience: 'central' })));
    for (const session of [first, second]) await enqueueThreadMatch(db, session, 6);
    await db.jobs.toCollection().modify({ status: 'done' });

    await createCorrections({ db, now: () => 10, newId: () => 'forget' }).forgetPage(url('lost'));

    expect(await db.threads.get('thread')).toMatchObject({ title: 'Title kept', livingNote: null, conceptIds: [] });
    expect(await db.expeditions.get(first.id)).toMatchObject({ rootVisitId: 'kept', fieldNotes: null });
    expect((await db.expeditions.get(second.id))?.threadSignature).toBeUndefined();
    expect(await db.jobs.filter(({ kind }) => kind === 'thread_match').toArray()).toEqual([
      expect.objectContaining({ status: 'pending', createdAt: 10, payload: expect.objectContaining({ expeditionId: second.id }) }),
    ]);
  } finally {
    await db.delete();
  }
});
