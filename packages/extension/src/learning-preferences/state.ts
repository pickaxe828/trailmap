import type { Expedition, ExpeditionKind } from '@trailmap/shared';
import type { TrailmapDb } from '../db/db';
import type { LearningPreferenceChange } from './messages';
import { readMergeFeedback } from './merge-feedback';
import type { LearningPreference, LearningPreferenceState, MergeFeedbackRef, OrganisingPreference, ReclassificationRef, RelabelSuggestion } from './types';

export const DAY_MS = 24 * 60 * 60_000;
export const FOLLOW_UP_MS = 7 * DAY_MS;
export const RELABEL_WINDOW_MS = 14 * DAY_MS;
export const preferenceTables = (db: TrailmapDb) => [db.organisingPreferences, db.learningPreferenceState];

export async function learningState(db: TrailmapDb): Promise<LearningPreferenceState> {
  return await db.learningPreferenceState.get('learning') ?? { id: 'learning', enabled: true, revision: 0, preferenceVersion: 0, processed: [] };
}

export function readLearningPreferences(db: TrailmapDb) {
  return db.transaction('r', [db.expeditions, db.visits, db.corrections, ...preferenceTables(db)], async () => {
    const [state, preferences] = await Promise.all([learningState(db), db.organisingPreferences.toArray()]);
    const ids = [...new Set(preferences.flatMap(({ basedOn }) => basedOn))];
    const byId = new Map((await db.expeditions.bulkGet(ids)).flatMap((row) => row ? [[row.id, { id: row.id, title: row.title }] as const] : []));
    const missing = new Set(ids.filter((id) => !byId.has(id)));
    if (missing.size && preferences.some(({ kind }) => kind === 'merging')) {
      // An absorbed Expedition has no detail page. Link its original title to the surviving trail.
      for (const { pair } of await readMergeFeedback(db, Infinity)) for (const { expedition, visitIds } of pair) {
        if (!missing.has(expedition.id) || !visitIds?.length) continue;
        const owners = (await db.visits.bulkGet([expedition.rootVisitId ?? '', ...visitIds]))
          .flatMap((visit) => visit?.expeditionId ? [visit.expeditionId] : []);
        const owner = (await db.expeditions.bulkGet(owners)).find(Boolean);
        if (owner) {
          byId.set(expedition.id, { id: owner.id, title: expedition.title });
          missing.delete(expedition.id);
        }
      }
    }
    const rows = preferences.map((row) => ({ ...row, expeditions: row.basedOn.flatMap((sourceId) => {
      const link = byId.get(sourceId);
      return link ? [{ ...link, sourceId }] : [];
    }) }));
    return { enabled: state.enabled, active: rows.filter(({ removed }) => !removed), removed: rows.filter(({ removed }) => removed) };
  });
}

export async function preferencesChanged(db: TrailmapDb, state: LearningPreferenceState, learningChanged = true) {
  await db.learningPreferenceState.put({ ...state, revision: state.revision + 1, preferenceVersion: state.preferenceVersion + Number(learningChanged) });
}

export function changeLearningPreferences(db: TrailmapDb, change: LearningPreferenceChange) {
  return db.transaction('rw', [...preferenceTables(db), db.relabelSuggestions], async () => {
    const state = await learningState(db);
    if (change.action === 'set-enabled') {
      if (state.enabled !== change.enabled) {
        await db.learningPreferenceState.put({ ...state, enabled: change.enabled, revision: state.revision + 1 });
      }
    } else if (change.action === 'reset') {
      await db.organisingPreferences.clear();
      await db.relabelSuggestions.clear();
      // Keep the processed checkpoint: Reset all must not immediately recreate the same table.
      await preferencesChanged(db, { ...state, rebuild: undefined, rebuildMerging: undefined });
    } else {
      const preference = await db.organisingPreferences.get(change.id);
      if (!preference || !!preference.removed === (change.action === 'remove')) return false;
      await db.organisingPreferences.put({ ...preference, removed: change.action === 'remove' ? true : undefined });
      await preferencesChanged(db, state, preference.kind === 'learning');
    }
    return true;
  });
}

export function rebuildAfterRemoving(state: LearningPreferenceState, rows: OrganisingPreference[]) {
  return { ...state, rebuild: rows.some(({ kind }) => kind === 'learning') ? true as const : state.rebuild,
    rebuildMerging: rows.some(({ kind }) => kind === 'merging') ? true as const : state.rebuildMerging };
}

/** Advice can depend on any example in its prompt, not just the cited ones. */
export async function invalidatePreferenceSignals(db: TrailmapDb, invalid: {
  reclassification?: (signal: ReclassificationRef) => boolean;
  merge?: (signal: MergeFeedbackRef) => boolean;
}) {
  const rows = await db.organisingPreferences.filter((row) =>
    (!!invalid.reclassification && (!row.removed || row.kind === 'merging') && row.reclassifications.some(invalid.reclassification)) ||
    (!!invalid.merge && !!row.mergeFeedbacks?.some(invalid.merge))).toArray();
  if (!rows.length) return;
  const ids = rows.map(({ id }) => id);
  await db.organisingPreferences.bulkDelete(ids);
  const removed = new Set(ids);
  await db.relabelSuggestions.filter(({ preferenceIds }) => preferenceIds.some((id) => removed.has(id))).delete();
  const state = await learningState(db);
  const next = rebuildAfterRemoving({ ...state,
    processed: state.processed.filter((signal) => !invalid.reclassification?.(signal)),
    processedMerges: state.processedMerges?.filter((signal) => !invalid.merge?.(signal)),
  }, rows);
  await preferencesChanged(db, next, rows.some(({ kind }) => kind === 'learning'));
}

export const invalidateLearningSignal = (db: TrailmapDb, reclassification: (signal: ReclassificationRef) => boolean) =>
  invalidatePreferenceSignals(db, { reclassification });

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