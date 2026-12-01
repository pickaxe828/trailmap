import type { TrailmapDb } from '../db/db';
import type { PageRouter } from '../page-messages/router';
import { pageRequests } from '../page-messages/routes';
import type { RecordingSettings } from '../privacy/policy';
import { scheduleLearningPreferences } from './schedule';
import { changeLearningPreferences } from './state';

const ALARM = 'trailmap.learningPreferences';

export function startLearningPreferences(router: PageRouter, db: TrailmapDb, ready: Promise<void>, getSettings: () => RecordingSettings) {
  const tick = () => { void ready.then(() => scheduleLearningPreferences(db, getSettings(), Date.now())).catch(() => {}); };
  router.register(pageRequests.learningPreferences, {
    ready: () => ready,
    async handle(change) {
      const changed = await changeLearningPreferences(db, change);
      if (changed && change.action !== 'reset') tick();
      return changed;
    },
    onError: () => false,
  });
  chrome.alarms.onAlarm.addListener(({ name }) => { if (name === ALARM) tick(); });
  void chrome.alarms.create(ALARM, { periodInMinutes: 60 });
  tick();
}
