import { ASK_MESSAGE, AskRequest } from '../ask/messages';
import { OPEN_AI_CITATION, OpenAiCitation } from '../capture/citation-messages';
import { COMPANION_RELAY, CompanionRelayRequest } from '../companion/relay';
import { COMPANION_RECONNECT_MESSAGE, CompanionReconnectRequest } from '../companion/status';
import { CORRECTION_MESSAGE, CorrectionRequest } from '../corrections/messages';
import { DIGEST_MESSAGE, DigestRequest } from '../digest/messages';
import { RETRY_MODEL_JOBS, RetryModelJobsRequest } from '../jobs/messages';
import { EXPEDITIONS_CORRECTION, expeditionsMessage } from '../expeditions/messages';
import { LEARNING_PREFERENCES, LearningPreferencesRequest } from '../learning-preferences/messages';
import { SUMMARIZE_PAGE, SummarizePageRequest } from '../llm/page-summary';
import { RECORDING_MESSAGE, RecordingRequest } from '../privacy/messages';
import { REVIEW_QUESTIONS_MESSAGE, ReviewQuestionsRequest } from '../review/messages';
import { SEARCH_MESSAGE, SearchRequest } from '../search/messages';
import { THREAD_CORRECTION, ThreadCorrectionRequest } from '../threads/messages';
import { WRAP_UP_MESSAGE, WrapUpRequest } from '../wrapup/messages';
import { definePageRequest } from './router';

const panel = 'sidepanel.html';
const settings = 'settings.html';
const onboarding = 'onboarding.html';
const expeditions = 'expeditions.html';
const expedition = 'expedition.html';
const exactPanel = { exact: panel } as const;
const setupPages = [panel, settings, onboarding] as const;

/** The worker's one-shot page request allowlist. Schemas and handlers belong to the features. */
export const pageRequests = {
  ask: definePageRequest({ type: ASK_MESSAGE, schema: AskRequest, pages: [expeditions] }),
  digest: definePageRequest({ type: DIGEST_MESSAGE, schema: DigestRequest, pages: [expeditions] }),
  review: definePageRequest({ type: REVIEW_QUESTIONS_MESSAGE, schema: ReviewQuestionsRequest, pages: ['review.html'] }),
  search: definePageRequest({ type: SEARCH_MESSAGE, schema: SearchRequest, pages: [expeditions] }),
  learningPreferences: definePageRequest({ type: LEARNING_PREFERENCES, schema: LearningPreferencesRequest, pages: [settings] }),
  jobs: definePageRequest({ type: RETRY_MODEL_JOBS, schema: RetryModelJobsRequest, pages: [settings], allowMissingFrame: true }),
  corrections: definePageRequest({
    type: CORRECTION_MESSAGE, schema: CorrectionRequest, pages: [exactPanel, expedition], allowMissingFrame: true,
    authorize: ({ action }, page) => page === panel || ['rename', 'merge', 'move', 'my-notes'].includes(action),
  }),
  expeditions: definePageRequest({
    type: EXPEDITIONS_CORRECTION, schema: expeditionsMessage, pages: [expeditions, expedition], allowMissingFrame: true,
    authorize: ({ input }, page) => page === expeditions || input.action === 'classify' || input.action === 'undo',
  }),
  privacy: definePageRequest({
    type: RECORDING_MESSAGE, schema: RecordingRequest, pages: setupPages, allowMissingFrame: true,
    authorize(input, page) {
      switch (input.action) {
        case 'set-pause': return true;
        case 'status': return page === panel || input.tabId === undefined;
        case 'set-site': return page === panel;
        case 'edit-skip-list':
        case 'set-expedition-threshold':
        case 'set-use-my-notes':
        case 'set-chat-capture':
        case 'set-reddit-threads': return page !== panel;
      }
    },
  }),
  threads: definePageRequest({
    type: THREAD_CORRECTION, schema: ThreadCorrectionRequest, pages: [expeditions, 'thread.html'], allowMissingFrame: true,
  }),
  summary: definePageRequest({ type: SUMMARIZE_PAGE, schema: SummarizePageRequest, pages: [exactPanel], allowMissingFrame: true }),
  wrapUp: definePageRequest({ type: WRAP_UP_MESSAGE, schema: WrapUpRequest, pages: [exactPanel], allowMissingFrame: true }),
  citation: definePageRequest({ type: OPEN_AI_CITATION, schema: OpenAiCitation, pages: [expedition] }),
  reconnect: definePageRequest({
    type: COMPANION_RECONNECT_MESSAGE, schema: CompanionReconnectRequest, pages: setupPages, allowMissingFrame: true,
  }),
  relay: definePageRequest({
    type: COMPANION_RELAY, schema: CompanionRelayRequest, pages: setupPages, allowMissingFrame: true,
    authorize: ({ request }, page) => page !== panel || ![
      'google.signIn', 'google.status', 'google.projects', 'google.setProject', 'google.signOut',
      'keys.set', 'keys.status', 'keys.delete', 'vault.setFolder',
    ].includes(request.type),
  }),
};
