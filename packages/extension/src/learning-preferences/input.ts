import { LlmCompletion, type Expedition } from '@trailmap/shared';
import type { TrailmapDb } from '../db/db';
import { combineLearningSources, learnedPreferenceSourceTables, learningFactsTables, readLearnedPreferences, readLearningFacts } from '../privacy/learning-source';
import type { RecordingSettings } from '../privacy/policy';
import { FOLLOW_UP_MS, learningState, preferenceTables, preferenceValues, recentForRelabel, relabelDismissed, RELABEL_WINDOW_MS } from './state';
import type { LearningPreferenceState, ReclassificationRef } from './types';

const START_AT = 3;
const MAX_EXAMPLES = 100;
export const wrapUpPreferenceTables = (db: TrailmapDb) => [...new Set([
  ...preferenceTables(db), ...learningFactsTables(db), ...learnedPreferenceSourceTables(db),
])];
export const learningInputTables = (db: TrailmapDb) => [...wrapUpPreferenceTables(db), db.relabelSuggestions];
export const signalKey = ({ correctionId, expeditionId }: ReclassificationRef) => JSON.stringify([correctionId, expeditionId]);

/** Keep one call within the Native Messaging input limit, retaining the newest cases first. */
function fitExamples<T extends { input: object }>(examples: T[], field: string, context: Record<string, unknown>) {
  const limit = LlmCompletion.shape.input.maxLength!;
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

async function preferenceRows(db: TrailmapDb, settings: RecordingSettings) {
  const rows = await db.organisingPreferences.where('kind').equals('learning').toArray();
  return readLearnedPreferences(db, rows, settings);
}

export async function readWrapUpPreferences(db: TrailmapDb, expedition: Expedition, settings: RecordingSettings) {
  if (!(await learningState(db)).enabled) return;
  const stored = await db.organisingPreferences.where('kind').equals('learning').filter(({ removed }) => !removed).toArray();
  if (!stored.length || expedition.endedAt === null) return;
  const context = await readLearningFacts(db, expedition, settings, { at: expedition.endedAt });
  if (!context) return;
  const rows = await readLearnedPreferences(db, stored, settings);
  if (!rows.length) return;
  const { title: _title, drivingQuestion: _question, sites: _sites, ...atClose } = context.facts;
  return { values: preferenceValues(rows), atClose, sources: combineLearningSources([context.sources, ...rows.map(({ sources }) => sources)]) };
}

export async function readSummaryInput(db: TrailmapDb, settings: RecordingSettings, state: LearningPreferenceState, at: number) {
  if (settings.paused || !state.enabled) return;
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
  const rowsSent = await preferenceRows(db, settings);
  const current = rowsSent.filter(({ removed }) => !removed);
  const removed = rowsSent.filter(({ removed }) => removed);
  const context = { current: preferenceValues(current), removed: preferenceValues(removed) };
  const examples = fitExamples(eligible, 'reclassifications', context);
  if (examples.length < minimum || (!state.rebuild && examples.every(({ signal }) => recorded.has(signalKey(signal))))) return;
  return {
    input: JSON.stringify({ reclassifications: examples.map(({ input }) => input), ...context }),
    audit: combineLearningSources([...examples, ...rowsSent].map(({ sources }) => sources)),
    examples, current, removed, revision: state.revision,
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
  const active = (await preferenceRows(db, settings)).filter(({ removed }) => !removed);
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