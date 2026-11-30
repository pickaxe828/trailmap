import { cap } from '../enrichment/input';
import type { readMyNotes } from '../privacy/my-notes-source';

const NOTE_BYTES = 6_000;

/** Send only the user's Markdown. Keep ref n0 for the model response schema. */
export function buildNotesInput(source: NonNullable<Awaited<ReturnType<typeof readMyNotes>>>) {
  const input = JSON.stringify({ notes: [{ ref: 'n0', text: cap(source.text.trim(), NOTE_BYTES) }] });
  return { input, provenance: source.provenance };
}
