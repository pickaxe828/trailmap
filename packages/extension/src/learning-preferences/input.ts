import { LlmCompletion, type Expedition } from '@trailmap/shared';
import type { TrailmapDb } from '../db/db';
import { combineLearningSources, learnedPreferenceSourceTables, learningFactsTables, readLearnedPreferences, readLearningFacts } from '../privacy/learning-source';
import { mergingFactsReader, mergingFactsTables } from '../privacy/merging-source';
import type { RecordingSettings } from '../privacy/policy';
import { mergeSignalKey, readMergeFeedback } from './merge-feedback';
import { FOLLOW_UP_MS, learningState, preferenceTables, preferenceValues, recentForRelabel, relabelDismissed, RELABEL_WINDOW_MS } from './state';
import type { LearningPreferenceState, OrganisingPreference, ReclassificationRef } from './types';

const START_AT = 3;
const MAX_EXAMPLES = 100;
export const wrapUpPreferenceTables = (db: TrailmapDb) => [...new Set([
  ...preferenceTables(db), ...learningFactsTables(db), ...learnedPreferenceSourceTables(db),
])];
export const learningInputTables = (db: TrailmapDb) => [...new Set([...wrapUpPreferenceTables(db), ...mergingFactsTables(db), db.relabelSuggestions])];
export const signalKey = ({ correctionId, expeditionId }: ReclassificationRef) => JSON.stringify([correctionId, expeditionId]);

/** Keep one call within the Native Messaging input limit, retaining the newest cases first. */
function fitExamples<T extends { input: object }>(examples: T[], field: string, context: Record<string, unknown>, limit = LlmCompletion.shape.input.maxLength!) {
  let remaining = limit - JSON.stringify({ ...context, [field]: [] }).length;
  const fitting: T[] = [];
  for (const example of examples) {
    remaining -= JSON.stringify(example.input).length + (fitting.length ? 1 : 0);
    if (remaining < 0) break;
    fitting.push(example);
  }
  return fitting;
}

type Classification = {
  selected: string[];
  snapshot: { expeditions: Expedition[] };
};

/** The log already clears an undone row's before/after. A toggle back to Trailmap's label is not a signal. */
async function readClassifications(db: TrailmapDb) {
  const log = await db.corrections.where('kind').equals('expeditions-classify').filter(({ before }) => !!before).sortBy('at');
  const result = new Map<string, { previous: Expedition; signal: ReclassificationRef; at: number }>();
  for (const row of log) {
    const { selected, snapshot } = row.before as Classification;
    for (const previous of snapshot?.expeditions ?? []) {
      if (!selected?.includes(previous.id)) continue;
      const older = result.get(previous.id);
      result.set(previous.id, { previous: !previous.kindOverride ? previous : older?.previous ?? previous,
        signal: { correctionId: row.id, expeditionId: previous.id }, at: row.at });
    }
  }
  return result;
}

const followUp = (expedition: Expedition, at: number) => Math.min(at, expedition.endedAt! + FOLLOW_UP_MS);

async function preferenceRows<K extends OrganisingPreference['kind']>(db: TrailmapDb, settings: RecordingSettings, kind: K) {
  const rows = await db.organisingPreferences.where('kind').equals(kind).toArray();
  return readLearnedPreferences(db, rows.filter((row): row is Extract<OrganisingPreference, { kind: K }> => row.kind === kind), settings);
}

export async function readWrapUpPreferences(db: TrailmapDb, expedition: Expedition, settings: RecordingSettings, hasSameDay: boolean) {
  if (!(await learningState(db)).enabled || expedition.endedAt === null) return;
  const rows = await readLearnedPreferences(db, await db.organisingPreferences.filter(({ kind, removed }) =>
    !removed && (kind === 'learning' || hasSameDay)).toArray(), settings);
  const learning = rows.filter((row) => row.kind === 'learning');
  const merging = rows.filter((row) => row.kind === 'merging');
  const context = learning.length ? await readLearningFacts(db, expedition, settings, { at: expedition.endedAt }) : undefined;
  if (!context && !merging.length) return;
  const { title: _title, drivingQuestion: _question, sites: _sites, ...atClose } = context?.facts ?? {};
  const learningAdvice = context ? { learningPreferences: preferenceValues(learning), atClose } : undefined;
  return {
    learning: learningAdvice,
    merging: merging.length ? merging.map(({ statement }) => statement) : undefined,
    sources: combineLearningSources([...(context ? [context.sources, ...learning.map(({ sources }) => sources)] : []), ...merging.map(({ sources }) => sources)]),
  };
}

async function readReclassificationExamples(db: TrailmapDb, settings: RecordingSettings, state: LearningPreferenceState, at: number) {
  const classified = await readClassifications(db);
  const minimum = state.rebuild || state.processed.length ? 1 : START_AT;
  if (classified.size < minimum) return;
  const recorded = new Set(state.processed.map(signalKey));
  if (!state.rebuild && [...classified.values()].every(({ signal }) => recorded.has(signalKey(signal)))) return;
  const ids = [...classified.keys()].sort((a, b) => classified.get(b)!.at - classified.get(a)!.at || a.localeCompare(b));
  const rows = await db.expeditions.bulkGet(ids);
  const eligible = [];
  for (const expedition of rows) {
    if (!expedition?.kindOverride || expedition.endedAt === null || expedition.endedAt > at || expedition.kind === 'unclassified') continue;
    const { previous, signal } = classified.get(expedition.id)!;
    if (previous.kind === expedition.kind) continue;
    const data = await readLearningFacts(db, expedition, settings, { at, previous, followUpThrough: followUp(expedition, at) });
    if (!data) continue;
    eligible.push({ id: expedition.id, signal, sources: data.sources,
      input: { ref: `r${eligible.length + 1}`, ...data.facts, followUpWindowComplete: expedition.endedAt + FOLLOW_UP_MS <= at,
        trailmap: previous.kind, user: expedition.kind } });
    if (eligible.length === MAX_EXAMPLES) break;
  }
  if (eligible.length < minimum || (!state.rebuild && eligible.every(({ signal }) => recorded.has(signalKey(signal))))) return;
  return { eligible, minimum, isNew: (signal: ReclassificationRef) => state.rebuild || !recorded.has(signalKey(signal)) };
}

async function readMergeExamples(db: TrailmapDb, settings: RecordingSettings, state: LearningPreferenceState, at: number) {
  const recorded = new Set(state.processedMerges?.map(mergeSignalKey));
  const minimum = state.rebuildMerging || recorded.size ? 1 : START_AT;
  const feedback = await readMergeFeedback(db, at);
  const isNew = (signal: (typeof feedback)[number]['signal']) => state.rebuildMerging || !recorded.has(mergeSignalKey(signal));
  if (feedback.length < minimum || !feedback.some(({ signal }) => isNew(signal))) return;
  const readFacts = mergingFactsReader(db, settings);
  const eligible = [];
  for (const row of feedback) {
    const data = await readFacts(row);
    if (!data) continue;
    eligible.push({ signal: data.signal, sources: data.sources, input: { ref: `m${eligible.length + 1}`, ...data.facts } });
    if (eligible.length === MAX_EXAMPLES) break;
  }
  if (eligible.length >= minimum && eligible.some(({ signal }) => isNew(signal))) return { eligible, minimum, isNew };
}

export async function readSummaryInput(db: TrailmapDb, settings: RecordingSettings, state: LearningPreferenceState, at: number) {
  if (settings.paused || !state.enabled) return;
  const labels = await readReclassificationExamples(db, settings, state, at);
  const merges = await readMergeExamples(db, settings, state, at);
  if (!labels && !merges) return;
  const learningRows = labels ? await preferenceRows(db, settings, 'learning') : [];
  const mergingRows = merges ? await preferenceRows(db, settings, 'merging') : [];
  const prepare = <S, E extends { signal: S; input: object; sources: OrganisingPreference['sources'] }, P extends OrganisingPreference>(
    batch: { eligible: E[]; minimum: number; isNew: (signal: S) => boolean }, rows: P[], field: string, values: (rows: P[]) => object[],
  ) => {
    const current = rows.filter(({ removed }) => !removed);
    const removed = rows.filter(({ removed }) => removed);
    const context = { current: values(current), removed: values(removed) };
    // Reserve room for each kind independently so a long history of one can't starve the other.
    const limit = Math.floor((LlmCompletion.shape.input.maxLength! - 256) / (labels && merges ? 2 : 1));
    const examples = fitExamples(batch.eligible, field, context, limit);
    if (examples.length < batch.minimum || !examples.some(({ signal }) => batch.isNew(signal))) return;
    return { examples, current, removed, context };
  };
  const learning = labels && prepare(labels, learningRows, 'reclassifications', preferenceValues);
  const merging = merges && prepare(merges, mergingRows, 'mergeFeedback', (rows) => rows.map(({ statement }) => ({ statement })));
  if (!learning && !merging) return;
  const sources = [learning, merging].flatMap((batch) => batch ? [...batch.examples, ...batch.current, ...batch.removed].map(({ sources }) => sources) : []);
  return {
    input: JSON.stringify({ reclassifications: learning?.examples.map(({ input }) => input) ?? [], ...learning?.context,
      mergeFeedback: merging?.examples.map(({ input }) => input) ?? [], mergingContext: merging?.context }),
    audit: combineLearningSources(sources), learning, merging, revision: state.revision,
    identity: [...learning?.examples.map(({ signal }) => signalKey(signal)) ?? [], ...merging?.examples.map(({ signal }) => mergeSignalKey(signal)) ?? []],
  };
}

export async function readRelabelInput(db: TrailmapDb, settings: RecordingSettings, state: LearningPreferenceState, at: number) {
  if (settings.paused || !state.enabled) return;
  if (!state.preferenceVersion) return;
  const check = await db.expeditions.where('endedAt').between(at - RELABEL_WINDOW_MS, at, true, true)
    .filter((row) => recentForRelabel(row, at)).reverse().toArray();
  const classified = await readClassifications(db);
  const candidates = check.filter((row) => !classified.has(row.id) &&
    !relabelDismissed(row, row.kind === 'learning' ? 'non_learning' : 'learning'));
  if (state.checkedVersion === state.preferenceVersion && !candidates.some(({ endedAt }) =>
    endedAt! + FOLLOW_UP_MS <= at && endedAt! + FOLLOW_UP_MS > (state.checkedAt ?? -Infinity))) return;

  const eligible = [];
  for (const expedition of candidates) {
    const data = await readLearningFacts(db, expedition, settings, { at, followUpThrough: followUp(expedition, at) });
    if (!data) continue;
    eligible.push({ expedition, sources: data.sources, input: { ref: `e${eligible.length + 1}`, ...data.facts,
      followUpWindowComplete: expedition.endedAt! + FOLLOW_UP_MS <= at, trailmap: expedition.kind } });
  }
  if (!eligible.length) return;
  const active = (await preferenceRows(db, settings, 'learning')).filter(({ removed }) => !removed);
  if (!active.length) return;
  const context = { preferences: preferenceValues(active) };
  const examples = fitExamples(eligible, 'expeditions', context);
  if (!examples.length) return;
  return {
    input: JSON.stringify({ ...context, expeditions: examples.map(({ input }) => input) }),
    audit: combineLearningSources([...active, ...examples].map(({ sources }) => sources)), examples, revision: state.revision,
    preferenceIds: active.map(({ id }) => id),
  };
}