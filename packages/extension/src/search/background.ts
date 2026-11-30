import type { TrailmapDb } from '../db/db';
import { getEmbedder } from '../embeddings/background';
import type { PageRouter } from '../page-messages/router';
import { pageRequests } from '../page-messages/routes';
import { observeSearchCorpus } from './corpus';
import { SearchIndex } from './index';
import { MAX_SEARCH_QUERY, type SearchReply } from './messages';
import { createOmnibox } from './omnibox';

const JOURNAL_LIMIT = 60;
const SUGGESTION_LIMIT = 5;

export function startSearch(router: PageRouter, db: TrailmapDb) {
  const index = new SearchIndex(getEmbedder());
  let ready: Promise<void> | undefined;
  function prepare() {
    ready ??= new Promise<void>((resolve, reject) => {
      observeSearchCorpus(db).subscribe({
        next: (documents) => { index.update(documents); resolve(); },
        error: (error) => { index.update([]); ready = undefined; reject(error); },
      });
    });
    return ready;
  }

  const origin = chrome.runtime.getURL('/');
  router.register(pageRequests.search, {
    ready: prepare,
    async handle({ query, hybrid }): Promise<SearchReply> {
      const text = query.trim();
      const results = hybrid ? await index.search(text, JOURNAL_LIMIT, 10_000) : index.keyword(text, JOURNAL_LIMIT);
      return { results };
    },
    onError: (): SearchReply => ({ error: true }),
  });

  const omnibox = createOmnibox(async (query) => {
    await prepare();
    return index.search(query.slice(0, MAX_SEARCH_QUERY), SUGGESTION_LIMIT, 650);
  }, (id) => index.href(id), async (href, disposition) => {
    const url = new URL(href, origin).href;
    if (disposition === 'currentTab') await chrome.tabs.update({ url });
    else await chrome.tabs.create({ url, active: disposition === 'newForegroundTab' });
  });
  chrome.omnibox.setDefaultSuggestion({ description: 'Search Trailmap: <match>%s</match> (start with ? to ask a question)' });
  chrome.omnibox.onInputChanged.addListener((text, suggest) => { void omnibox.changed(text, suggest).catch(() => {}); });
  chrome.omnibox.onInputCancelled.addListener(omnibox.cancel);
  chrome.omnibox.onInputEntered.addListener((text, disposition) => { void omnibox.entered(text, disposition).catch(() => {}); });
  return {
    /** Ids in ranked order, for Ask. Only a ranking: Ask reads what it sends from the database. */
    async rank(question: string, limit: number, budgetMs: number) {
      await prepare();
      return (await index.search(question.slice(0, MAX_SEARCH_QUERY), limit, budgetMs)).map(({ id }) => id);
    },
  };
}
