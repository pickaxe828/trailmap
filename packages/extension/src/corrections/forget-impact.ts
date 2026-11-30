import { readForgottenCapture } from '../capture/forget';
import { readForgottenConcepts } from '../concepts/forget';
import type { TrailmapDb } from '../db/db';
import { readForgottenJobs } from '../jobs/forget';
import { readForgottenExpeditions } from '../segmentation/forget';
import { readForgottenThreads } from '../threads/forget';
import type { ForgetIntent } from './forget-intent';

/** Read source impact once, before any rule changes the records that identify it. */
export async function readForgetImpact(db: TrailmapDb, intent: Exclude<ForgetIntent, { kind: 'delete-everything' }>) {
  const explicit = intent.kind === 'forget-expedition' ? [intent.expeditionId] : [];
  const capture = await readForgottenCapture(db, intent, explicit);
  if (!capture) return;
  const expeditions = await readForgottenExpeditions(db, capture, explicit);
  const concepts = await readForgottenConcepts(db, capture, explicit);
  const jobs = await readForgottenJobs(db, capture, expeditions);
  const threads = await readForgottenThreads(db, expeditions, concepts.changedIds);
  // Notes and Edges follow the original source nodes. Implicitly empty Expeditions lose their Notes
  // during repair, and their ids also go into the correction log and suggestion cleanup scope.
  const sourceNodeIds = new Set([...capture.visitIds, ...capture.queryIds, ...explicit, ...capture.removedUrls, ...concepts.removedIds]);
  const removedNodeIds = new Set([...sourceNodeIds, ...expeditions.removedIds]);
  return { capture, expeditions, concepts, jobs, threads, sourceNodeIds, removedNodeIds };
}

export type ForgetImpact = NonNullable<Awaited<ReturnType<typeof readForgetImpact>>>;
