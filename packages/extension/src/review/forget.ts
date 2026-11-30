import type { ForgetRule } from '../corrections/forget-rule';

export const reviewForgetRule: ForgetRule = {
  tables: (db) => [db.reviewCards, db.reviewLogs, db.conceptStars],
  async apply(db, { concepts }, { counts }) {
    // Cards and grades were earned from the evidence. A star was chosen by the user and goes only with the Concept.
    const ids = [...concepts.changedIds];
    const cards = await db.reviewCards.bulkGet(ids);
    await db.reviewCards.bulkDelete(ids);
    counts.reviewCards = cards.filter(Boolean).length;
    counts.reviewLogs = await db.reviewLogs.where('conceptId').anyOf(ids).delete();
    await db.conceptStars.bulkDelete(concepts.removedIds);
  },
};
