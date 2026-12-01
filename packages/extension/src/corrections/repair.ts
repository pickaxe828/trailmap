import type { TrailmapDb } from '../db/db';
import { refreshExpeditionCentroid } from '../segmentation/expedition-recorder';

/**
 * Repairs an Expedition after Visits move or are forgotten. Keep an Expedition with
 * My notes even when empty. Call inside a transaction over visits, queries and expeditions.
 */
export async function repairExpedition(db: TrailmapDb, expeditionId: string, { derivedContentRemoved = false } = {}) {
  const expedition = await db.expeditions.get(expeditionId);
  if (!expedition) return;
  const members = await db.visits.where('expeditionId').equals(expeditionId).sortBy('startedAt');
  const first = members[0];
  if (!first && !expedition.myNotes?.trim()) {
    await db.expeditions.delete(expeditionId);
    return;
  }
  const changes: Partial<typeof expedition> = {};
  const existingRoot = members.find(({ id }) => id === expedition.rootVisitId);
  if (!first) {
    changes.rootVisitId = undefined;
    changes.endedAt = expedition.endedAt ?? expedition.startedAt;
    if (derivedContentRemoved) {
      changes.threadId = null;
      changes.threadJoinedAt = undefined;
      changes.unreadStops = undefined;
      if (!expedition.userEdited) changes.title = 'Expedition notes';
    }
  } else if (!existingRoot || (derivedContentRemoved && (expedition.threadId || expedition.notesSource || expedition.wrappedUpAt !== undefined))) {
    const root = existingRoot ?? first;
    changes.rootVisitId = root.id;
    if (!expedition.userEdited) {
      const query = await db.queries.where('visitId').equals(root.id).first();
      changes.title = query?.q.trim() || root.title.trim() || URL.parse(root.canonicalUrl)?.hostname || 'Untitled page';
    }
  }
  // Model-written fields were derived from content that is gone.
  if (derivedContentRemoved) {
    // My notes (expedition.myNotes) are the user's own words and stay.
    changes.fieldNotes = null;
    changes.notesSource = undefined;
    changes.unreadStops = undefined;
    changes.drivingQuestion = null;
    changes.wrapUpSource = undefined;
    changes.wrappedUpAt = undefined;
    // Wrap-up output (merge suggestions) and notes never survive their source, so the badge can't count them either.
    if (expedition.mergeSuggestions) changes.mergeSuggestions = [];
    changes.unseenNotes = undefined;
    changes.notesWrittenAt = undefined;
  }
  if (first && first.startedAt !== expedition.startedAt) changes.startedAt = first.startedAt;
  if (Object.keys(changes).length) await db.expeditions.update(expeditionId, changes);
  await refreshExpeditionCentroid(db, expeditionId);
}
