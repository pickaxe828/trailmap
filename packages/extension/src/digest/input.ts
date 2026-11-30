import type { ModelSources } from '@trailmap/shared';
import { conceptMapTables, readConceptMap } from '../concepts/map/data';
import type { TrailmapDb } from '../db/db';
import { cap } from '../enrichment/input';
import type { SnapshotReader } from '../llm/guarded-model-call';
import { conceptSourceTables, readConceptSources } from '../privacy/concept-source';
import { fieldNotesSourceTables, readFieldNotes, readNotesProvenance } from '../privacy/field-notes-source';
import { expeditionMyNotes } from '../privacy/my-notes-source';
import type { RecordingSettings } from '../privacy/policy';
import { modelSources, readSourceVisits } from '../privacy/sources';
import { readThreadMembers } from '../threads/model';

export const MAX_DIGEST_EXPEDITIONS = 12;
export const MAX_DIGEST_CONCEPTS = 20;
const FIELD_NOTES_CHARS = 2_000;
const MY_NOTES_CHARS = 1_200;
const LIVING_NOTE_CHARS = 2_500;

export function digestReader(db: TrailmapDb, range: { from: number; to: number }, getSettings: () => RecordingSettings,
  waiting?: SnapshotReader<boolean>,
) {
  return {
    tables: [db.expeditions, db.threads, ...conceptMapTables(db), ...fieldNotesSourceTables(db), ...conceptSourceTables(db), ...(waiting?.tables ?? [])],
    read: async (phase: 'initial' | 'current') => {
      const found = await readDigestInput(db, range, getSettings());
      const pending = phase === 'initial' && await waiting?.read(phase);
      if (!found) return;
      if (pending) return { skip: 'waiting' as const };
      return { ...found, audit: { ...found.sources, expeditionIds: found.expeditionIds } };
    },
  };
}

export type DigestInput = {
  /** The JSON the model receives: field notes, living notes (and My notes when allowed). Never Page text. */
  input: string;
  /** What each ref in the request stands for. Anything the model returns that is not here is dropped. */
  refs: { expeditions: ReadonlyMap<string, string>; threads: ReadonlyMap<string, string>; concepts: ReadonlyMap<string, string> };
  /** Request order, used when the model names nothing usable. */
  order: { expeditions: string[]; threads: string[]; concepts: string[] };
  sources: ModelSources;
  expeditionIds: string[];
};

/**
 * The material for one digest, read from the *current* database: Expeditions that closed in `[from, to)`, learning ones with
 * field notes whose every source may go to a model right now. `undefined` means there is nothing to send (no model call).
 */
export async function readDigestInput(db: TrailmapDb, range: { from: number; to: number }, settings: RecordingSettings): Promise<DigestInput | undefined> {
  if (settings.paused) return;
  const closed = await db.expeditions.where('endedAt').between(range.from, range.to, true, false).toArray();
  const candidates = closed.filter((e) => e.kind === 'learning')
    .sort((a, b) => b.endedAt! - a.endedAt! || a.id.localeCompare(b.id));
  const included: NonNullable<Awaited<ReturnType<typeof readFieldNotes>>>[] = [];
  for (const expedition of candidates) {
    if (included.length >= MAX_DIGEST_EXPEDITIONS) break;
    const found = await readFieldNotes(db, expedition, settings);
    if (found) included.push(found);
  }
  if (!included.length) return;
  const expeditionRef = new Map(included.map(({ expedition }, i) => [expedition.id, `e${i + 1}`]));

  // A thread is shown when one of the week's Expeditions belongs to it. Its title and living note were written from every
  // noted member, so all of those sources must be sendable too, or the thread is left out (its Expeditions stay in).
  const threadEntries: { id: string; ref: string; title: string; question: string | null; livingNote?: string; expeditions: string[] }[] = [];
  const threadSources: ModelSources[] = [];
  const threadIds = [...new Set(included.flatMap(({ expedition: { threadId } }) => threadId ? [threadId] : []))];
  for (const threadId of threadIds) {
    const thread = await db.threads.get(threadId);
    if (!thread) continue;
    const members = await readThreadMembers(db, threadId);
    const noted = new Set(thread.notedExpeditionIds ?? []);
    const contributors = members.filter((member, i) => i === 0 || noted.has(member.id));
    const sources = modelSources([], ...await Promise.all(contributors.map((member) => readNotesProvenance(db, member))));
    if (!sources.visitIds.length || !await readSourceVisits(db, sources, settings)) continue;
    threadSources.push(sources);
    threadEntries.push({
      id: thread.id, ref: `t${threadEntries.length + 1}`, title: cap(thread.title, 300), question: thread.question && cap(thread.question, 400),
      livingNote: thread.livingNote?.trim() ? cap(thread.livingNote.trim(), LIVING_NOTE_CHARS) : undefined,
      expeditions: included.filter(({ expedition }) => expedition.threadId === threadId).map(({ expedition }) => expeditionRef.get(expedition.id)!),
    });
  }

  // New concepts: first seen this week, learned/studied or only seen, and every piece of evidence behind them sendable.
  const conceptMap = await readConceptMap(db);
  const conceptEntries: { id: string; ref: string; name: string; strength: string }[] = [];
  const conceptSources: ModelSources[] = [];
  const conceptExpeditions = new Set<string>();
  const fresh = [...conceptMap.concepts, ...conceptMap.seen].filter(({ firstSeen }) => firstSeen >= range.from && firstSeen < range.to)
    .sort((a, b) => Number(b.strength === 'learned') - Number(a.strength === 'learned') || a.firstSeen - b.firstSeen || a.id.localeCompare(b.id));
  for (const concept of fresh) {
    if (conceptEntries.length >= MAX_DIGEST_CONCEPTS) break;
    const found = await readConceptSources(db, concept, settings);
    if (!found) continue;
    const { visitIds, canonicalUrls, expeditionIds } = found.provenance;
    conceptSources.push({ visitIds, canonicalUrls });
    for (const id of expeditionIds) conceptExpeditions.add(id);
    conceptEntries.push({ id: concept.id, ref: `c${conceptEntries.length + 1}`, name: cap(found.text.name, 200), strength: concept.strength });
  }

  const sources = modelSources([], ...included.map(({ source }) => source), ...threadSources, ...conceptSources);
  const input = JSON.stringify({
    week: { from: new Date(range.from).toISOString(), to: new Date(range.to).toISOString() },
    expeditions: included.map(({ expedition, text }) => {
      const myNotes = expeditionMyNotes(expedition, settings);
      return {
        ref: expeditionRef.get(expedition.id), title: cap(expedition.title, 300), question: expedition.drivingQuestion && cap(expedition.drivingQuestion, 400),
        fieldNotes: cap(text, FIELD_NOTES_CHARS), myNotes: myNotes ? cap(myNotes.text.trim(), MY_NOTES_CHARS) : undefined,
      };
    }),
    threads: threadEntries.map(({ id: _id, ...thread }) => thread),
    concepts: conceptEntries.map(({ id: _id, ...concept }) => concept),
  });
  return {
    input,
    refs: {
      expeditions: new Map([...expeditionRef].map(([id, ref]) => [ref, id])),
      threads: new Map(threadEntries.map(({ id, ref }) => [ref, id])),
      concepts: new Map(conceptEntries.map(({ id, ref }) => [ref, id])),
    },
    order: { expeditions: [...expeditionRef.keys()], threads: threadEntries.map(({ id }) => id), concepts: conceptEntries.map(({ id }) => id) },
    sources, expeditionIds: [...new Set([...expeditionRef.keys(), ...conceptExpeditions])].sort(),
  };
}
