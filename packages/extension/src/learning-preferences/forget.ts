import type { ForgetRule } from '../corrections/forget-rule';
import type { SourceProvenance } from '../privacy/sources';
import { preferenceTables, preferencesChanged } from './state';

export const learningPreferenceForgetRule: ForgetRule = {
  tables: (db) => [...preferenceTables(db), db.relabelSuggestions, db.corrections],
  async apply(db, { capture, expeditions }) {
    const state = await db.learningPreferenceState.get('learning');
    if (!state) return;
    const affected = (sources: SourceProvenance) =>
      sources.expeditionIds.some((id) => expeditions.affectedIds.has(id)) || capture.sourceRemoved(sources);
    const removed = await db.organisingPreferences.filter((row) => affected(row.sources)).delete();
    const suggestions = await db.relabelSuggestions.filter((row) => affected(row.sources)).delete();
    const corrections = await db.corrections.bulkGet(state.processed.map(({ correctionId }) => correctionId));
    const processed = state.processed.filter(({ expeditionId }, index) => !expeditions.removedIds.has(expeditionId) && !!corrections[index]);
    if (removed) await preferencesChanged(db, { ...state, processed, rebuild: true });
    else if (suggestions || processed.length !== state.processed.length) {
      await db.learningPreferenceState.put({ ...state, processed, revision: state.revision + 1,
        ...(suggestions ? { checkedVersion: undefined } : {}) });
    }
  },
};