import { z } from 'zod';

export const OPEN_AI_CITATION = 'trailmap.openAiCitation';
export const OpenAiCitation = z.object({
  type: z.literal(OPEN_AI_CITATION),
  visitId: z.string(),
  url: z.string().refine((url) => {
    const destination = URL.parse(url);
    return !!destination && /^https?:$/.test(destination.protocol) && !destination.username && !destination.password;
  }),
  background: z.boolean().optional(),
});
export type OpenAiCitation = z.infer<typeof OpenAiCitation>;
