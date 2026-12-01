import type { ForgetRule } from '../corrections/forget-rule';
import type { SourceProvenance } from '../privacy/sources';
import { preferenceTables, preferencesChanged, rebuildAfterRemoving } from './state';

export const learningPreferenceForgetRule: ForgetRule = {
  tables: (db) => [...preferenceTables(db), db.relabelSuggestions, db.corrections],
  async apply(db, { capture, expeditions, removedNodeIds }) {
    const state = await db.learningPreferenceState.get('learning');
    if (!state) return;
    const affected = (sources: SourceProvenance) =>
      sources.expeditionIds.some((id) => expeditions.affectedIds.has(id)) || capture.sourceRemoved(sources);
    const survivingLogs = new Set((await db.corrections.bulkGet([...new Set([
      ...state.processed, ...state.processedMerges ?? [],
    ].map(({ correctionId }) => correctionId))])).flatMap((row) => row?.before ? [row.id] : []));
    const processed = state.processed.filter(({ expeditionId, correctionId }) => !expeditions.removedIds.has(expeditionId) && survivingLogs.has(correctionId));
    const processedMerges = state.processedMerges?.filter(({ expeditionIds, correctionId }) =>
      survivingLogs.has(correctionId) && !expeditionIds.some((id) => removedNodeIds.has(id)));
    const rows = await db.organisingPreferences.toArray();
    const feedbackLogs = new Set((await db.corrections.bulkGet([...new Set(rows.flatMap(({ mergeFeedbacks }) =>
      (mergeFeedbacks ?? []).map(({ correctionId }) => correctionId)))])).flatMap((row) => row?.before ? [row.id] : []));
    const removed = rows.filter((row) => affected(row.sources) || row.mergeFeedbacks?.some(({ correctionId, expeditionIds }) =>
      !feedbackLogs.has(correctionId) || expeditionIds.some((id) => removedNodeIds.has(id))));
    const ids = new Set(removed.map(({ id }) => id));
    await db.organisingPreferences.bulkDelete([...ids]);
    const suggestions = await db.relabelSuggestions.filter((row) => affected(row.sources) || row.preferenceIds.some((id) => ids.has(id))).delete();
    const next = { ...state, processed, processedMerges, ...(suggestions ? { checkedVersion: undefined } : {}) };
    if (removed.length) await preferencesChanged(db, rebuildAfterRemoving(next, removed), removed.some(({ kind }) => kind === 'learning'));
    else if (suggestions || processed.length !== state.processed.length || processedMerges?.length !== state.processedMerges?.length) {
      await preferencesChanged(db, next, false);
    }
  },
};