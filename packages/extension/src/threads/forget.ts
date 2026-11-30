import type { ForgetRule } from '../corrections/forget-rule';
import type { TrailmapDb } from '../db/db';
import { enqueueThreadMatch } from './match';
import { refreshThread } from './model';

export async function readForgottenThreads(db: TrailmapDb,
  expeditions: { affectedIds: ReadonlySet<string>; removedIds: ReadonlySet<string>; threadIds: ReadonlySet<string> },
  changedConceptIds: ReadonlySet<string>) {
  const invalidSignatures = await db.expeditions.filter(({ id, threadSignature }) => !expeditions.removedIds.has(id) &&
    (expeditions.affectedIds.has(id) || !!threadSignature?.conceptIds.some((conceptId) => changedConceptIds.has(conceptId)))).toArray();
  return {
    invalidSignatureIds: invalidSignatures.map(({ id }) => id),
    affectedIds: new Set([...expeditions.threadIds, ...invalidSignatures.flatMap(({ threadId }) => threadId ? [threadId] : [])]),
  };
}

export const threadForgetRule: ForgetRule = {
  tables: (db) => [db.expeditions, db.threads, db.threadMatchRuns, db.notes, db.jobs],
  async apply(db, { expeditions, threads, removedNodeIds }, { now, counts }) {
    const { invalidSignatureIds, affectedIds: threadIds } = threads;
    // Read the repaired Expeditions: a match may only be queued if field notes survived.
    const sessions = await db.expeditions.bulkGet(invalidSignatureIds);
    for (const id of invalidSignatureIds) {
      await db.expeditions.update(id, { threadSignature: undefined, threadSuggestion: undefined });
    }
    // A run about forgotten or re-derived material no longer describes the current trail.
    const runIds = new Set([...expeditions.affectedIds, ...invalidSignatureIds]);
    await db.threadMatchRuns.filter((run) => runIds.has(run.expeditionId) ||
      run.candidates.some(({ id }) => runIds.has(id) || threadIds.has(id))).delete();
    const survivingThreads = new Set<string>();
    for (const id of threadIds) {
      await refreshThread(db, id, now(), true);
      if (await db.threads.get(id)) survivingThreads.add(id);
      else await db.notes.where('nodeId').equals(id).delete();
    }
    for (const session of sessions) {
      if (!session?.fieldNotes || !session.threadId || !survivingThreads.has(session.threadId)) continue;
      counts.jobs += await db.jobs.filter(({ kind, payload }) => kind === 'thread_match' && 'expeditionId' in payload &&
        payload.expeditionId === session.id).delete();
      await enqueueThreadMatch(db, session, now());
    }
    await db.expeditions.filter(({ threadSuggestion: suggestion }) => !!suggestion &&
      (suggestion.kind === 'thread' ? threadIds.has(suggestion.id) : expeditions.affectedIds.has(suggestion.id)))
      .modify({ threadSuggestion: undefined });

    const dismissalRemoved = ({ kind, id }: { kind: 'expedition' | 'thread'; id: string }) => kind === 'expedition'
      ? removedNodeIds.has(id) : threadIds.has(id) && !survivingThreads.has(id);
    await db.expeditions.filter(({ dismissedSuggestions }) => !!dismissedSuggestions?.some(dismissalRemoved))
      .modify((session) => {
        session.dismissedSuggestions = session.dismissedSuggestions?.filter((entry) => !dismissalRemoved(entry));
      });
  },
};
