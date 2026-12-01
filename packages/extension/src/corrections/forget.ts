import { captureForgetRule } from '../capture/forget';
import { conceptForgetRule, edgeForgetRule } from '../concepts/forget';
import type { TrailmapDb } from '../db/db';
import { digestForgetRule } from '../digest/forget';
import { jobForgetRule } from '../jobs/forget';
import { learningPreferenceForgetRule } from '../learning-preferences/forget';
import { modelAuditForgetRule } from '../llm/forget';
import { reviewForgetRule } from '../review/forget';
import { expeditionForgetRule } from '../segmentation/forget';
import { threadForgetRule } from '../threads/forget';
import { readForgetImpact } from './forget-impact';
import type { ForgetIntent, ForgetOptions } from './forget-intent';
import { correctionLogForgetRule } from './forget-log';
import type { ForgetCounts } from './forget-rule';

export type ForgetResult = { visitIds: string[] };

const FORGET_RULES = [
  captureForgetRule,
  digestForgetRule,
  jobForgetRule,
  conceptForgetRule,
  reviewForgetRule,
  edgeForgetRule,
  expeditionForgetRule, // Repair membership and clear generated notes before refreshing Threads.
  threadForgetRule, // Clear signatures before refreshing Threads and re-queuing matches.
  modelAuditForgetRule,
  correctionLogForgetRule, // Needs the final counts, including replaced jobs.
  learningPreferenceForgetRule, // Prune processed Reclassifications after the log is repaired.
];

export const forgetTables = (db: TrailmapDb) => [...new Set(FORGET_RULES.flatMap((rule) => rule.tables(db)))];

/** Hard delete (PLAN §8). Resolve source impact and apply every rule in a single transaction. */
export async function forgetCascade(db: TrailmapDb, intent: ForgetIntent, options: ForgetOptions): Promise<ForgetResult> {
  // A full wipe also clears source-independent tables and does not leave tombstones or enqueue work.
  if (intent.kind === 'delete-everything') return db.transaction('rw', db.tables, async () => {
    const visitIds = await db.visits.toCollection().primaryKeys();
    await Promise.all(db.tables.map((table) => table.clear()));
    return { visitIds };
  });

  return db.transaction('rw', forgetTables(db), async () => {
    const impact = await readForgetImpact(db, intent);
    if (!impact) return { visitIds: [] };
    const counts: ForgetCounts = {
      pages: 0, highlights: 0, notes: 0, jobs: 0, auditRows: 0, edges: 0,
      concepts: impact.concepts.removedIds.length, digests: 0, reviewCards: 0, reviewLogs: 0,
    };
    const context = { ...options, intent, counts };
    for (const rule of FORGET_RULES) await rule.apply(db, impact, context);
    return { visitIds: [...impact.capture.visitIds] };
  });
}
