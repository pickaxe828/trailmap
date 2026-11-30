import { z } from 'zod';
import type { SearchResult } from './index';

export const MAX_SEARCH_QUERY = 256;
export const SEARCH_MESSAGE = 'trailmap.search';
export const SearchRequest = z.object({ type: z.literal(SEARCH_MESSAGE), query: z.string().max(MAX_SEARCH_QUERY), hybrid: z.boolean() });
export type SearchReply = { results: SearchResult[] } | { error: true };

export async function searchJournal(query: string, hybrid: boolean): Promise<SearchResult[]> {
  const reply: SearchReply | undefined = await chrome.runtime.sendMessage({ type: SEARCH_MESSAGE, query, hybrid } satisfies z.input<typeof SearchRequest>);
  if (!reply || 'error' in reply) throw new Error('Local search unavailable');
  return reply.results;
}
