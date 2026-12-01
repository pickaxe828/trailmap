import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { Expedition, Page, Visit } from '@trailmap/shared';
import { openTrailmapDb } from '../db/db';
import { createCorrections } from './corrections';
import { forgetCascade, forgetTables } from './forget';

let db: ReturnType<typeof openTrailmapDb>;
let ids: number;
beforeEach(() => { db = openTrailmapDb(crypto.randomUUID()); ids = 0; });
afterEach(() => db.delete());
const corrections = () => createCorrections({ db, now: () => 5_000 + ids, newId: () => `id-${++ids}` });

const SECRET = 'zebra-finance-secret';
const visit = (id: string, host: string, extra: Partial<Visit> = {}): Visit => ({
  id, url: `https://${host}/${id}`, canonicalUrl: `https://${host}/${id}`, title: `Title ${id}`, tabId: 1,
  parentVisitId: null, transition: 'link', startedAt: 100, activeMs: 0, scrollDepth: 0, engagement: 'read',
  expeditionId: 'e1', ...extra,
});
const expedition = (id: string, extra: Partial<Expedition> = {}): Expedition => ({
  id, rootVisitId: undefined, centroid: null, title: `Expedition ${id}`, drivingQuestion: null, kind: 'learning',
  startedAt: 100, endedAt: null, fieldNotes: null, userEdited: false, threadId: null, ...extra,
});
const page = (url: string, extra: Partial<Page> = {}): Page => ({
  canonicalUrl: url, text: `body of ${url} ${url.includes('secret.example') ? SECRET : ''}`, textHash: 'h',
  summary: `summary ${url.includes('secret.example') ? SECRET : ''}`, takeaways: [url.includes('secret.example') ? SECRET : 'ok'],
  embedding: null, pageKind: 'article', enrichedAt: 1, ...extra,
});

/** e1: secret.example (root, with Query) -> a.example; e2: b.example plus a second visit to the secret page. */
async function seed() {
  await db.expeditions.bulkPut([
    expedition('e1', { rootVisitId: 's', title: `search ${SECRET}`, fieldNotes: 'field notes', unseenNotes: 1, notesWrittenAt: 9,
      mergeSuggestions: [{ expeditionId: 'e2', reason: SECRET }] }),
    expedition('e2', { rootVisitId: 'b', title: 'Other' }),
  ]);
  await db.visits.bulkPut([
    visit('s', 'secret.example', { startedAt: 100 }),
    visit('a', 'a.example', { startedAt: 200, parentVisitId: 's' }),
    visit('b', 'b.example', { expeditionId: 'e2', startedAt: 150 }),
    visit('s2', 'secret.example', { expeditionId: 'e2', startedAt: 300, canonicalUrl: 'https://secret.example/s' }),
  ]);
  await db.queries.put({ id: 'q-s', visitId: 's', engine: 'google', q: SECRET, at: 100, expeditionId: 'e1' });
  await db.pages.bulkPut([
    page('https://secret.example/s'), page('https://a.example/a', { summary: 'a notes' }), page('https://b.example/b'),
  ]);
  await db.highlights.bulkPut([
    { id: 'h1', visitId: 's', canonicalUrl: 'https://secret.example/s', text: SECRET, at: 1, source: 'selection' },
    { id: 'h2', visitId: 'a', canonicalUrl: 'https://a.example/a', text: 'keep me', at: 1, source: 'copy' },
  ]);
  await db.jobs.bulkPut([
    { id: 'j1', kind: 'page_enrichment', key: 'k1', priority: 0, createdAt: 1, status: 'pending', availableAt: 1, failures: 0,
      payload: { canonicalUrl: 'https://secret.example/s', textHash: 'h', visitId: 's' } },
    { id: 'j2', kind: 'page_enrichment', key: 'k2', priority: 0, createdAt: 1, status: 'done', availableAt: 1, failures: 0,
      payload: { canonicalUrl: 'https://a.example/a', textHash: 'h', visitId: 'a' } },
    { id: 'j3', kind: 'field_notes', key: 'k3', priority: 1, createdAt: 1, status: 'pending', availableAt: 1, failures: 0,
      payload: { expeditionId: 'e1', endedAt: 5, revision: 0 } },
  ]);
  const sent = { provider: 'p', model: 'm', instructions: 'i', input: [{ role: 'user' as const, content: SECRET }] };
  await db.sentToModel.bulkPut([
    { id: 'm1', at: 1, task: 'page_enrichment', canonicalUrl: 'https://secret.example/s', ...sent },
    { id: 'm3', at: 3, task: 'field_notes', expeditionId: 'e1', ...sent,
      canonicalUrls: ['https://secret.example/s', 'https://a.example/a'] },
    { id: 'm2', at: 2, task: 'page_enrichment', canonicalUrl: 'https://a.example/a', ...sent, input: [{ role: 'user', content: 'fine' }] },
  ]);
  // Deliberately echo forgotten text in both kinds, in active and removed rows.
  const sources = { expeditionIds: ['e1'], visitIds: ['s'], canonicalUrls: ['https://secret.example/s'] };
  const signal = { correctionId: 'dismissal', expeditionIds: ['e1', 'e2'] as [string, string] };
  await db.corrections.add({ id: signal.correctionId, at: 1, kind: 'expeditions-dismiss', targetIds: ['e1', 'e2'], before: {}, after: {} });
  await db.learningPreferenceState.add({ id: 'learning', enabled: true, revision: 1, preferenceVersion: 1, processed: [], processedMerges: [signal] });
  await db.organisingPreferences.bulkPut([undefined, true as const].flatMap((removed) => [
    { id: `p-${!!removed}`, statement: SECRET, side: 'learning' as const, kind: 'learning' as const, basedOn: ['e1'], reclassifications: [], sources, removed },
    { id: `p-merge-${!!removed}`, statement: SECRET, kind: 'merging' as const, mergeFeedbacks: [signal], basedOn: ['e1', 'e2'], reclassifications: [], sources, removed },
  ]));
  await db.relabelSuggestions.add({ expeditionId: 'e2', endedAt: 1, from: 'learning', side: 'non_learning', preferenceIds: ['p-false'], sources });
  await db.edges.bulkPut([
    { id: 'edge1', from: 's', to: 'a', type: 'navigated_from', weight: 1, evidence: ['s', 'a'] },
    { id: 'edge2', from: 'c1', to: 'c2', type: 'teaches', weight: 1, evidence: ['s', 'a'] },
    { id: 'edge3', from: 'c1', to: 'c3', type: 'uses', weight: 1, evidence: ['s'] },
  ]);
  const c = corrections();
  // My notes saved from the forgotten page: the Expedition keeps its notes, and the log keeps lengths only.
  const edit = { sessionId: 'my-notes-edit', visitId: 's' };
  await c.editMyNotes('e1', 'keep my notes', edit);
  await c.editMyNotes('e1', 'keep my notes, edited', edit);
  await c.star('a', true);
}

async function everything() {
  const rows = await Promise.all(db.tables.map((t) => t.toArray()));
  return JSON.stringify(rows);
}

test('forgetting the last Visit keeps My notes and learned evidence until the Expedition is forgotten', async () => {
  const myNotes = 'What I learned is independent of this Visit.';
  const stop = visit('last', 'secret.example', { title: SECRET });
  await db.expeditions.put(expedition('e1', { myNotes, rootVisitId: stop.id, title: SECRET, fieldNotes: SECRET }));
  await db.visits.put(stop);
  await db.conceptEvidence.put({ id: 'learned', expeditionId: 'e1', visitId: 'e1', canonicalUrl: '', conceptId: 'c1',
    role: 'learned', salience: 'central', name: 'Tombstone', kind: 'concept', gloss: 'Marker for a removed item', startedAt: 1, embedding: null });
  await corrections().forgetPage(stop.canonicalUrl);
  expect(await db.expeditions.get('e1')).toMatchObject({ myNotes, fieldNotes: null });
  expect(await db.visits.count()).toBe(0);
  expect(await db.conceptEvidence.get('learned')).toBeDefined();
  expect(await everything()).not.toContain(SECRET);

  await corrections().forgetExpedition('e1');
  expect(await db.expeditions.get('e1')).toBeUndefined();
  expect(await db.conceptEvidence.get('learned')).toBeUndefined();
  expect(await everything()).not.toContain(myNotes);
});

test('each IndexedDB table has a Forget rule or is explicitly independent of captured sources', () => {
  const claimed = forgetTables(db).map(({ name }) => name);
  // These contain provider/queue state or content-free lifetime counters, not source records.
  const independent = ['queueHolds', 'modelHealth', 'aiModeStats'];
  expect([...claimed, ...independent].sort()).toEqual(db.tables.map(({ name }) => name).sort());
});

test('a late Forget failure rolls back the entire deletion', async () => {
  await seed();
  const before = await everything();
  // The first new id writes the audit tombstone. The second tries to write the correction.
  let writes = 0;
  const lateFailure = createCorrections({ db, now: () => 5_000, newId: () => {
    if (++writes === 1) return 'audit';
    throw new Error('Correction ID unavailable');
  } });
  await expect(lateFailure.forgetPage('https://secret.example/s')).rejects.toThrow('Correction ID unavailable');
  expect(await everything()).toBe(before);
});

test('delete everything clears the local database, without leaving Forget log rows', async () => {
  await seed();
  await db.aiModeStats.add({ id: 'google-ai-mode', successes: 1, failures: 1 });
  const result = await forgetCascade(db, { kind: 'delete-everything' }, { now: () => 5_000, newId: () => `id-${++ids}` });
  expect(result.visitIds.sort()).toEqual(['a', 'b', 's', 's2']);
  expect((await Promise.all(db.tables.map((table) => table.count()))).every((count) => count === 0)).toBe(true);
});

test('forgetting a Page removes its Visits, Query, Highlights, jobs, audit rows and log entries everywhere', async () => {
  await seed();
  await corrections().forgetPage('https://secret.example/s');

  const left = await everything();
  expect(left).not.toContain(SECRET);
  expect(left).not.toContain('secret.example');
  expect((await db.visits.toArray()).map((v) => v.id).sort()).toEqual(['a', 'b']);
  expect((await db.pages.toArray()).map((p) => p.canonicalUrl).sort()).toEqual(['https://a.example/a', 'https://b.example/b']);
  expect((await db.highlights.toArray()).map((h) => h.id)).toEqual(['h2']);
  // My notes belong to the Expedition, so forgetting one of its pages keeps them (and their pending enrichment).
  expect((await db.expeditions.get('e1'))?.myNotes).toBe('keep my notes, edited');
  expect((await db.jobs.toArray()).map((j) => j.kind).sort()).toEqual(['field_notes', 'notes_enrichment', 'page_enrichment']);
  expect((await db.sentToModel.toArray()).map((row) => row.id)).not.toContain('m3'); // it quoted the forgotten Page
  expect(await db.queries.count()).toBe(0);
  // Edges that depended on the forgotten Visit lose it; an edge left without evidence goes away.
  expect((await db.edges.toArray()).map((e) => [e.id, e.evidence])).toEqual([['edge2', ['a']]]);
  // e1 lost its root and its derived, non-user fields; e2 is untouched.
  expect(await db.expeditions.get('e1')).toMatchObject({ rootVisitId: 'a', title: 'Title a', fieldNotes: null, mergeSuggestions: [] });
  expect((await db.expeditions.get('e1'))!.unseenNotes).toBeUndefined();
  expect(await db.expeditions.get('e2')).toMatchObject({ rootVisitId: 'b', title: 'Other' });
});

test('forgetting records that audit rows were removed without keeping their content, and logs the forget with counts only', async () => {
  await seed();
  await corrections().forgetPage('https://secret.example/s');

  const audit = await db.sentToModel.orderBy('at').toArray();
  expect(audit.map((row) => row.id)).toContain('m2');
  expect(audit.map((row) => row.id)).not.toContain('m1');
  const tombstone = audit.find((row) => row.task === 'forgotten')!;
  expect(tombstone.instructions).toMatch(/2 .*removed/);
  expect(tombstone.canonicalUrl).toBeUndefined();
  const forgotten = (await db.corrections.toArray()).find((entry) => entry.kind === 'forget-page')!;
  expect(forgotten.targetIds).toEqual([]);
  expect(forgotten.before).toMatchObject({ visits: 2, pages: 1, highlights: 1, notes: 0, jobs: 2, auditRows: 2 });
  expect(forgotten.after).toBeNull();
  expect((await db.corrections.toArray()).some((e) => e.kind === 'star')).toBe(true); // unrelated entries stay
});

test('forgetting an Expedition keeps a shared Page only if it has surviving capture provenance', async () => {
  await seed();
  await db.pages.update('https://secret.example/s', { sourceVisitId: 's2' });
  const { visitIds } = await corrections().forgetExpedition('e1');
  expect(visitIds.sort()).toEqual(['a', 's']);

  expect(await db.expeditions.get('e1')).toBeUndefined();
  expect((await db.visits.toArray()).map((v) => v.id).sort()).toEqual(['b', 's2']);
  // s2 still visited the secret Page, so its text and audit rows stay until that visit is forgotten too.
  expect((await db.pages.get('https://secret.example/s'))).toBeDefined();
  expect((await db.pages.get('https://a.example/a'))).toBeUndefined();
  expect(await db.queries.count()).toBe(0);
  expect((await db.jobs.get('j3'))).toBeUndefined(); // the forgotten Expedition's field-notes job
  expect((await db.highlights.get('h1'))).toBeUndefined();
  await corrections().forgetExpedition('e2');
  expect(await everything()).not.toContain('secret.example');
});

test('forgetting a session removes its contribution from a surviving thread and its living-note audit', async () => {
  const threadId = 'thread';
  const sessions = ['forgotten', 'second', 'third'];
  await db.expeditions.bulkAdd(sessions.map((id, i) => expedition(id, { threadId, rootVisitId: id, startedAt: i, endedAt: i + 1,
    ...(i === 0 ? { title: SECRET, fieldNotes: SECRET } : { fieldNotes: 'Other field notes' }),
  })));
  await db.visits.bulkAdd(sessions.map((id) => visit(id, 'learn.example', { expeditionId: id })));
  await db.threads.add({ id: threadId, title: SECRET, question: SECRET, status: 'active', lastActiveAt: 3,
    livingNote: SECRET, centroid: null, conceptIds: [], notedExpeditionIds: sessions });
  await db.sentToModel.add({ id: 'living', task: 'living_note', at: 5, provider: 'fixture', model: 'fixture', instructions: 'Update', outcome: 'succeeded', finishedAt: 6, output: { markdown: 'secret old note' },
    input: [{ role: 'user', content: SECRET }], expeditionId: 'third', visitIds: sessions });

  await corrections().forgetExpedition('forgotten');
  expect(await everything()).not.toContain(SECRET);
  expect(await db.threads.get(threadId)).toMatchObject({ title: 'Expedition second', livingNote: null, notedExpeditionIds: [] });
  expect((await db.jobs.toArray()).map(({ kind }) => kind)).toEqual(['living_note']);
});

test('forgetting a site removes every Visit and Page on that host and its subdomains', async () => {
  await seed();
  await db.pages.put(page('https://docs.secret.example/only-highlight', { sourceUrl: 'https://docs.secret.example/only-highlight' }));
  await db.visits.put(visit('sub', 'docs.secret.example', { expeditionId: 'e2' }));
  await db.visits.put(visit('lookalike', 'notsecret.example', { expeditionId: 'e2' }));
  await corrections().forgetSite('secret.example');

  expect((await db.visits.toArray()).map((v) => v.id).sort()).toEqual(['a', 'b', 'lookalike']);
  expect(await db.pages.get('https://docs.secret.example/only-highlight')).toBeUndefined();
  expect(await everything()).not.toContain('//secret.example');
});

test('Forget Site keeps an allowed alias Visit but purges its forgotten shared Page capture', async () => {
  const allowed = visit('allowed', 'learn.example', { expeditionId: null });
  const secret = visit('secret', 'secret.example', { canonicalUrl: allowed.canonicalUrl, expeditionId: null });
  await db.visits.bulkAdd([allowed, secret, visit('history:42', 'secret.example', { expeditionId: null })]);
  await db.pages.add(page(allowed.canonicalUrl, { sourceUrl: secret.url, sourceVisitId: secret.id, text: SECRET, enrichedAt: null }));
  await corrections().forgetSite('secret.example');
  expect(await db.visits.toArray()).toEqual([allowed]);
  expect(await db.pages.count()).toBe(0);
  expect(await db.jobs.count()).toBe(0);
  expect(await everything()).not.toContain(SECRET);
});

test('Forget clears a Non-learning Expedition title derived from a non-root Visit', async () => {
  await db.visits.bulkAdd([visit('root', 'learn.example'), visit('secret', 'secret.example')]);
  await db.expeditions.add(expedition('e1', { rootVisitId: 'root', endedAt: 200, kind: 'non_learning', wrappedUpAt: 300,
    title: SECRET, drivingQuestion: SECRET }));
  await corrections().forgetSite('secret.example');
  expect(await db.expeditions.get('e1')).toMatchObject({ title: 'Title root', drivingQuestion: null });
  expect(await everything()).not.toContain(SECRET);
});

test('Forget purges the split snapshots for moved descendants and renames of indirectly deleted Expeditions', async () => {
  const c = corrections();
  await db.expeditions.add(expedition('e1', { rootVisitId: 'root' }));
  await db.visits.bulkAdd([visit('root', 'learn.example'), visit('branch', 'learn.example', { parentVisitId: 'root' }),
    visit('secret', 'secret.example', { parentVisitId: 'branch' })]);
  const splitId = (await c.split('branch'))!;
  await c.rename(splitId, SECRET);
  await c.forgetSite('secret.example');
  expect((await db.corrections.toArray()).map(({ kind }) => kind)).not.toContain('split');
  await c.forgetPage('https://learn.example/branch');
  expect(await db.expeditions.get(splitId)).toBeUndefined();
  expect(await everything()).not.toContain(SECRET);
});

test('a surviving independent capture can still be queued for enrichment', async () => {
  await seed();
  await db.pages.update('https://secret.example/s', { enrichedAt: null, sourceUrl: 'https://secret.example/s', sourceVisitId: 's2' });
  await corrections().forgetExpedition('e1');
  const jobs = await db.jobs.toArray();
  expect(jobs.flatMap(({ payload }) => 'canonicalUrl' in payload && payload.canonicalUrl === 'https://secret.example/s' ? [payload.visitId] : [])).toEqual(['s2']);
});

test('Forget Site also removes imported history Visits and stored URLs never keep session tokens', async () => {
  await db.visits.bulkPut([
    visit('history:1', 'secret.example', { imported: true, tabId: -1, engagement: 'bounced', expeditionId: null, url: 'https://secret.example/p?sid=abc#x' }),
    visit('history:2', 'keep.example', { imported: true, tabId: -1, engagement: 'bounced', expeditionId: null, url: 'https://keep.example/p?utm_source=x&topic=1' }),
  ]);
  expect((await db.visits.get('history:2'))?.url).toBe('https://keep.example/p?topic=1');
  expect((await db.visits.get('history:1'))?.url).toBe('https://secret.example/p');
  await corrections().forgetSite('secret.example');
  expect((await db.visits.toArray()).map(({ id }) => id)).toEqual(['history:2']);
});

test('forgetting an Expedition removes the thread-match runs about it or that considered it', async () => {
  await seed();
  const run = (expeditionId: string, candidateIds: string[]) => ({ expeditionId, at: 1, outcome: 'none' as const, reason: 'below-suggestion-band' as const,
    dismissed: 0, candidates: candidateIds.map((id) => ({ kind: 'expedition' as const, id, similarity: 0.1, shared: 0, band: 0 as const })) });
  await db.threadMatchRuns.bulkPut([run('e1', []), run('e2', ['e1']), run('e3', ['e2']), run('e2b', [])]);
  await corrections().forgetExpedition('e1');
  expect((await db.threadMatchRuns.toArray()).map((row) => row.expeditionId).sort()).toEqual(['e2b', 'e3']);
});
