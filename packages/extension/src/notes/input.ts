import type { ModelSources } from '@trailmap/shared';
import { cap } from '../enrichment/input';
import { allowsMyNotes, collectMyNotes, expeditionMyNotes, stopNote, type NotesSources } from '../privacy/my-notes-source';
import type { RecordingSettings } from '../privacy/policy';
import { modelSources } from '../privacy/sources';

const MAX_STOP_NOTES = 40;
const NOTE_BYTES = 6_000;

const hash = (text: string) => {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

/**
 * The `notes_enrichment` request (PLAN §4.5a). The user's own text only: no Page text. It exists only when the
 * "Use my notes" setting is on and recording is not paused; notes on a skipped or private stop never leave.
 */
export function buildNotesInput(sources: NotesSources, settings: RecordingSettings) {
  if (!allowsMyNotes(settings)) return;
  const mine = expeditionMyNotes(sources.expedition, settings);
  const { stops } = collectMyNotes(sources);
  const entries: { ref: string; anchorId: string; text: string; provenance: ModelSources }[] = [];
  if (mine) entries.push({ ref: 'n0', anchorId: mine.expedition.id, text: cap(mine.text.trim(), NOTE_BYTES), provenance: mine.provenance });
  for (const { visit, text } of stops) {
    if (entries.length > MAX_STOP_NOTES) break;
    const found = stopNote(visit, text, settings);
    if (found) entries.push({ ref: `n${entries.length + (mine ? 0 : 1)}`, anchorId: visit.id, text: cap(found.text, NOTE_BYTES), provenance: found.provenance });
  }
  if (!entries.length) return;
  const input = JSON.stringify({ notes: entries.map(({ ref, text }) => ({ ref, text })) });
  return {
    input,
    digest: hash(input),
    anchors: new Map(entries.map(({ ref, anchorId }) => [ref, anchorId])),
    provenance: modelSources([], ...entries.map(({ provenance }) => provenance)),
  };
}

/** Anything written, whether or not it can be sent. A change here is what reruns the model task. */
export const hasMyNotes = (sources: NotesSources) => {
  const { mine, stops } = collectMyNotes(sources);
  return !!mine || stops.length > 0;
};
