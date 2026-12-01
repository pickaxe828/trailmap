import { z } from 'zod';

export const LEARNING_PREFERENCES = 'trailmap.learningPreferences';
const type = z.literal(LEARNING_PREFERENCES);
export const LearningPreferencesRequest = z.discriminatedUnion('action', [
  z.object({ type, action: z.literal('set-enabled'), enabled: z.boolean() }),
  z.object({ type, action: z.literal('remove'), id: z.string().min(1) }),
  z.object({ type, action: z.literal('restore'), id: z.string().min(1) }),
  z.object({ type, action: z.literal('reset') }),
]);
export type LearningPreferenceChange = Omit<Extract<z.infer<typeof LearningPreferencesRequest>, { action: 'set-enabled' }>, 'type'> |
  { action: 'remove' | 'restore'; id: string } | { action: 'reset' };