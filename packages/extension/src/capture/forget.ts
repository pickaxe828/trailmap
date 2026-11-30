import type { ModelSources } from '@trailmap/shared';
import type { TrailmapDb } from '../db/db';
import type { ForgetIntent } from '../corrections/forget-intent';
import type { ForgetRule } from '../corrections/forget-rule';
import { chatConversationOptedIn, isDefaultDenied, siteKey } from '../privacy/policy';

function selection(intent: Exclude<ForgetIntent, { kind: 'delete-everything' }>) {
  const never = () => false;
  switch (intent.kind) {
    case 'forget-page': return { readVisits: (db: TrailmapDb) => db.visits.where('canonicalUrl').equals(intent.canonicalUrl).toArray(), matchesUrl: never };
    case 'forget-expedition': return { readVisits: (db: TrailmapDb) => db.visits.where('expeditionId').equals(intent.expeditionId).toArray(), matchesUrl: never };
    case 'forget-visits': return { readVisits: (db: TrailmapDb) => db.visits.bulkGet([...intent.visitIds]).then((visits) => visits.filter((v) => v !== undefined)), matchesUrl: never };
    case 'skip-site':
    case 'forget-site': {
      const matchesUrl = (url: string | undefined) => {
        const host = siteKey(url);
        return !!host && (host === intent.host || host.endsWith(`.${intent.host}`));
      };
      return { matchesUrl, readVisits: (db: TrailmapDb) => db.visits.filter(({ url, canonicalUrl }) => matchesUrl(url) || matchesUrl(canonicalUrl)).toArray() };
    }
    case 'purge-denied':
    case 'chat-opt-out':
    case 'reddit-opt-out': {
      const matchesUrl = (url: string | undefined) => !!url && isDefaultDenied(url, intent.policy) && !chatConversationOptedIn(url, intent.policy);
      return { matchesUrl, policyPurge: true,
        readVisits: (db: TrailmapDb) => db.visits.filter(({ url, canonicalUrl, privacyBlocked }) =>
          !!privacyBlocked || matchesUrl(url) || matchesUrl(canonicalUrl)).toArray() };
    }
  }
}

export async function readForgottenCapture(db: TrailmapDb, intent: Exclude<ForgetIntent, { kind: 'delete-everything' }>, explicitExpeditions: readonly string[]) {
  const { readVisits, matchesUrl, policyPurge } = selection(intent);
  // The conversation follows its opening search into Forget. A synthetic opening Query belongs to the conversation.
  const linked = new Map((await readVisits(db)).map((visit) => [visit.id, visit]));
  const parentIds = [...linked.values()].flatMap((visit) => visit.aiConversation && visit.parentVisitId ? [visit.parentVisitId] : []);
  for (const parent of await db.visits.bulkGet(parentIds)) {
    if (parent?.aiOpeningQuery) linked.set(parent.id, parent);
  }
  const children = await db.visits.where('parentVisitId').anyOf([...linked.keys()]).filter((visit) => !!visit.aiConversation).toArray();
  for (const child of children) linked.set(child.id, child);
  const visits = [...linked.values()];
  const visitIds = new Set(linked.keys());
  // Pre-provenance records can identify protected Pages independently of their Visits.
  if (policyPurge && !visits.length && !await db.pages.filter(({ canonicalUrl, sourceUrl, enrichmentSourceUrl }) =>
    [canonicalUrl, sourceUrl, enrichmentSourceUrl].some(matchesUrl)).first()) return;

  const queryIds = new Set([
    ...await db.queries.where('visitId').anyOf([...visitIds]).primaryKeys(),
    ...await db.queries.where('expeditionId').anyOf(explicitExpeditions).primaryKeys(),
  ]);
  const candidateUrls = new Set(visits.map((v) => v.canonicalUrl));
  const removedUrls = new Set(intent.kind === 'forget-page' ? [intent.canonicalUrl] : []);
  for (const url of candidateUrls) {
    if (!await db.visits.where('canonicalUrl').equals(url).filter(({ id }) => !visitIds.has(id)).first()) removedUrls.add(url);
  }
  const pages = await db.pages.toArray();
  for (const page of pages) {
    // A canonical alias is not a substitute for the actual capture.
    if (matchesUrl(page.canonicalUrl) || matchesUrl(page.sourceUrl) ||
      (page.sourceVisitId ? visitIds.has(page.sourceVisitId) : candidateUrls.has(page.canonicalUrl))) {
      removedUrls.add(page.canonicalUrl);
    }
  }
  const invalidatedUrls = new Set<string>();
  const sourceUrlRemoved = (url: string) => removedUrls.has(url) || invalidatedUrls.has(url) || matchesUrl(url);
  const sourceRemoved = (source?: Pick<ModelSources, 'visitIds' | 'canonicalUrls'>) => !!source &&
    (source.visitIds.some((id) => visitIds.has(id)) || source.canonicalUrls.some(sourceUrlRemoved));
  // Preserve the existing single pass in Page order: already-invalidated enrichments count as removed sources.
  for (const page of pages) {
    if (removedUrls.has(page.canonicalUrl)) continue;
    if ((page.enrichmentVisitId && visitIds.has(page.enrichmentVisitId)) ||
      (page.enrichmentSourceVisitId && visitIds.has(page.enrichmentSourceVisitId)) ||
      matchesUrl(page.enrichmentSourceUrl) || sourceRemoved(page.enrichmentSources)) invalidatedUrls.add(page.canonicalUrl);
  }
  return { visits, visitIds, queryIds, candidateUrls, removedUrls, invalidatedUrls, matchesUrl, sourceUrlRemoved, sourceRemoved };
}

export type ForgottenCapture = NonNullable<Awaited<ReturnType<typeof readForgottenCapture>>>;

export const captureForgetRule: ForgetRule = {
  tables: (db) => [db.visits, db.queries, db.pages, db.highlights],
  async apply(db, { capture }, { counts }) {
    const { visitIds, queryIds, removedUrls, invalidatedUrls, candidateUrls, matchesUrl } = capture;
    await db.queries.bulkDelete([...queryIds]);
    await db.visits.bulkDelete([...visitIds]);
    for (const url of invalidatedUrls) {
      await db.pages.update(url, {
        enrichedAt: null, summary: null, takeaways: [], pageKind: null, answersQuestion: undefined,
        enrichmentVisitId: undefined, enrichmentSourceVisitId: undefined, enrichmentSourceUrl: undefined, enrichmentSources: undefined,
        conceptMentions: undefined, relationMentions: undefined,
      });
    }
    const highlights = new Set([
      ...await db.highlights.where('visitId').anyOf([...visitIds]).primaryKeys(),
      // Allowed alias Highlights belong to their own Visits, not to the removed text capture.
      ...await db.highlights.where('canonicalUrl').anyOf([...removedUrls].filter((url) =>
        !candidateUrls.has(url) || matchesUrl(url))).primaryKeys(),
    ]);
    await db.highlights.bulkDelete([...highlights]);
    counts.pages = await db.pages.where('canonicalUrl').anyOf([...removedUrls]).delete();
    counts.highlights = highlights.size;
    // A surviving Visit cannot keep a pointer to a forgotten source.
    await db.visits.where('parentVisitId').anyOf([...visitIds]).modify({ parentVisitId: null });
  },
};
