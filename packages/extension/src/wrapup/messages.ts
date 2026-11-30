import { z } from 'zod';

export const WRAP_UP_MESSAGE = 'trailmap.wrapUp';

/** Sent by the side panel's Wrap up button. */
export const WrapUpRequest = z.object({ type: z.literal(WRAP_UP_MESSAGE), expeditionId: z.string().min(1) });
export type WrapUpRequest = z.infer<typeof WrapUpRequest>;
