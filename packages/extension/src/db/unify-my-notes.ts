import type { Expedition, Query, Visit } from '@trailmap/shared';
import type { Transaction } from 'dexie';
import { enqueueNotesEnrichment } from '../notes/enqueue';
import { refreshConcept, type ConceptEvidence } from '../concepts/evidence';
import { refreshEditedSessions } from '../threads/corrections';
import { enqueueThreadMatch } from '../threads/match';
import type { CorrectionLogEntry, TrailmapDb } from './db';

type LegacyNote = { id: string; nodeId: string; text: string; at: number };

/** Dexie keeps deleted stores readable inside the upgrade until the transaction finishes. */
export async function unifyMyNotes(db: TrailmapDb, tx: Transaction, now: number) {
  const notes = await tx.table<LegacyNote>('notes').filter(({ text }) => !!text.trim()).toArray();
  const queries = await db.queries.toArray();
  const queryById = new Map(queries.map((query) => [query.id, query]));
  const queryByVisit = new Map(queries.flatMap((query) => query.visitId ? [[query.visitId, query] as const] : []));
  const visits = new Map((await db.visits.toArray()).map((visit) => [visit.id, visit]));
  const expeditions = new Map((await db.expeditions.toArray()).map((expedition) => [expedition.id, expedition]));
  function stop(nodeId: string): { visit?: Visit; query?: Query; expedition?: Expedition } {
    const linked = queryById.get(nodeId);
    const visit = visits.get(linked?.visitId ?? nodeId);
    const query = linked ?? queryByVisit.get(nodeId);
    return { visit, query, expedition: expeditions.get(visit?.expeditionId ?? query?.expeditionId ?? nodeId) };
  }
  const noteOwner = new Map<string, string>();
  const grouped = new Map<string, { note: LegacyNote; title: string; at: number; stopId: string }[]>();
  let recovered: Expedition | undefined;
  for (const note of notes) {
    const { visit, query, expedition } = stop(note.nodeId);
    // The old editor also accepted unassigned Visits and legacy nodes. Save those words too,
    // without giving a Visit a new membership or taking it out of segmentation.
    if (!expedition && !recovered) {
      let id = 'expedition:recovered-my-notes';
      while (expeditions.has(id)) id += '-';
      recovered = { id, kind: 'learning', title: 'Recovered My notes', startedAt: now, endedAt: now,
        fieldNotes: null, drivingQuestion: null, userEdited: true, threadId: null };
      await db.expeditions.add(recovered);
      expeditions.set(id, recovered);
    }
    const owner = (expedition ?? recovered)!;
    const url = visit?.url ?? visit?.canonicalUrl;
    const title = query?.q.trim() || visit?.title?.trim() || (url && URL.parse(url)?.hostname) ||
      (visit ? 'Untitled page' : expedition?.title || 'Untitled stop');
    const items = grouped.get(owner.id) ?? [];
    items.push({ note, title: title.replace(/\s*\r?\n\s*/g, ' '), at: visit?.startedAt ?? query?.at ?? note.at,
      stopId: visit?.id ?? query?.id ?? note.nodeId });
    grouped.set(owner.id, items);
    noteOwner.set(note.nodeId, owner.id);
    if (visit) noteOwner.set(visit.id, owner.id);
  }

  const evidence = await db.conceptEvidence.filter(({ role }) => role === 'learned').toArray();
  const seen = new Set<string>();
  const changedConcepts = new Set<string>();
  // Prefer an existing Expedition anchor over a duplicate stop anchor.
  const anchored = (row: ConceptEvidence) => row.visitId === row.expeditionId;
  evidence.sort((a, b) => Number(anchored(b)) - Number(anchored(a)));
  for (const row of evidence) {
    const { id, visitId, expeditionId, conceptId } = row;
    const owner = anchored(row) ? expeditionId : noteOwner.get(visitId) ?? stop(visitId).expedition?.id ?? expeditionId;
    if (!owner) continue;
    const key = JSON.stringify([owner, conceptId]);
    if (seen.has(key)) {
      await db.conceptEvidence.delete(id);
      changedConcepts.add(conceptId);
    } else if (visitId !== owner || expeditionId !== owner) {
      await db.conceptEvidence.update(id, { visitId: owner, expeditionId: owner });
      changedConcepts.add(conceptId);
    }
    seen.add(key);
  }
  for (const id of changedConcepts) await refreshConcept(db, id);

  const changed: Expedition[] = [];
  for (const [id, items] of grouped) {
    const expedition = expeditions.get(id)!;
    items.sort((a, b) => a.at - b.at || a.stopId.localeCompare(b.stopId) || a.note.at - b.note.at || a.note.id.localeCompare(b.note.id));
    const sections = items.map(({ title, note }) => `### ${title}\n\n${note.text}`);
    // This is a lossless storage upgrade, not a user edit: never apply MY_NOTES_LIMIT here.
    const myNotes = [...(expedition.myNotes ? [expedition.myNotes] : []), ...sections].join('\n\n');
    const at = Math.max(now, (expedition.myNotesAt ?? 0) + 1);
    await db.expeditions.update(id, { myNotes, myNotesAt: at, threadSignature: undefined, threadSuggestion: undefined });
    const target = await db.expeditions.get(id);
    changed.push(target!);
    let correctionId = `my-notes-migration:${id}`;
    while (await db.corrections.get(correctionId)) correctionId += '-';
    await db.corrections.add({ id: correctionId, targetIds: [id], kind: 'my-notes', at,
      before: { length: expedition.myNotes?.length ?? 0 }, after: { length: myNotes.length } });
    await enqueueNotesEnrichment(db, id, at, 0);
    if (target?.fieldNotes) await enqueueThreadMatch(db, target, at);
  }
  await refreshEditedSessions(db, changed, now);

  const corrections = tx.table<CorrectionLogEntry>('corrections');
  await corrections.filter(({ kind }) => kind === 'note').modify((entry) => {
    // The old action replaced an independent stop note. There is no equivalent
    // reversible action on the unified text. Preserve the refusal, not the old text.
    if (entry.before !== null) entry.before = { refusal: 'conflict' };
    entry.after = null;
  });
  await corrections.filter(({ kind }) => kind.startsWith('expeditions-') && kind !== 'expeditions-undo').modify((entry) => {
    // Preserve unrelated pre-upgrade Undo. Old merge snapshots with disappeared
    // note rows cannot match today's state, and still return a conflict.
    const before = entry.before as { snapshot?: { notes?: unknown[] } } | null;
    if (!before?.snapshot) return;
    delete before.snapshot.notes;
    if (typeof entry.after !== 'string') return;
    let structure: unknown;
    try { structure = JSON.parse(entry.after); } catch { return; }
    if (Array.isArray(structure) && structure.length === 6 && Array.isArray(structure[5]) && !structure[5].length) {
      entry.after = JSON.stringify(structure.slice(0, 5));
    }
  });
}
