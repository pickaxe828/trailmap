import { expect, test } from 'bun:test';
import type { Expedition, Visit } from '@trailmap/shared';
import { openTrailmapDb } from '../db/db';
import { fieldNotesSourceTables, readFieldNotes } from './field-notes-source';

const url = 'https://learn.test/crdts';
const visit: Visit = { id: 'visit', tabId: 1, url, canonicalUrl: url, title: 'CRDTs', parentVisitId: null, transition: 'link',
  startedAt: 1, activeMs: 60_000, scrollDepth: 1, engagement: 'read', expeditionId: 'expedition' };
const expedition: Expedition = { id: 'expedition', title: 'CRDTs', drivingQuestion: null, kind: 'learning', startedAt: 1, endedAt: 2,
  fieldNotes: 'Generated field notes.', userEdited: false, threadId: null, notesSource: { visitIds: ['visit'], canonicalUrls: [url] } };
const settings = { paused: false, skippedHosts: [] };

test.each([
  { name: 'sendable', expected: expedition.fieldNotes },
  { name: 'paused', settings: { paused: true } },
  { name: 'skipped Visit', settings: { skippedHosts: ['learn.test'] as string[] } },
  { name: 'denied provenance URL', denied: true },
  { name: 'forgotten Visit', forget: true },
  { name: 'unprovenanced legacy notes', legacy: true },
  { name: 'My notes off', settings: { useMyNotes: false }, expected: expedition.fieldNotes },
])('a field notes source: $name', async (scenario) => {
  const db = openTrailmapDb(crypto.randomUUID());
  try {
    const notesSource = scenario.legacy ? undefined : { visitIds: ['visit'], canonicalUrls: [scenario.denied ? 'https://mail.google.com/inbox' : url] };
    await db.expeditions.add({ ...expedition, notesSource });
    if (!scenario.forget) await db.visits.add(visit);
    const result = await db.transaction('r', fieldNotesSourceTables(db), () => readFieldNotes(db, expedition.id, { ...settings, ...scenario.settings }));
    if (!scenario.expected) expect(result).toBeUndefined();
    else expect(result).toMatchObject({ text: scenario.expected, provenance: { visitIds: ['visit'], canonicalUrls: [url], expeditionIds: ['expedition'] } });
  } finally { await db.delete(); }
});

test('living notes can use legacy field notes only with recoverable provenance', async () => {
  const db = openTrailmapDb(crypto.randomUUID());
  try {
    await db.expeditions.add({ ...expedition, notesSource: undefined });
    const read = () => db.transaction('r', fieldNotesSourceTables(db), () => readFieldNotes(db, expedition.id, settings, { prior: [] }));
    expect(await read()).toBeUndefined();
    await db.visits.add(visit);
    expect(await read()).toMatchObject({ text: expedition.fieldNotes, source: { visitIds: ['visit'], canonicalUrls: [url] } });
  } finally { await db.delete(); }
});
