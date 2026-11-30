import type { ForgetRule } from '../corrections/forget-rule';

export const digestForgetRule: ForgetRule = {
  tables: (db) => [db.digests],
  async apply(db, { capture, expeditions }, { counts }) {
    // Delete, don't regenerate: the user can ask for the week again.
    const digests = await db.digests.filter(({ expeditionIds, sources }) =>
      expeditionIds.some((id) => expeditions.affectedIds.has(id)) || capture.sourceRemoved(sources)).primaryKeys();
    await db.digests.bulkDelete(digests);
    counts.digests = digests.length;
  },
};
