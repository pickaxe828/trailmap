import type { Expedition, ExpeditionKind } from '@trailmap/shared';
import type { TrailmapDb } from '../db/db';
import type { LearningPreferenceChange } from './messages';
import type { LearningPreference, LearningPreferenceState, RelabelSuggestion } from './types';

export const DAY_MS = 24 * 60 * 60_000;
export const FOLLOW_UP_MS = 7 * DAY_MS;
export const RELABEL_WINDOW_MS = 14 * DAY_MS;
export const preferenceTables = (db: TrailmapDb) => [db.organisingPreferences, db.learningPreferenceState];

export async function learningState(db: TrailmapDb): Promise<LearningPreferenceState> {
  return await db.learningPreferenceState.get('learning') ?? { id: 'learning', enabled: true, revision: 0, preferenceVersion: 0, processed: [] };
}

export function readLearningPreferences(db: TrailmapDb) {
  return db.transaction('r', [...preferenceTables(db), db.expeditions], async () => {
    const [state, preferences] = await Promise.all([learningState(db), db.organisingPreferences.where('kind').equals('learning').toArray()]);
    const byId = new Map((await db.expeditions.bulkGet([...new Set(preferences.flatMap(({ basedOn }) => basedOn))]))
      .flatMap((row) => row ? [[row.id, row.title] as const] : []));
    const rows = preferences.map((row) => ({ ...row, expeditions: row.basedOn.flatMap((id) => {
      const title = byId.get(id);
      return title === undefined ? [] : [{ id, title }];
    }) }));
    return { enabled: state.enabled, active: rows.filter(({ removed }) => !removed), removed: rows.filter(({ removed }) => removed) };
  });
}

export async function preferencesChanged(db: TrailmapDb, state: LearningPreferenceState) {
  await db.learningPreferenceState.put({ ...state, revision: state.revision + 1, preferenceVersion: state.preferenceVersion + 1 });
}

export function changeLearningPreferences(db: TrailmapDb, change: LearningPreferenceChange) {
  return db.transaction('rw', [...preferenceTables(db), db.relabelSuggestions], async () => {
    const state = await learningState(db);
    if (change.action === 'set-enabled') {
      if (state.enabled !== change.enabled) {
        await db.learningPreferenceState.put({ ...state, enabled: change.enabled, revision: state.revision + 1 });
      }
    } else if (change.action === 'reset') {
      await db.organisingPreferences.where('kind').equals('learning').delete();
      await db.relabelSuggestions.clear();
      // Keep the processed checkpoint: Reset all must not immediately recreate the same table.
      await preferencesChanged(db, { ...state, rebuild: undefined });
    } else {
      const preference = await db.organisingPreferences.get(change.id);
      if (!preference || !!preference.removed === (change.action === 'remove')) return false;
      await db.organisingPreferences.put({ ...preference, removed: change.action === 'remove' ? true : undefined });
      await preferencesChanged(db, state);
    }
    return true;
  });
}

/** A changed or undone user label can no longer support preferences made from that signal. */
export async function invalidateLearningSignal(db: TrailmapDb, invalid: (signal: LearningPreference['reclassifications'][number]) => boolean) {
  const ids = await db.organisingPreferences.where('kind').equals('learning').filter((row) => !row.removed && row.reclassifications.some(invalid)).primaryKeys();
  if (!ids.length) return;
  await db.organisingPreferences.bulkDelete(ids);
  const removed = new Set(ids);
  await db.relabelSuggestions.filter(({ preferenceIds }) => preferenceIds.some((id) => removed.has(id))).delete();
  const state = await learningState(db);
  await preferencesChanged(db, { ...state, rebuild: true, processed: state.processed.filter((signal) => !invalid(signal)) });
}

export function preferenceValues(preferences: LearningPreference[]) {
  return preferences.map(({ statement, side }) => ({ statement, side }));
}

export const relabelTarget = (id: ExpeditionKind) => ({ kind: 'relabel' as const, id });
export const relabelDismissed = (expedition: Expedition, side: ExpeditionKind) =>
  expedition.dismissedSuggestions?.some(({ kind, id }) => kind === 'relabel' && id === side);
export const recentForRelabel = (expedition: Expedition, at: number) =>
  !expedition.kindOverride && expedition.kind !== 'unclassified' && expedition.endedAt !== null &&
  expedition.endedAt >= at - RELABEL_WINDOW_MS && expedition.endedAt <= at;

const activePreferenceIds = (db: TrailmapDb) => db.organisingPreferences.where('kind').equals('learning')
  .filter(({ removed }) => !removed).primaryKeys().then((ids) => new Set(ids));

function applicable(suggestion: RelabelSuggestion, expedition: Expedition | undefined, at: number, active: Set<string>) {
  return !!expedition && recentForRelabel(expedition, at) && expedition.endedAt === suggestion.endedAt &&
    expedition.kind === suggestion.from && !relabelDismissed(expedition, suggestion.side) &&
    active.size === suggestion.preferenceIds.length && suggestion.preferenceIds.every((id) => active.has(id));
}

export async function currentRelabel(db: TrailmapDb, expedition: Expedition, side: ExpeditionKind, at: number) {
  if (!(await learningState(db)).enabled) return false;
  const suggestion = await db.relabelSuggestions.get(expedition.id);
  return suggestion?.side === side && applicable(suggestion, expedition, at, await activePreferenceIds(db));
}

export function readRelabelSuggestions(db: TrailmapDb, at = Date.now()) {
  return db.transaction('r', [db.expeditions, ...preferenceTables(db), db.relabelSuggestions], async () => {
    if (!(await learningState(db)).enabled) return new Map<string, ExpeditionKind>();
    const suggestions = await db.relabelSuggestions.toArray();
    const expeditions = await db.expeditions.bulkGet(suggestions.map(({ expeditionId }) => expeditionId));
    const active = await activePreferenceIds(db);
    return new Map(suggestions.flatMap((row, i) => applicable(row, expeditions[i], at, active) ? [[row.expeditionId, row.side] as const] : []));
  });
}