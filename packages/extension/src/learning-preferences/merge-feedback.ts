import type { Expedition, SuggestionTarget } from '@trailmap/shared';
import type { TrailmapDb } from '../db/db';
import { startOfLocalDay } from '../trail/tree';
import type { MergeFeedbackRef } from './types';

type Member = { expedition: Expedition; visitIds?: string[] };
export type MergeFeedback = {
  signal: MergeFeedbackRef;
  pair: [Member, Member];
  action: 'accepted' | 'dismissed' | 'missed';
};
type Entry = {
  selected: string[];
  snapshot: { expeditions: Expedition[]; visits: { id: string; expeditionId: string | null }[] };
  dismissedTarget?: SuggestionTarget;
  mergeDismissal?: boolean;
};

export const mergePairKey = (ids: readonly string[]) => JSON.stringify([...ids].sort());
export const mergeSignalKey = ({ correctionId, expeditionIds }: MergeFeedbackRef) => JSON.stringify([correctionId, mergePairKey(expeditionIds)]);

const order = (a: Member, b: Member) => a.expedition.startedAt - b.expedition.startedAt || a.expedition.id.localeCompare(b.expedition.id);
const dismissedIds = (expedition?: Expedition) => (expedition?.dismissedSuggestions ?? []).flatMap(({ kind, id }) => kind === 'expedition' ? [id] : []);

/** Recover removed members from the undo snapshot, but only while the correction is active. */
export async function readMergeFeedback(db: TrailmapDb, at: number): Promise<MergeFeedback[]> {
  const log = (await db.corrections.where('kind').anyOf(['expeditions-merge', 'expeditions-dismiss'])
    .filter((row) => !!row.before && row.at <= at).sortBy('at')).reverse();
  const live = new Map((await db.expeditions.bulkGet([...new Set(log.flatMap(({ targetIds }) => targetIds))]))
    .flatMap((row) => row ? [[row.id, row] as const] : []));
  const archived = new Map<string, Member>();
  const merged = new Map<string, MergeFeedback>();
  const dismissals = new Map<string, MergeFeedback>();
  const newerDismissals = new Map<string, string[]>();
  function add(result: Map<string, MergeFeedback>, correctionId: string, a: Member, b: Member, action: MergeFeedback['action']) {
    const [earlier, later] = order(a, b) <= 0 ? [a, b] : [b, a];
    const first = earlier.expedition, second = later.expedition;
    if (first.id === second.id || first.endedAt === null || second.endedAt === null ||
      startOfLocalDay(first.startedAt) !== startOfLocalDay(second.startedAt)) return;
    const expeditionIds: [string, string] = [first.id, second.id];
    const key = mergePairKey(expeditionIds);
    if (!result.has(key)) result.set(key, { signal: { correctionId, expeditionIds }, pair: [earlier, later], action });
  }
  for (const row of log) {
    const { selected, snapshot, dismissedTarget, mergeDismissal } = row.before as Entry;
    if (!selected?.length || !snapshot) continue;
    if (row.kind === 'expeditions-merge') {
      const members = snapshot.expeditions.filter(({ id }) => selected.includes(id)).map((expedition) => ({ expedition,
        visitIds: snapshot.visits.filter(({ expeditionId }) => expeditionId === expedition.id).map(({ id }) => id) })).sort(order);
      const [into, ...absorbed] = members;
      if (!into) continue;
      for (const other of absorbed) {
        if (!archived.has(other.expedition.id)) archived.set(other.expedition.id, other);
        const suggested = [into, other].some(({ expedition }, i) => {
          const target = i === 0 ? other.expedition.id : into.expedition.id;
          return expedition.mergeSuggestions?.some(({ expeditionId }) => expeditionId === target);
        });
        add(merged, row.id, into, other, suggested ? 'accepted' : 'missed');
      }
      continue;
    }
    const id = selected[0]!;
    const previous = snapshot.expeditions.find((expedition) => expedition.id === id);
    const current = live.get(id) ?? archived.get(id)?.expedition;
    if (!previous || !current) continue;
    const prior = dismissedIds(previous);
    const after = newerDismissals.get(id) ?? dismissedIds(current);
    newerDismissals.set(id, prior);
    // Older records didn't store the target. Only use a legacy row if its change is unambiguous.
    const delta = after.filter((target) => !prior.includes(target) && row.targetIds.includes(target));
    const target = dismissedTarget ? (dismissedTarget.kind === 'expedition' ? dismissedTarget.id : undefined) : delta.length === 1 ? delta[0] : undefined;
    if (!target || !after.includes(target) || mergeDismissal === false) continue;
    // Old snapshots without a type cannot distinguish two suggestions for the same target.
    if (mergeDismissal === undefined && previous.threadSuggestion?.kind === 'expedition' && previous.threadSuggestion.id === target) continue;
    const other = live.get(target);
    const member = other ? { expedition: other } : archived.get(target);
    if (member) add(dismissals, row.id, { expedition: previous, visitIds: archived.get(id)?.visitIds }, member, 'dismissed');
  }
  const orderByLog = new Map(log.map(({ id }, i) => [id, i]));
  const merges = [...merged].map(([key, value]): MergeFeedback =>
    value.action === 'missed' && dismissals.has(key) ? { ...value, action: 'accepted' } : value);
  return [...merges, ...[...dismissals].flatMap(([key, value]) => merged.has(key) ? [] : [value])]
    .sort((a, b) => orderByLog.get(a.signal.correctionId)! - orderByLog.get(b.signal.correctionId)!);
}
