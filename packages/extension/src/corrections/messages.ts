import { z } from 'zod';

export const AI_MODE_WAITING = 'ai-mode-waiting';

export const CORRECTION_MESSAGE = 'trailmap.correction';
export const MY_NOTES_LIMIT = 100_000;
export const PAGE_NOTE_LIMIT = 20_000;

const type = z.literal(CORRECTION_MESSAGE);
const id = z.string().min(1);
const sessionId = id.max(64);
export const CorrectionRequest = z.discriminatedUnion('action', [
  z.object({ type, action: z.literal('current-visit'), tabId: z.number().refine(Number.isInteger) }),
  z.object({ type, action: z.literal('star'), visitId: id, starred: z.boolean() }),
  z.object({ type, action: z.literal('note'), nodeId: id, text: z.string().max(PAGE_NOTE_LIMIT), sessionId: sessionId.optional() }),
  z.object({ type, action: z.literal('split'), visitId: id }),
  z.object({ type, action: z.literal('ignore-site'), visitId: id }),
  z.object({ type, action: z.literal('rename'), expeditionId: id, title: z.string() }),
  z.object({ type, action: z.literal('my-notes'), expeditionId: id, text: z.string().max(MY_NOTES_LIMIT),
    edit: z.object({ sessionId, visitId: id }).optional() }),
  z.object({ type, action: z.literal('merge'), intoId: id, fromId: id }),
  z.object({ type, action: z.literal('move'), visitId: id, toExpeditionId: id }),
  z.object({ type, action: z.literal('forget-page'), canonicalUrl: id }),
  z.object({ type, action: z.literal('forget-expedition'), expeditionId: id }),
  z.object({ type, action: z.literal('forget-site'), host: id }),
]);
export type CorrectionRequest = z.infer<typeof CorrectionRequest>;
