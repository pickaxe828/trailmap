import type { ForgottenCapture } from '../capture/forget';
import type { ForgetRule } from '../corrections/forget-rule';
import type { TrailmapDb } from '../db/db';
import { notesEdgeSupport, summarizeConcept } from './evidence';
import { edgeSupport, withEdgeSupport } from './edges';
import { enqueueMergeVerdicts } from './verdicts';

export async function readForgottenConcepts(db: TrailmapDb, capture: ForgottenCapture, explicitExpeditions: readonly string[]) {
  const { visitIds, removedUrls, invalidatedUrls, sourceRemoved } = capture;
  const ids = [...visitIds];
  const rows = new Map((await Promise.all([
    db.conceptEvidence.where('visitId').anyOf(ids).toArray(),
    db.conceptEvidence.where('sourceVisitId').anyOf(ids).toArray(),
    db.conceptEvidence.where('canonicalUrl').anyOf([...removedUrls, ...invalidatedUrls]).toArray(),
    db.conceptEvidence.filter(({ enrichmentSources }) => sourceRemoved(enrichmentSources)).toArray(),
    // What the user's notes taught goes with the Expedition (or with the stop the note was attached to).
    db.conceptEvidence.where('expeditionId').anyOf(explicitExpeditions).toArray(),
  ])).flat().map((row) => [row.id, row]));
  const changedIds = new Set([...rows.values()].map((row) => row.conceptId));
  const summaries = await Promise.all([...changedIds].map(async (id) => {
    const retained = await db.conceptEvidence.where('conceptId').equals(id).filter((row) => !rows.has(row.id)).toArray();
    return [id, summarizeConcept(id, retained)] as const;
  }));
  // Relations between learned Concepts are supported by the whole set of notes; a lost stop note rebuilds them.
  const learnedExpeditions = new Set([...rows.values()].flatMap((row) => row.role === 'learned' && row.expeditionId ? [row.expeditionId] : []));
  return {
    evidenceIds: new Set(rows.keys()), summaries, changedIds, removedIds: summaries.flatMap(([id, summary]) => summary ? [] : [id]),
    learnedExpeditions,
    evidenceVisits: new Set([...visitIds, ...[...rows.values()].map((row) => row.visitId), ...[...learnedExpeditions].map(notesEdgeSupport)]),
  };
}

export const conceptForgetRule: ForgetRule = {
  tables: (db) => [db.concepts, db.conceptEvidence, db.dismissedConcepts, db.jobs],
  async apply(db, { concepts }, { now, counts }) {
    const at = now();
    const { evidenceIds, summaries, removedIds } = concepts;
    await db.conceptEvidence.bulkDelete([...evidenceIds]);
    for (const [id, summary] of summaries) {
      if (summary) await db.concepts.put(summary);
      else await db.concepts.delete(id);
    }
    if (evidenceIds.size) {
      const lostPair = ({ candidateId, existingId }: { candidateId: string; existingId: string }) => evidenceIds.has(candidateId) || evidenceIds.has(existingId);
      for (const job of await db.jobs.filter(({ payload }) => 'pairs' in payload && payload.pairs.some(lostPair)).toArray()) {
        if (!('pairs' in job.payload)) continue;
        await db.jobs.delete(job.id);
        counts.jobs++;
        if (job.status === 'pending' || job.status === 'leased') {
          await enqueueMergeVerdicts(db, job.payload.pairs.filter((pair) => !lostPair(pair)), at);
        }
      }
    }
    await db.dismissedConcepts.bulkDelete(removedIds);
  },
};

export const edgeForgetRule: ForgetRule = {
  tables: (db) => [db.edges],
  async apply(db, { sourceNodeIds, capture, concepts }, { counts }) {
    counts.edges = await forgetEdgeEvidence(db, sourceNodeIds, capture.visitIds, concepts.evidenceVisits);
  },
};

export async function forgetEdgeEvidence(db: TrailmapDb, nodeIds: ReadonlySet<string>, gone: ReadonlySet<string>, evidenceVisits: ReadonlySet<string>) {
  let touched = 0;
  for (const edge of await db.edges.toArray()) {
    if (nodeIds.has(edge.from) || nodeIds.has(edge.to)) {
      await db.edges.delete(edge.id);
      touched++;
      continue;
    }
    const { observed, verdicts } = edgeSupport(edge);
    const trail = edge.type === 'navigated_from' || edge.type === 'searched' || edge.type === 'opened_in_new_tab';
    const removed = trail ? gone : evidenceVisits;
    const retainedObserved = observed.filter((id) => !removed.has(id));
    const retainedVerdicts = verdicts.filter((ids) => !ids.some((id) => removed.has(id)));
    if (retainedObserved.length === observed.length && retainedVerdicts.length === verdicts.length) continue;
    const revised = withEdgeSupport(edge, retainedObserved, retainedVerdicts);
    if (revised.evidence.length) await db.edges.put(revised);
    else await db.edges.delete(edge.id);
    touched++;
  }
  return touched;
}
