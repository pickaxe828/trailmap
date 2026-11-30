import { expect, test } from 'bun:test';
import type { Expedition } from '@trailmap/shared';
import { openTrailmapDb } from '../db/db';
import { myNotesSourceTables, readMyNotes } from './my-notes-source';

const myNotes = 'I learned about replicas.';
const expedition: Expedition = { id: 'expedition', title: 'CRDTs', drivingQuestion: null, kind: 'learning', startedAt: 1, endedAt: 2,
  fieldNotes: null, myNotes, userEdited: false, threadId: null };
const settings = { paused: false, skippedHosts: [] };

test.each([
  { name: 'sendable', sendable: true },
  { name: 'paused', settings: { paused: true } },
  { name: 'skipped site (My notes are not about a site)', settings: { skippedHosts: ['learn.test'] as string[] }, sendable: true },
  { name: 'forgotten Visit keeps them', forgottenVisit: true, sendable: true },
  { name: 'forgotten Expedition', forgottenExpedition: true },
  { name: 'My notes off', settings: { useMyNotes: false } },
])('a My notes source: $name', async (scenario) => {
  const db = openTrailmapDb(crypto.randomUUID());
  try {
    if (!scenario.forgottenExpedition) await db.expeditions.add(expedition);
    const current = { ...settings, ...scenario.settings };
    const mine = await db.transaction('r', myNotesSourceTables(db), () => readMyNotes(db, expedition.id, current));
    if (!scenario.sendable) expect(mine).toBeUndefined();
    else expect(mine).toMatchObject({ text: myNotes, provenance: { visitIds: [], canonicalUrls: [], expeditionIds: ['expedition'] } });
  } finally { await db.delete(); }
});
