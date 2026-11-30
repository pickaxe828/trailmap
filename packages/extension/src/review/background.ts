import type { TrailmapDb } from '../db/db';
import type { PageRouter } from '../page-messages/router';
import { pageRequests } from '../page-messages/routes';
import type { RecordingSettings } from '../privacy/policy';
import type { ReviewQuestionsReply } from './messages';
import { writeReviewQuestions } from './questions';
import { readReviewSettings } from './settings';

/** Writes optional question cards when the Review page asks. Nothing runs on a schedule: with review off, nothing runs at all. */
export function startReview(router: PageRouter, db: TrailmapDb, ready: Promise<unknown>, getSettings: () => RecordingSettings) {
  router.register(pageRequests.review, {
    ready: () => ready,
    handle: ({ conceptIds }) => writeReviewQuestions({ db, getSettings, readReviewSettings }, conceptIds),
    onError: (): ReviewQuestionsReply => ({ status: 'error', code: 'internal' }),
  });
}
