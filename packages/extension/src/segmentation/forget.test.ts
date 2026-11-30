import { expect, test } from 'bun:test';
import { createCorrections } from '../corrections/corrections';
import { openTrailmapDb } from '../db/db';

test('Forget repairs an Expedition whose notes quoted a Visit outside its trail, keeping My notes', async () => {
  const db = openTrailmapDb(crypto.randomUUID());
  try {
    const lost = 'https://private.test/source';
    const kept = 'https://learn.test/root';
    await db.visits.add({ id: 'root', url: kept, canonicalUrl: kept, title: 'Title root', tabId: 1, parentVisitId: null,
      transition: 'link', startedAt: 1, activeMs: 60_000, scrollDepth: 1, engagement: 'read', expeditionId: 'e1' });
    await db.expeditions.add({ id: 'e1', rootVisitId: 'root', title: 'Private title', drivingQuestion: 'Private question', kind: 'learning',
      startedAt: 1, endedAt: 2, fieldNotes: 'Private field notes', notesSource: { visitIds: ['external'], canonicalUrls: [lost] },
      myNotes: 'My own note', userEdited: false, threadId: null });
    await createCorrections({ db, now: () => 3, newId: () => 'forget' }).forgetSite('private.test');
    expect(await db.expeditions.get('e1')).toMatchObject({ title: 'Title root', fieldNotes: null, drivingQuestion: null, myNotes: 'My own note' });
    expect((await db.expeditions.get('e1'))?.notesSource).toBeUndefined();
  } finally {
    await db.delete();
  }
});
