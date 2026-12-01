import { DismissedSuggestion, ExpeditionKind } from '@trailmap/shared';
import { z } from 'zod';
import type { OrganisationPlan } from './organise';

const id = z.string().min(1);
const ids = z.array(id).min(1);
const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), expeditionIds: ids }),
  z.object({ action: z.literal('add'), expeditionIds: ids, threadId: id }),
  z.object({ action: z.literal('merge'), intoId: id, fromIds: ids }),
  z.object({ action: z.literal('classify'), expeditionIds: ids, kind: ExpeditionKind }),
  z.object({ action: z.literal('accept'), expeditionId: id, target: DismissedSuggestion }),
  z.object({ action: z.literal('dismiss'), expeditionId: id, target: DismissedSuggestion, suggestion: z.enum(['merge', 'thread']).optional() }),
  z.object({ action: z.literal('undo'), correctionId: id }),
]);
export type ExpeditionsAction = z.infer<typeof actionSchema> | OrganisationPlan;
export const EXPEDITIONS_CORRECTION = 'trailmap.expeditionsCorrection';
export const expeditionsMessage = z.object({ type: z.literal(EXPEDITIONS_CORRECTION), input: actionSchema });

export async function correctExpeditions(input: ExpeditionsAction): Promise<string | null> {
  try {
    const result: unknown = await chrome.runtime.sendMessage({ type: EXPEDITIONS_CORRECTION, input });
    return typeof result === 'string' ? result : null;
  } catch { return null; }
}
