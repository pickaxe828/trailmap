import type { TrailmapDb } from '../db/db';
import type { PageRouter } from '../page-messages/router';
import { pageRequests } from '../page-messages/routes';
import type { RecordingSettings } from '../privacy/policy';
import { requestRecentDigest, startDigestSchedule, type DigestClock, type DigestLedger } from './schedule';
import { localTimeZone } from './week';

const LEDGER_KEY = 'trailmap.digest.lastWeek';

const ledger: DigestLedger = {
  read: async () => {
    const value = (await chrome.storage.local.get(LEDGER_KEY))[LEDGER_KEY];
    return typeof value === 'string' ? value : undefined;
  },
  write: (key) => chrome.storage.local.set({ [LEDGER_KEY]: key }),
};

/** Every Monday (local time) the previous week's digest is queued; the Expeditions page can also request for the last 7 days. */
export function startDigests(router: PageRouter, db: TrailmapDb, ready: Promise<unknown>, getSettings: () => RecordingSettings) {
  const clock: DigestClock = { now: Date.now, zone: localTimeZone };
  startDigestSchedule(db, ready, ledger, clock, chrome.alarms);
  router.register(pageRequests.digest, {
    ready: () => ready,
    handle: () => requestRecentDigest(db, getSettings, clock),
    onError: () => ({ status: 'nothing' }),
  });
}
