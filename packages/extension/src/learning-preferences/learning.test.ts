import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { Expedition, Visit } from '@trailmap/shared';
import { createExpeditionsCorrections } from '../expeditions/corrections';
import { forgetCascade } from '../corrections/forget';
import { openTrailmapDb, type TrailmapDb } from '../db/db';
import { JobQueue } from '../jobs/queue';
import { discardJobs } from '../jobs/testing';
import type { ModelRequester } from '../llm/guarded-model-call';
import type { RecordingSettings } from '../privacy/policy';
import { DAY_MS, changeLearningPreferences, readLearningPreferences, readRelabelSuggestions } from './state';
import { learningPreferenceHandlers } from './handlers';
import { scheduleLearningPreferences } from './schedule';

let db: TrailmapDb;
let at: number;
let settings: RecordingSettings;
let calls: Parameters<ModelRequester>[1][];
let queue: JobQueue;
let correct: ReturnType<typeof createExpeditionsCorrections>;
const statement = 'Short comparisons without notes are Non-learning.';
const mergeStatement = 'Merge follow-up reading on the same question.';
const secret = 'never send Page text or the words in My notes';
const url = (id: string) => `https://learning.test/${id}`;

beforeEach(() => {
  db = openTrailmapDb(crypto.randomUUID());
  at = new Date(2024, 0, 15, 12).getTime();
  settings = { paused: false, skippedHosts: [] };
  calls = [];
  correct = createExpeditionsCorrections({ db, now: () => at, newId: () => crypto.randomUUID() });
  const handlers = learningPreferenceHandlers(db, () => settings, {
    now: () => at, request: async (_db, payload, guard) => {
      expect(await guard.allow()).toBe(true);
      calls.push(payload);
      const input = JSON.parse(payload.input);
      return { output: payload.task === 'learning_preferences' ? { preferences: [
        { statement, side: 'non_learning', refs: [input.reclassifications[0]?.ref ?? 'unknown-ref', 'unknown-ref'] },
        { statement: 'unsupported', side: 'learning', refs: ['unknown-ref'] },
      ], mergingPreferences: [
        { statement: mergeStatement, refs: [input.mergeFeedback?.[0]?.ref ?? 'unknown-ref', 'r1'] },
        { statement: 'Unsupported merge advice', refs: ['missing'] },
      ] } : { suggestions: input.expeditions.map(({ ref }: { ref: string }) => ({ ref, side: 'non_learning' })) } };
    },
  });
  queue = new JobQueue(db, () => at, { ...discardJobs, ...handlers });
});
afterEach(async () => { await db.delete(); });

async function expedition(id: string, closedDaysAgo = 1, patch: Partial<Expedition> = {}) {
  const endedAt = at - closedDaysAgo * DAY_MS;
  const startedAt = endedAt - 300_000;
  await db.expeditions.add({ id, title: `Expedition ${id}`, drivingQuestion: `What about ${id}?`, startedAt, endedAt,
    kind: 'learning', rootVisitId: `v-${id}`, wrapUpSource: { visitIds: [`v-${id}`], canonicalUrls: [url(id)] },
    userEdited: false, fieldNotes: null, threadId: null, wrappedUpAt: endedAt, ...patch });
  const visit: Visit = { id: `v-${id}`, expeditionId: id, url: url(id), canonicalUrl: url(id), title: id,
    tabId: 1, activeMs: 180_000, engagement: 'read', scrollDepth: 1, startedAt, transition: 'typed', parentVisitId: null };
  await db.visits.add(visit);
  await db.pages.add({ canonicalUrl: url(id), sourceUrl: url(id), sourceVisitId: visit.id, text: secret, textHash: id,
    summary: null, takeaways: [], embedding: null, pageKind: null, enrichedAt: null });
  return visit;
}
const classify = (id: string, kind: 'learning' | 'non_learning' = 'non_learning') => correct({ action: 'classify', expeditionIds: [id], kind });
async function teach(...ids: string[]) {
  for (const id of ids) { await expedition(id); await classify(id); }
}
async function mergePair(id: string, action: 'accepted' | 'dismissed' | 'missed') {
  const earlier = `${id}-early`, later = `${id}-late`;
  await expedition(earlier);
  await expedition(later, 1 - 600_000 / DAY_MS, action === 'missed' ? {} : {
    mergeSuggestions: [{ expeditionId: earlier, reason: 'Similar topic' }],
  });
  const correctionId = action === 'dismissed'
    ? await correct({ action: 'dismiss', expeditionId: later, target: { kind: 'expedition', id: earlier } })
    : await correct({ action: 'merge', intoId: earlier, fromIds: [later] });
  expect(correctionId).toBeTruthy();
  at++;
  return { earlier, later, correctionId: correctionId! };
}

async function tick() {
  await scheduleLearningPreferences(db, settings, at);
  while (await queue.runNext()) { /* drain */ }
}

test('only current Reclassifications count; three are needed and evidence refs are checked', async () => {
  await teach('a', 'b');
  await expedition('undone');
  const undone = (await classify('undone'))!;
  expect(await correct({ action: 'undo', correctionId: undone })).toBeTruthy();
  await teach('forgotten');
  await forgetCascade(db, { kind: 'forget-expedition', expeditionId: 'forgotten' }, { now: () => at, newId: () => 'forget' });
  await teach('back-to-original');
  await classify('back-to-original', 'learning');
  await tick();
  expect(calls).toHaveLength(0);

  await expedition('c', 1, { kind: 'unclassified', myNotes: secret });
  await classify('c', 'learning');
  await tick();
  expect(calls.map(({ task }) => task)).toEqual(['learning_preferences', 'learning_relabels']);
  const { reclassifications } = JSON.parse(calls[0]!.input);
  expect(reclassifications.map(({ title }: { title: string }) => title).sort()).toEqual(['Expedition a', 'Expedition b', 'Expedition c']);
  expect(reclassifications.find(({ title }: { title: string }) => title === 'Expedition c')).toMatchObject({
    trailmap: 'unclassified', user: 'learning', wroteNotesOrHighlight: true, pageCount: 1, searchCount: 0,
    activeMs: 180_000, engagement: { read: 1, skimmed: 0, bounced: 0 }, sites: ['learning.test'],
  });
  expect(calls[0]!.input).not.toContain(secret);
  const { active } = await readLearningPreferences(db);
  expect(active).toHaveLength(1);
  expect(active[0]).toMatchObject({ statement, side: 'non_learning', kind: 'learning', basedOn: [expect.anything()] });
  await teach('new');
  await tick();
  expect(calls).toHaveLength(2);
  at += DAY_MS;
  await tick();
  expect(calls.filter(({ task }) => task === 'learning_preferences')).toHaveLength(2);
  at += DAY_MS;
  await tick();
  expect(calls.filter(({ task }) => task === 'learning_preferences')).toHaveLength(2);
});

test('only effective same-day merge feedback counts, independently of Reclassifications', async () => {
  await mergePair('accepted', 'accepted');
  const dismissed = await mergePair('dismissed', 'dismissed');
  const undone = await mergePair('undone', 'missed');
  expect(await correct({ action: 'undo', correctionId: undone.correctionId })).toBeTruthy();
  const forgotten = await mergePair('forgotten', 'dismissed');
  await forgetCascade(db, { kind: 'forget-expedition', expeditionId: forgotten.earlier }, { now: () => at, newId: () => 'forget' });
  await expedition('thread-origin', 1, { threadSuggestion: { kind: 'expedition', id: 'thread-target' } });
  await expedition('thread-target');
  expect(await correct({ action: 'dismiss', expeditionId: 'thread-origin', target: { kind: 'expedition', id: 'thread-target' } })).toBeTruthy();
  await expedition('day-one', 2);
  await expedition('day-two');
  expect(await correct({ action: 'merge', intoId: 'day-one', fromIds: ['day-two'] })).toBeTruthy();
  await db.corrections.add({ id: 'split', at, kind: 'split', targetIds: [undone.earlier, undone.later], before: {}, after: {} });
  await teach('one-label', 'two-label');
  await tick();
  expect(calls).toHaveLength(0);

  const missed = await mergePair('missed', 'missed');
  await changeLearningPreferences(db, { action: 'set-enabled', enabled: false });
  await tick();
  expect(calls).toHaveLength(0);
  await changeLearningPreferences(db, { action: 'set-enabled', enabled: true });
  await tick();
  expect(calls.map(({ task }) => task)).toEqual(['learning_preferences']);
  const { mergeFeedback, reclassifications } = JSON.parse(calls[0]!.input);
  expect(reclassifications).toEqual([]);
  expect(mergeFeedback.map(({ action, suggested }: { action: string; suggested: boolean }) => [action, suggested]))
    .toEqual([['missed', false], ['dismissed', true], ['accepted', true]]);
  expect(mergeFeedback[0]).toMatchObject({ earlier: { title: 'Expedition missed-early', drivingQuestion: 'What about missed-early?', sites: ['learning.test'] },
    later: { title: 'Expedition missed-late' }, gapMs: 300_000, sharedConceptCount: 0 });
  expect(calls[0]!.input).not.toContain(secret);
  const { active } = await readLearningPreferences(db);
  expect(active).toHaveLength(1);
  expect(active[0]).toMatchObject({ kind: 'merging', statement: mergeStatement, basedOn: [missed.earlier, missed.later],
    expeditions: [{ id: missed.earlier, title: 'Expedition missed-early' }, { id: missed.earlier, title: 'Expedition missed-late' }] });

  // Undoing a contributing merge invalidates advice, including rows supported by the rest of the batch.
  expect(await correct({ action: 'undo', correctionId: missed.correctionId })).toBeTruthy();
  expect((await readLearningPreferences(db)).active).toHaveLength(0);
  at += DAY_MS;
  await tick();
  expect(JSON.parse(calls[1]!.input).mergeFeedback).toHaveLength(2);
  const { id } = (await readLearningPreferences(db)).active[0]!;
  await changeLearningPreferences(db, { action: 'remove', id });
  await forgetCascade(db, { kind: 'forget-expedition', expeditionId: dismissed.later }, { now: () => at, newId: () => 'forget-other' });
  expect((await readLearningPreferences(db)).removed).toHaveLength(0);
  at += DAY_MS;
  await tick();
  expect(JSON.parse(calls[2]!.input).mergeFeedback.map(({ action }: { action: string }) => action)).toEqual(['accepted']);
});

test('a merge replaces an earlier dismissal for the same pair; both kinds share a daily summary', async () => {
  const pair = await mergePair('superseded', 'dismissed');
  await correct({ action: 'merge', intoId: pair.earlier, fromIds: [pair.later] });
  at++;
  await mergePair('other', 'missed');
  await tick();
  expect(calls).toHaveLength(0);
  await mergePair('third', 'dismissed');
  await teach('label-a', 'label-b', 'label-c');
  await tick();
  const summaries = calls.filter(({ task }) => task === 'learning_preferences');
  expect(summaries).toHaveLength(1);
  const { reclassifications, mergeFeedback } = JSON.parse(summaries[0]!.input);
  expect(reclassifications).toHaveLength(3);
  expect(mergeFeedback.map(({ action }: { action: string }) => action)).toEqual(['dismissed', 'missed', 'accepted']);
  expect((await readLearningPreferences(db)).active.map(({ kind }) => kind).sort()).toEqual(['learning', 'merging']);
  await mergePair('next-day', 'dismissed');
  await tick();
  expect(calls.filter(({ task }) => task === 'learning_preferences')).toHaveLength(1);
  at += DAY_MS;
  await tick();
  expect(calls.filter(({ task }) => task === 'learning_preferences')).toHaveLength(2);
  expect((await readLearningPreferences(db)).active.map(({ kind }) => kind).sort()).toEqual(['learning', 'merging']);
});

test('merge feedback counts shared visible and sendable Concepts without sending their names', async () => {
  const { earlier, later } = await mergePair('shared', 'missed');
  await mergePair('other-a', 'dismissed');
  await mergePair('other-b', 'missed');
  const protectedVisit = await expedition('protected-concept');
  await db.visits.update(protectedVisit.id, { privacyBlocked: true });
  for (const [id, salience, members] of [
    ['visible', 'central', [earlier, later]], ['seen', 'passing', [earlier, later]],
    ['protected', 'central', [earlier, later, 'protected-concept']],
  ] as const) {
    const name = `Private specimen name ${id}`;
    await db.concepts.add({ id, name, gloss: '', aliases: [], kind: 'concept', embedding: null, exposure: 1, firstSeen: at });
    await db.conceptEvidence.bulkAdd(members.map((member) => ({ id: `${id}-${member}`, conceptId: id,
      visitId: `v-${member}`, role: 'explains', canonicalUrl: url(member), name, kind: 'concept', gloss: '', salience, startedAt: at, embedding: null })));
  }
  await tick();
  const { mergeFeedback } = JSON.parse(calls[0]!.input);
  expect(mergeFeedback[2]).toMatchObject({ earlier: { title: 'Expedition shared-early' }, sharedConceptCount: 1 });
  expect(calls[0]!.input).not.toContain('Private specimen name');
});

test('suggestions check only the last 14 days and send follow-up facts through day seven', async () => {
  await teach('a', 'b', 'c');
  const revisit = await expedition('revisit', 6);
  await db.visits.add({ ...revisit, id: 'repeat', startedAt: at - DAY_MS, expeditionId: null });
  await expedition('notes', 8, { myNotes: secret, myNotesAt: at - 7 * DAY_MS });
  await expedition('late', 9, { myNotes: secret, myNotesAt: at - DAY_MS });
  await expedition('thread', 13, { threadId: 't' });
  await expedition('thread-follow-up', 7, { threadId: 't' });
  await expedition('late-thread', 12, { threadId: 'late-thread' });
  await expedition('joined-too-late', 10, { threadId: 'late-thread', threadJoinedAt: at - 3 * DAY_MS });
  await expedition('old', 15);
  await expedition('open', 1, { endedAt: null });
  await tick();
  const batch = JSON.parse(calls[1]!.input).expeditions;
  expect(Object.fromEntries(batch.map(({ title, followUp }: { title: string; followUp: boolean }) => [title, followUp]))).toEqual({
    'Expedition revisit': true, 'Expedition notes': true, 'Expedition late': false,
    'Expedition thread': true, 'Expedition thread-follow-up': false,
    'Expedition late-thread': false, 'Expedition joined-too-late': false,
  });
  expect((await db.expeditions.get('revisit'))?.kind).toBe('learning');
  const target = { kind: 'relabel', id: 'non_learning' } as const;
  expect(await correct({ action: 'dismiss', target, expeditionId: 'revisit' })).toBeTruthy();
  expect(await correct({ action: 'accept', target, expeditionId: 'notes' })).toBeTruthy();
  expect((await db.expeditions.get('notes'))?.kind).toBe('non_learning');
  at += DAY_MS;
  await tick();
  expect(calls).toHaveLength(3); // The only new seven-day milestone belongs to a dismissed card.
  expect(calls[2]!.input).toContain('Expedition notes');
  expect(calls[2]!.input).not.toContain('Expedition revisit');
  expect((await readRelabelSuggestions(db, at)).has('revisit')).toBe(false);
});

test('a seven-day milestone triggers a batch without a new Reclassification', async () => {
  await teach('a', 'b', 'c');
  await expedition('recent', 5);
  await tick();
  at += DAY_MS;
  await tick();
  expect(calls).toHaveLength(2);
  at += DAY_MS;
  await tick();
  expect(calls.map(({ task }) => task)).toEqual(['learning_preferences', 'learning_relabels', 'learning_relabels']);
});

test('paused and switched off stop both calls; remove and restore control which preferences are used', async () => {
  await teach('a', 'b', 'c');
  await expedition('recent');
  settings.paused = true;
  await tick();
  settings.paused = false;
  await changeLearningPreferences(db, { action: 'set-enabled', enabled: false });
  await tick();
  expect(calls).toHaveLength(0);
  await changeLearningPreferences(db, { action: 'set-enabled', enabled: true });
  await tick();
  const { id } = (await readLearningPreferences(db)).active[0]!;
  await changeLearningPreferences(db, { action: 'set-enabled', enabled: false });
  expect((await readLearningPreferences(db)).active).toHaveLength(1);
  expect((await readRelabelSuggestions(db, at)).size).toBe(0);
  at += 7 * DAY_MS;
  await teach('d');
  await tick();
  expect(calls).toHaveLength(2);
  await changeLearningPreferences(db, { action: 'set-enabled', enabled: true });
  await changeLearningPreferences(db, { action: 'remove', id });
  expect((await readLearningPreferences(db)).removed.map(({ statement }) => statement)).toEqual([statement]);
  await tick();
  expect(calls[2]!.input).toContain(statement);
  expect((await readLearningPreferences(db)).active).toHaveLength(0); // Mock tried to resurrect it.
  await changeLearningPreferences(db, { action: 'restore', id });
  expect((await readLearningPreferences(db)).active).toHaveLength(1);
  await changeLearningPreferences(db, { action: 'reset' });
  await tick();
  expect((await readLearningPreferences(db)).active).toHaveLength(0);
  expect((await readLearningPreferences(db)).removed).toHaveLength(0);
});

test('the metadata projection omits protected sources and sends counts instead of Query or Highlight text', async () => {
  await teach('a', 'b');
  await expedition('protected', 1, { title: secret });
  await db.visits.update('v-protected', { privacyBlocked: true });
  await classify('protected');
  await tick();
  expect(calls).toHaveLength(0);

  const visit = await expedition('c');
  await classify('c');
  await db.queries.add({ id: 'search', expeditionId: 'c', visitId: 'v-search', q: secret, at: visit.startedAt, engine: 'google' });
  await db.visits.add({ ...visit, id: 'v-search', url: 'https://www.google.com/search?q=hidden', canonicalUrl: 'https://www.google.com/search?q=hidden' });
  await db.highlights.add({ id: 'highlight', visitId: visit.id, canonicalUrl: visit.canonicalUrl, text: secret, at, source: 'selection' });
  await tick();
  const { reclassifications } = JSON.parse(calls[0]!.input);
  expect(reclassifications).toHaveLength(3);
  expect(reclassifications.find(({ title }: { title: string }) => title === 'Expedition c')).toMatchObject({
    pageCount: 1, searchCount: 1, wroteNotesOrHighlight: true, activeMs: 360_000,
  });
  expect(calls[0]!.input).not.toContain(secret);
});

test('undo removes its derived preferences and suggestions; rebuild uses the remaining Reclassifications', async () => {
  await teach('a', 'b');
  await expedition('c');
  const changed = (await classify('c'))!;
  await expedition('recent');
  await tick();
  expect((await readLearningPreferences(db)).active).toHaveLength(1);
  expect((await readRelabelSuggestions(db, at)).size).toBe(1);

  expect(await correct({ action: 'undo', correctionId: changed })).toBeTruthy();
  expect((await readLearningPreferences(db)).active).toHaveLength(0);
  expect((await readRelabelSuggestions(db, at)).size).toBe(0);
  at += DAY_MS;
  await tick();
  expect(JSON.parse(calls[2]!.input).reclassifications.map(({ title }: { title: string }) => title)).toEqual(['Expedition a', 'Expedition b']);
});

test('a result cannot commit after recording pauses in flight', async () => {
  await teach('a', 'b', 'c');
  await scheduleLearningPreferences(db, settings, at);
  const interrupted = new JobQueue(db, () => at, { ...discardJobs, ...learningPreferenceHandlers(db, () => settings, {
    now: () => at,
    request: async (_db, _input, guard) => {
      expect(await guard.allow()).toBe(true);
      settings.paused = true;
      return { output: { preferences: [{ statement, side: 'non_learning', refs: ['r1'] }], mergingPreferences: [] } };
    },
  }) });
  expect(await interrupted.runNext()).toBe(true);
  expect((await readLearningPreferences(db)).active).toHaveLength(0);
  settings.paused = false;
  await tick();
  expect(calls).toHaveLength(0);
  at += DAY_MS;
  await tick();
  expect(calls.map(({ task }) => task)).toEqual(['learning_preferences']);
});

test('Forget drops active advice, removed advice, and pending suggestions derived from the forgotten source', async () => {
  await teach('a', 'b', 'c');
  await expedition('recent');
  await tick();
  const { id } = (await readLearningPreferences(db)).active[0]!;
  await changeLearningPreferences(db, { action: 'remove', id });
  await forgetCascade(db, { kind: 'forget-expedition', expeditionId: 'b' }, { now: () => at, newId: () => 'forget' });
  expect((await readLearningPreferences(db)).removed).toHaveLength(0);
  expect((await readRelabelSuggestions(db, at)).size).toBe(0);
  at += DAY_MS;
  await tick();
  expect(calls[2]!.task).toBe('learning_preferences');
  expect(calls[2]!.input).not.toContain('Expedition b');
  expect((await readRelabelSuggestions(db, at)).get('recent')).toBe('non_learning');
  await forgetCascade(db, { kind: 'forget-expedition', expeditionId: 'a' }, { now: () => at, newId: () => 'forget-2' });
  expect((await readLearningPreferences(db)).active).toHaveLength(0);
  expect((await readRelabelSuggestions(db, at)).size).toBe(0);
});
