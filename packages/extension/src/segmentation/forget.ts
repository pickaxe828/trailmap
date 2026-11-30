import type { ForgottenCapture } from '../capture/forget';
import type { ForgetRule } from '../corrections/forget-rule';
import type { TrailmapDb } from '../db/db';
import { repairExpedition } from '../corrections/repair';

export async function readForgottenExpeditions(db: TrailmapDb, capture: ForgottenCapture, explicit: readonly string[]) {
  const affectedIds = new Set([...explicit, ...capture.visits.flatMap(({ expeditionId }) => expeditionId ? [expeditionId] : [])]);
  const affected = await db.expeditions.filter(({ id, notesSource, wrapUpSource }) =>
    affectedIds.has(id) || capture.sourceRemoved(notesSource) || capture.sourceRemoved(wrapUpSource)).toArray();
  const present = new Map(affected.map((expedition) => [expedition.id, expedition]));
  for (const { id } of affected) affectedIds.add(id);
  const explicitIds = new Set(explicit);
  const removedIds = new Set(explicitIds);
  for (const id of affectedIds) {
    if (explicitIds.has(id) || present.get(id)?.myNotes?.trim()) continue;
    if (!present.has(id) || !await db.visits.where('expeditionId').equals(id).filter((visit) => !capture.visitIds.has(visit.id)).first()) {
      removedIds.add(id);
    }
  }
  const threadIds = new Set(affected.flatMap(({ threadId }) => threadId ? [threadId] : []));
  return { explicitIds, affectedIds, removedIds, threadIds };
}

export const expeditionForgetRule: ForgetRule = {
  tables: (db) => [db.expeditions, db.visits, db.queries],
  async apply(db, { capture, expeditions }, { counts }) {
    const { visitIds, matchesUrl } = capture;
    const unreadRemoved = ({ visitId, url }: { visitId: string; url?: string }) => visitIds.has(visitId) || matchesUrl(url);
    await db.expeditions.filter(({ unreadStops }) => !!unreadStops?.some(unreadRemoved)).modify((expedition) => {
      expedition.unreadStops = expedition.unreadStops?.filter((stop) => !unreadRemoved(stop));
    });
    counts.notes = (await db.expeditions.bulkGet([...expeditions.explicitIds])).filter((expedition) => !!expedition?.myNotes?.trim()).length;
    await db.expeditions.bulkDelete([...expeditions.explicitIds]);
    for (const id of expeditions.affectedIds) {
      if (!expeditions.explicitIds.has(id)) await repairExpedition(db, id, { derivedContentRemoved: true });
    }
    // A suggestion's reason was written from the other Expedition's content too.
    await db.expeditions.filter(({ mergeSuggestions }) =>
      !!mergeSuggestions?.some(({ expeditionId }) => expeditions.affectedIds.has(expeditionId)))
      .modify((expedition) => {
        expedition.mergeSuggestions = expedition.mergeSuggestions?.filter(({ expeditionId }) => !expeditions.affectedIds.has(expeditionId));
      });
  },
};
