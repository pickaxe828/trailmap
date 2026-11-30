import { forgetCorrectionKind } from './forget-intent';
import type { ForgetRule } from './forget-rule';

export const correctionLogForgetRule: ForgetRule = {
  tables: (db) => [db.corrections],
  async apply(db, { capture, expeditions, threads, removedNodeIds }, { intent, now, newId, counts }) {
    const logIds = new Set([...removedNodeIds, ...expeditions.affectedIds, ...threads.affectedIds]);
    if (intent.kind === 'skip-site' || intent.kind === 'forget-site') logIds.add(`site:${intent.host}`);
    const logged = await db.corrections.where('targetIds').anyOf([...logIds]).primaryKeys();
    const undoSources = await db.corrections.filter(({ kind, before }) => {
      if (!kind.startsWith('expeditions-') || !before || typeof before !== 'object' || !('sourceUrls' in before)) return false;
      return (before as { sourceUrls: string[] }).sourceUrls.some(capture.sourceUrlRemoved);
    }).primaryKeys();
    await db.corrections.bulkDelete([...new Set([...logged, ...undoSources])]);

    const kind = forgetCorrectionKind(intent);
    if (kind) await db.corrections.add({
      id: newId(), at: now(), kind, targetIds: [], after: null,
      before: { ...counts, visits: capture.visitIds.size, queries: capture.queryIds.size, expeditions: expeditions.explicitIds.size },
    });
  },
};
