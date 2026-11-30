import type { TrailmapDb } from '../db/db';
import type { PageRouter } from '../page-messages/router';
import { pageRequests } from '../page-messages/routes';
import { createThreadCorrections } from './corrections';

export function startThreadCorrections(router: PageRouter, db: TrailmapDb) {
  const correct = createThreadCorrections({ db, now: Date.now, newId: () => crypto.randomUUID() });
  router.register(pageRequests.threads, { handle: correct, onError: () => null });
}
