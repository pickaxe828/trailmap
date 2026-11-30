import type { ForgetRule } from '../corrections/forget-rule';

export const modelAuditForgetRule: ForgetRule = {
  tables: (db) => [db.sentToModel],
  async apply(db, { capture, expeditions }, { now, newId, counts }) {
    // Legacy single-Page rows and newer multi-source attempts record different provenance fields.
    const audit = new Set([
      ...await db.sentToModel.where('canonicalUrl').anyOf([...capture.removedUrls]).primaryKeys(),
      ...await db.sentToModel.filter((row) => (!!row.expeditionId && expeditions.explicitIds.has(row.expeditionId)) ||
        !!row.expeditionIds?.some((id) => expeditions.explicitIds.has(id)) ||
        !!row.visitIds?.some((id) => capture.visitIds.has(id)) ||
        !!row.canonicalUrls?.some(capture.sourceUrlRemoved)).primaryKeys(),
    ]);
    await db.sentToModel.bulkDelete([...audit]);
    counts.auditRows = audit.size;
    if (audit.size) {
      const singular = audit.size === 1;
      await db.sentToModel.add({
        id: newId(), at: now(), task: 'forgotten', provider: 'trailmap', model: 'none', input: [],
        instructions: `${audit.size} ${singular ? 'entry' : 'entries'} about forgotten items ${singular ? 'was' : 'were'} removed from this log. Their content was deleted.`,
      });
    }
  },
};
