import type { VisitRecorder } from '../capture/recorder';
import type { TrailmapDb } from '../db/db';
import { createExpeditionsCorrections } from '../expeditions/corrections';
import { scheduleLearningPreferences } from '../learning-preferences/schedule';
import type { PageRouter } from '../page-messages/router';
import { pageRequests } from '../page-messages/routes';
import type { RecordingSettings } from '../privacy/policy';
import { createCorrections } from './corrections';
import { createCorrectionService } from './service';

export function startCorrections(
  router: PageRouter,
  db: TrailmapDb,
  recorder: VisitRecorder,
  privacy: { getSettings(): RecordingSettings; setSiteSkipped(host: string, skip: boolean): Promise<void> },
) {
  const options = { db, now: Date.now, newId: () => crypto.randomUUID() };
  const service = createCorrectionService({ db, corrections: createCorrections(options), recorder, privacy,
    isIncognitoTab: async (tabId) => (await chrome.tabs.get(tabId)).incognito });
  const organise = createExpeditionsCorrections(options);
  router.register(pageRequests.corrections, { handle: service.handle, onError: () => false });
  router.register(pageRequests.expeditions, {
    async handle({ input }) {
      const saved = await organise(input);
      if (saved && (input.action === 'classify' || input.action === 'undo' || input.action === 'merge' ||
        (input.action === 'dismiss' && input.target.kind === 'expedition' && input.suggestion !== 'thread') || (input.action === 'accept' && input.target.kind === 'relabel'))) {
        void scheduleLearningPreferences(db, privacy.getSettings(), Date.now()).catch(() => {});
      }
      return saved;
    },
    onError: () => null,
  });
}
