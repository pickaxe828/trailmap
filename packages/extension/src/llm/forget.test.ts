import { expect, test } from 'bun:test';
import { forgetCascade } from '../corrections/forget';
import { openTrailmapDb } from '../db/db';

test('Forget removes ID-only audit provenance for a source Expedition, including multi-Expedition requests', async () => {
  const db = openTrailmapDb(crypto.randomUUID());
  try {
    const row = { at: 1, provider: 'test', model: 'test', instructions: 'Summarize', input: [] };
    await db.sentToModel.bulkAdd([
      { ...row, id: 'single', task: 'field_notes', expeditionId: 'lost' },
      { ...row, id: 'multiple', task: 'ask', expeditionIds: ['retained', 'lost'] },
      { ...row, id: 'retained', task: 'ask', expeditionIds: ['retained'] },
    ]);
    let nextId = 0;
    await forgetCascade(db, { kind: 'forget-expedition', expeditionId: 'lost' }, { now: () => 2, newId: () => `id-${++nextId}` });
    expect(await db.sentToModel.toArray()).toEqual([
      { id: 'id-1', at: 2, task: 'forgotten', provider: 'trailmap', model: 'none', input: [],
        instructions: '2 entries about forgotten items were removed from this log. Their content was deleted.' },
      { ...row, id: 'retained', task: 'ask', expeditionIds: ['retained'] },
    ]);
  } finally {
    await db.delete();
  }
});
