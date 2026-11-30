import type { TrailmapDb } from '../db/db';
import { CompanionRequestError } from '../companion/client';
import type { PageRouter } from '../page-messages/router';
import { pageRequests } from '../page-messages/routes';
import type { RecordingSettings } from '../privacy/policy';
import { ask } from './ask';
import type { AskReply } from './messages';

const CANDIDATES = 60;
const SEMANTIC_BUDGET_MS = 10_000;

/** `rankIds` is the local search index's ranking; `ready` waits for privacy settings. */
export function startAsk(router: PageRouter, db: TrailmapDb, ready: Promise<unknown>, getSettings: () => RecordingSettings, rankIds: (question: string, limit: number, budgetMs: number) => Promise<string[]>) {
  router.register(pageRequests.ask, {
    ready: () => ready,
    handle: ({ question }) => ask({ db, getSettings, rank: (query) => rankIds(query, CANDIDATES, SEMANTIC_BUDGET_MS) }, question),
    onError: (error): AskReply => ({ status: 'error', code: error instanceof CompanionRequestError ? error.code : 'internal',
      message: 'Trailmap could not answer that.' }),
  });
}
