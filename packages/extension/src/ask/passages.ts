import type { Expedition } from '@trailmap/shared';
import { conceptMapTables, readConceptMap } from '../concepts/map/data';
import type { TrailmapDb } from '../db/db';
import { cap } from '../enrichment/input';
import { conceptSourceTables, readConceptSources } from '../privacy/concept-source';
import { fieldNotesSourceTables, readFieldNotes } from '../privacy/field-notes-source';
import { myNotesSourceTables, readMyNotes, readStopNote } from '../privacy/my-notes-source';
import { pageSourceTables, readPageSource } from '../privacy/page-source';
import type { RecordingSettings } from '../privacy/policy';
import type { SourceProvenance } from '../privacy/sources';
import { webUrl } from '../ui/web-url';
import type { AskCitation } from './messages';

export const MAX_PASSAGES = 6;
const SENDABLE_PREFIXES = new Set(['page', 'field-notes', 'my-notes', 'manual-note', 'concept']);
const PASSAGE_BYTES = 3_000;
const CHUNK_CHARS = 600;
const STOPWORDS = new Set(('the and for are but not you all any can had her was one our out has have this that with from they been what when where which who whom whose why how ' +
  'does did doing about into over than then them these those there their would could should will shall your yours mine its it\'s is am be as at by do he if in me my no of on or so to up us we an a i').split(' '));

export type AskPassage = { ref: string; kind: 'page' | 'field notes' | 'my notes' | 'concept'; title: string; text: string; citation: AskCitation };
type Found = Omit<AskPassage, 'ref'> & SourceProvenance;
export type AskInput = { input: string; passages: AskPassage[]; visitIds: string[]; canonicalUrls: string[]; expeditionIds: string[] };

export function askReader(db: TrailmapDb, question: string, rankedIds: readonly string[], getSettings: () => RecordingSettings) {
  return {
    tables: [db.expeditions, ...conceptMapTables(db), ...pageSourceTables(db), ...fieldNotesSourceTables(db), ...myNotesSourceTables(db), ...conceptSourceTables(db)],
    read: async () => {
      const found = await readAskInput(db, question, rankedIds, getSettings());
      if (!found) return;
      const { visitIds, canonicalUrls, expeditionIds } = found;
      return { ...found, audit: { visitIds, canonicalUrls, expeditionIds } };
    },
  };
}

const stem = (word: string) => word.replace(/(ing|ed|es|s)$/, '');
export function significantTerms(question: string): string[] {
  const words = question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words.filter((word) => word.length > 2 && !STOPWORDS.has(word)).map(stem).filter((word) => word.length > 1))];
}

/** The chunks of `text` that share the most terms with the question, in their original order. */
function excerpt(text: string, terms: string[], bytes = PASSAGE_BYTES): string {
  const chunks = text.replace(/\r/g, '').split(/\n\s*\n|\n/).flatMap((block) => {
    const pieces: string[] = [];
    for (let at = 0; at < block.length; at += CHUNK_CHARS) pieces.push(block.slice(at, at + CHUNK_CHARS));
    return pieces;
  }).map((chunk) => chunk.trim()).filter(Boolean);
  const scored = chunks.map((chunk, index) => {
    const folded = chunk.toLowerCase();
    return { chunk, index, score: terms.filter((term) => folded.includes(term)).length };
  });
  const chosen: typeof scored = [];
  let used = 0;
  for (const item of [...scored].sort((a, b) => b.score - a.score || a.index - b.index)) {
    if (!item.score && chosen.length) break;
    if (used + item.chunk.length > bytes && chosen.length) continue;
    chosen.push(item);
    used += item.chunk.length;
  }
  return cap(chosen.sort((a, b) => a.index - b.index).map(({ chunk }) => chunk).join('\n'), bytes);
}

const mentions = (terms: string[], ...texts: string[]) => {
  const folded = texts.join('\n').toLowerCase();
  return terms.some((term) => folded.includes(term));
};
const expeditionCitation = (expedition: Expedition): AskCitation =>
  ({ kind: 'expedition', id: expedition.id, title: expedition.title, href: `/expedition.html?${new URLSearchParams({ id: expedition.id })}` });

/**
 * Reads one ranked search document from the *current* database and returns it only if it may go to a model right now.
 * The ranking index is just a ranking: nothing here comes from it, so content forgotten, skipped or paused since it was
 * indexed is never read.
 */
async function readPassage(db: TrailmapDb, id: string, settings: RecordingSettings, terms: string[]): Promise<Found | undefined> {
  const [prefix, ...rest] = id.split(':');
  const key = rest.join(':');
  if (prefix === 'page') {
    const found = await readPageSource(db, key, settings);
    if (!found) return;
    const { visit, page, provenance } = found;
    const expedition = visit.aiConversation && visit.expeditionId ? await db.expeditions.get(visit.expeditionId) : undefined;
    const web = webUrl(page.canonicalUrl);
    const title = visit.title || web?.hostname || 'Conversation';
    const text = excerpt(found.text, terms);
    if (!mentions(terms, title, text)) return;
    // A Page passage's audit scope is its capture, not every Visit in the cited Expedition.
    return { kind: 'page', title, text, ...provenance,
      expeditionIds: [], citation: visit.aiConversation
        ? (expedition ? expeditionCitation(expedition) : { kind: 'page', id: page.canonicalUrl, title }) // A conversation has no address to link.
        : { kind: 'page', id: page.canonicalUrl, title, href: web?.href } };
  }
  if (prefix === 'field-notes' || prefix === 'my-notes') {
    const found = prefix === 'field-notes' ? await readFieldNotes(db, key, settings) : await readMyNotes(db, key, settings);
    if (!found) return;
    const { expedition, provenance } = found;
    const text = excerpt(found.text, terms);
    if (!mentions(terms, expedition.title, text)) return;
    return { kind: prefix === 'field-notes' ? 'field notes' : 'my notes', title: expedition.title, text,
      citation: expeditionCitation(expedition), ...provenance };
  }
  if (prefix === 'manual-note') {
    const found = await readStopNote(db, key, settings);
    if (!found) return;
    const { visit, expedition, provenance } = found;
    const title = expedition?.title ?? visit.title;
    const text = excerpt(found.text, terms);
    if (!mentions(terms, title, text)) return;
    return { kind: 'my notes', title, text, ...provenance,
      citation: expedition ? expeditionCitation(expedition) : { kind: 'page', id: visit.canonicalUrl, title, href: webUrl(visit.canonicalUrl)?.href } };
  }
  if (prefix === 'concept') {
    const concept = (await readConceptMap(db)).concepts.find(({ id }) => id === key);
    if (!concept || !mentions(terms, concept.name, concept.gloss, ...concept.aliases)) return;
    const found = await readConceptSources(db, concept, settings);
    if (!found) return;
    const { anchor, text: { name, gloss }, provenance } = found;
    const citation: AskCitation = anchor.kind === 'expedition' ? expeditionCitation(anchor.expedition)
      : { kind: 'page', id: anchor.visit.canonicalUrl, title: anchor.visit.title, href: webUrl(anchor.visit.canonicalUrl)?.href };
    return { kind: 'concept', title: name, text: cap(`${name}: ${gloss}`, 800), citation, ...provenance };
  }
}

/**
 * The one model request for a question: up to `MAX_PASSAGES` passages, taken in ranked order from the current database,
 * each one allowed to go to a model now and sharing a word with the question. `undefined` means there is nothing to send.
 */
export async function readAskInput(db: TrailmapDb, question: string, rankedIds: readonly string[], settings: RecordingSettings): Promise<AskInput | undefined> {
  const terms = significantTerms(question);
  if (!terms.length || settings.paused) return;
  const found: Found[] = [];
  const seen = new Set<string>();
  for (const id of rankedIds) {
    if (found.length >= MAX_PASSAGES) break;
    // Not awaited: a gap with no database request would let the transaction commit under the next read.
    if (!SENDABLE_PREFIXES.has(id.slice(0, id.indexOf(':')))) continue;
    const passage = await readPassage(db, id, settings, terms);
    if (!passage) continue;
    const identity = `${passage.kind}:${passage.citation.kind}:${passage.citation.id}:${passage.text}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    found.push(passage);
  }
  if (!found.length) return;
  const passages = found.map(({ visitIds: _v, canonicalUrls: _u, expeditionIds: _e, ...passage }, index): AskPassage => ({ ref: `p${index + 1}`, ...passage }));
  const union = (key: 'visitIds' | 'canonicalUrls' | 'expeditionIds') => [...new Set(found.flatMap((passage) => passage[key]))].sort();
  return {
    input: JSON.stringify({ question: cap(question, 1_200), passages: passages.map(({ ref, kind, title, text }) => ({ ref, kind, title: cap(title, 400), text })) }),
    passages, visitIds: union('visitIds'), canonicalUrls: union('canonicalUrls'), expeditionIds: union('expeditionIds'),
  };
}

