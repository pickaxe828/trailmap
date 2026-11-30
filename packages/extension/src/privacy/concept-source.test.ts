import { expect, test } from 'bun:test';
import type { Concept, Expedition, Page, Visit } from '@trailmap/shared';
import type { ConceptEvidence } from '../concepts/evidence';
import { openTrailmapDb } from '../db/db';
import { conceptSourceTables, readConceptSources } from './concept-source';

const concept: Concept = { id: 'concept', name: 'CRDTs', gloss: 'Replicated data types.', aliases: [], kind: 'concept', embedding: null, exposure: 1, firstSeen: 1 };
const expedition: Expedition = { id: 'expedition', title: 'CRDTs', drivingQuestion: null, kind: 'learning', startedAt: 1, endedAt: 2,
  fieldNotes: null, myNotes: 'CRDTs converge.', userEdited: false, threadId: null };
const url = 'https://learn.test/crdts';
const settings = { paused: false, skippedHosts: [] };

test.each([
  { name: 'all evidence sendable', expected: true },
  { name: 'paused', settings: { paused: true } },
  { name: 'one evidence site skipped', settings: { skippedHosts: ['learn.test'] as string[] } },
  { name: 'one evidence site denied', denied: true },
  { name: 'one evidence Visit forgotten', forgotten: 'visit' },
  { name: 'notes Expedition forgotten', forgotten: 'expedition' },
  { name: 'My notes off, with learned evidence', settings: { useMyNotes: false } },
  { name: 'My notes off, Page evidence only', settings: { useMyNotes: false }, pageOnly: true, expected: true },
])('a Concept source: $name', async (scenario) => {
  const db = openTrailmapDb(crypto.randomUUID());
  try {
    const canonicalUrl = scenario.denied ? 'https://mail.google.com/inbox' : url;
    const visit: Visit = { id: 'visit', tabId: 1, url: canonicalUrl, canonicalUrl, title: 'CRDTs', parentVisitId: null, transition: 'link',
      startedAt: 1, activeMs: 60_000, scrollDepth: 1, engagement: 'read', expeditionId: expedition.id };
    const page: Page = { canonicalUrl, sourceUrl: canonicalUrl, sourceVisitId: visit.id, text: 'CRDTs converge.', textHash: 'hash',
      summary: null, takeaways: [], embedding: null, pageKind: null, enrichedAt: null };
    const evidence: ConceptEvidence = { id: 'page', conceptId: concept.id, visitId: visit.id, role: 'explains', canonicalUrl,
      name: concept.name, kind: concept.kind, gloss: concept.gloss, salience: 'central', startedAt: 1, embedding: null };
    await db.concepts.add(concept);
    if (scenario.forgotten !== 'visit') await db.visits.add(visit);
    if (scenario.forgotten !== 'expedition') await db.expeditions.add(expedition);
    await db.pages.add(page);
    await db.conceptEvidence.add(evidence);
    if (!scenario.pageOnly) await db.conceptEvidence.add({ ...evidence, id: 'notes', role: 'learned', visitId: expedition.id, expeditionId: expedition.id, canonicalUrl: '' });
    const result = await db.transaction('r', conceptSourceTables(db), () => readConceptSources(db, concept, { ...settings, ...scenario.settings }));
    if (!scenario.expected) expect(result).toBeUndefined();
    else expect(result).toMatchObject({ text: { name: concept.name, gloss: concept.gloss },
      provenance: { visitIds: ['visit'], canonicalUrls: [url], expeditionIds: ['expedition'] } });
  } finally { await db.delete(); }
});
