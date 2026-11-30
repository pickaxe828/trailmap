import { expect, test } from 'bun:test';
import type { Expedition, Visit } from '@trailmap/shared';
import { openTrailmapDb } from '../db/db';
import { myNotesSourceTables, readMyNotes, readStopNote } from './my-notes-source';

const myNotes = 'I learned about replicas.';
const note = { id: 'note', nodeId: 'visit', text: 'I learned about tombstones.', at: 1 };
const expedition: Expedition = { id: 'expedition', title: 'CRDTs', drivingQuestion: null, kind: 'learning', startedAt: 1, endedAt: 2,
  fieldNotes: null, myNotes, userEdited: false, threadId: null };
const settings = { paused: false, skippedHosts: [] };

test.each([
  { name: 'sendable', mine: true, stop: true },
  { name: 'paused', settings: { paused: true } },
  { name: 'skipped stop', settings: { skippedHosts: ['learn.test'] as string[] }, mine: true },
  { name: 'denied stop', denied: true, mine: true },
  { name: 'forgotten stop', forgotten: 'stop', mine: true },
  { name: 'forgotten Expedition and notes', forgotten: 'expedition' },
  { name: 'My notes off', settings: { useMyNotes: false } },
])('a My notes source: $name', async (scenario) => {
  const db = openTrailmapDb(crypto.randomUUID());
  try {
    const url = scenario.denied ? 'https://mail.google.com/inbox' : 'https://learn.test/crdts';
    const visit: Visit = { id: 'visit', tabId: 1, url, canonicalUrl: url, title: 'CRDTs', parentVisitId: null, transition: 'link',
      startedAt: 1, activeMs: 100, scrollDepth: 0, engagement: 'bounced', expeditionId: 'expedition' };
    if (scenario.forgotten !== 'expedition') {
      await db.expeditions.add(expedition);
      await db.notes.add(note);
      if (!scenario.forgotten) await db.visits.add(visit);
    }
    const current = { ...settings, ...scenario.settings };
    const mine = await db.transaction('r', myNotesSourceTables(db), () => readMyNotes(db, expedition.id, current));
    const stop = await db.transaction('r', myNotesSourceTables(db), () => readStopNote(db, note.id, current));
    if (!scenario.mine) expect(mine).toBeUndefined();
    else expect(mine).toMatchObject({ text: myNotes, provenance: { visitIds: [], canonicalUrls: [], expeditionIds: ['expedition'] } });
    if (!scenario.stop) expect(stop).toBeUndefined();
    else expect(stop).toMatchObject({ text: note.text, provenance: { visitIds: ['visit'], canonicalUrls: [url], expeditionIds: ['expedition'] } });
  } finally { await db.delete(); }
});
