import { expect, test } from 'bun:test';
import { z } from 'zod';
import { createPageRouter, type PageRequest } from './router';
import { pageRequests } from './routes';

const runtime = { id: 'trailmap', getURL: (page: string) => `chrome-extension://trailmap/${page.replace(/^\//, '')}` };
const panel = 'sidepanel.html';
const expedition = 'expedition.html';
const expeditions = 'expeditions.html';
const settings = 'settings.html';
const onboarding = 'onboarding.html';
const review = 'review.html';
const thread = 'thread.html';
const settingsPages = [settings, onboarding];
const pages = [panel, expedition, expeditions, settings, onboarding, review, thread, 'concepts.html'];

const message = (type: string, payload = {}) => ({ type, ...payload });
const correction = (action: string, payload: object) => message('trailmap.correction', { action, ...payload });
const organise = (action: string, payload: object) => message('trailmap.expeditionsCorrection', { input: { action, ...payload } });
const recording = (action: string, payload: object = {}) => message('trailmap.recording', { action, ...payload });
const relay = (type: string, payload = {}) => message('trailmap.companion.request', { request: { type, ...payload } });

type RouteCase = {
  route: keyof typeof pageRequests;
  input: unknown;
  // These columns describe pre-router admission. A denied companion operation could still reply with an error.
  id: 'own' | 'unchecked';
  frame: 'top' | 'unchecked';
  oldPages: readonly string[] | '*';
  url: 'suffix' | 'parsed' | 'exact' | 'mixed' | 'unchecked';
  newPages?: readonly string[];
};
const cases: RouteCase[] = [
  { route: 'learningPreferences', input: message('trailmap.learningPreferences', { action: 'reset' }), id: 'own', frame: 'top', oldPages: [settings], url: 'suffix' },
  { route: 'ask', input: message('trailmap.ask', { question: 'A question?' }), id: 'own', frame: 'top', oldPages: [expeditions], url: 'suffix' },
  { route: 'digest', input: message('trailmap.digest.generate'), id: 'own', frame: 'top', oldPages: [expeditions], url: 'suffix' },
  { route: 'review', input: message('trailmap.review.questions', { conceptIds: ['concept'] }), id: 'own', frame: 'top', oldPages: [review], url: 'suffix' },
  { route: 'search', input: message('trailmap.search', { query: 'term', hybrid: true }), id: 'own', frame: 'top', oldPages: [expeditions], url: 'suffix' },
  { route: 'jobs', input: message('trailmap.retryModelJobs', { kind: 'weekly_digest' }), id: 'own', frame: 'unchecked', oldPages: [settings], url: 'suffix' },
  ...[
    correction('current-visit', { tabId: 1 }), correction('star', { visitId: 'v', starred: true }),
    correction('split', { visitId: 'v' }), correction('ignore-site', { visitId: 'v' }), correction('forget-page', { canonicalUrl: 'https://example.org/' }),
    correction('forget-expedition', { expeditionId: 'e' }), correction('forget-site', { host: 'example.org' }),
  ].map((input): RouteCase => ({ route: 'corrections', input, id: 'unchecked', frame: 'unchecked', oldPages: [panel], url: 'exact' })),
  ...[
    correction('rename', { expeditionId: 'e', title: '' }), correction('my-notes', { expeditionId: 'e', text: '' }),
    correction('merge', { intoId: 'e', fromId: 'f' }), correction('move', { visitId: 'v', toExpeditionId: 'e' }),
  ].map((input): RouteCase => ({ route: 'corrections', input, id: 'unchecked', frame: 'unchecked', oldPages: [panel, expedition], url: 'mixed' })),
  ...[
    organise('start', { expeditionIds: ['e'] }), organise('add', { expeditionIds: ['e'], threadId: 't' }),
    organise('merge', { intoId: 'e', fromIds: ['f'] }), organise('accept', { expeditionId: 'e', target: { kind: 'thread', id: 't' } }),
    organise('dismiss', { expeditionId: 'e', target: { kind: 'thread', id: 't' } }),
    organise('accept', { expeditionId: 'e', target: { kind: 'relabel', id: 'learning' } }),
  ].map((input): RouteCase => ({ route: 'expeditions', input, id: 'unchecked', frame: 'unchecked', oldPages: [expeditions], url: 'parsed' })),
  ...[organise('classify', { expeditionIds: ['e'], kind: 'learning' }), organise('undo', { correctionId: 'c' })]
    .map((input): RouteCase => ({ route: 'expeditions', input, id: 'unchecked', frame: 'unchecked', oldPages: [expeditions, expedition], url: 'parsed' })),
  ...([
    [recording('status'), [panel, ...settingsPages]], [recording('set-pause', { paused: true }), [panel, ...settingsPages]],
    [recording('status', { tabId: 1 }), [panel]], [recording('set-site', { tabId: 1, host: 'example.org', skip: true }), [panel]],
    [recording('edit-skip-list', { site: 'example.org', skip: true }), settingsPages],
    [recording('set-expedition-threshold', { threshold: 'topicSwitchMinutes', minutes: 15 }), settingsPages],
    [recording('set-use-my-notes', { enabled: true }), settingsPages], [recording('set-chat-capture', { site: 'chatgpt', enabled: true }), settingsPages],
    [recording('set-reddit-threads', { enabled: true }), settingsPages],
  ] as const).map(([input, oldPages]): RouteCase => ({ route: 'privacy', input, id: 'own', frame: 'unchecked', oldPages, url: 'suffix' })),
  { route: 'threads', input: message('trailmap.threadCorrection', { action: 'done', threadId: 't' }), id: 'unchecked', frame: 'unchecked', oldPages: [expeditions, thread], url: 'parsed' },
  { route: 'summary', input: 'trailmap.summarizePage', id: 'own', frame: 'unchecked', oldPages: [panel], url: 'exact' },
  { route: 'wrapUp', input: message('trailmap.wrapUp', { expeditionId: 'e' }), id: 'unchecked', frame: 'unchecked', oldPages: [panel], url: 'exact' },
  { route: 'citation', input: message('trailmap.openAiCitation', { visitId: 'v', url: 'https://example.org/' }), id: 'unchecked', frame: 'top', oldPages: [expedition], url: 'suffix' },
  { route: 'reconnect', input: message('trailmap.companion.reconnect'), id: 'unchecked', frame: 'unchecked', oldPages: '*', url: 'unchecked', newPages: [panel, ...settingsPages] },
  { route: 'relay', input: relay('companion.hello'), id: 'own', frame: 'unchecked', oldPages: [panel, ...settingsPages], url: 'suffix' },
  { route: 'relay', input: relay('auth.status'), id: 'own', frame: 'unchecked', oldPages: [panel, ...settingsPages], url: 'suffix' },
  { route: 'relay', input: relay('keys.status', { provider: 'anthropic' }), id: 'own', frame: 'unchecked', oldPages: settingsPages, url: 'suffix' },
  { route: 'relay', input: relay('keys.set', { provider: 'anthropic', key: 'placeholder' }), id: 'own', frame: 'unchecked', oldPages: settingsPages, url: 'suffix' },
  { route: 'relay', input: relay('keys.delete', { provider: 'gemini' }), id: 'own', frame: 'unchecked', oldPages: settingsPages, url: 'suffix' },
  { route: 'relay', input: relay('google.status'), id: 'own', frame: 'unchecked', oldPages: settingsPages, url: 'suffix' },
  { route: 'relay', input: relay('google.signIn'), id: 'own', frame: 'unchecked', oldPages: settingsPages, url: 'suffix' },
  { route: 'relay', input: relay('google.projects'), id: 'own', frame: 'unchecked', oldPages: settingsPages, url: 'suffix' },
  { route: 'relay', input: relay('google.setProject', { projectId: 'my-project-1' }), id: 'own', frame: 'unchecked', oldPages: settingsPages, url: 'suffix' },
  { route: 'relay', input: relay('google.signOut'), id: 'own', frame: 'unchecked', oldPages: settingsPages, url: 'suffix' },
  { route: 'relay', input: relay('vault.setFolder'), id: 'own', frame: 'unchecked', oldPages: settingsPages, url: 'suffix' },
];

test('the sender matrix covers every page request', () => {
  expect(new Set<string>(cases.map(({ route }) => route))).toEqual(new Set(Object.keys(pageRequests)));
});

for (const [i, row] of cases.entries()) {
  test(`${row.route} sender policy (case ${i + 1}; was ${row.id}/${row.frame}/${row.url})`, async () => {
    const router = createPageRouter(runtime);
    router.register(pageRequests[row.route] as PageRequest<z.ZodType>, {
      handle: () => 'admitted', onError: () => 'error',
    });
    const receive = async (sender: Parameters<typeof router.receive>[1]) => {
      const { promise, resolve } = Promise.withResolvers<unknown>();
      const replies: unknown[] = [];
      if (router.receive(row.input, sender, (result) => { replies.push(result); resolve(result); }) === true) {
        await promise;
      }
      expect(replies.length).toBeLessThanOrEqual(1);
      return replies[0];
    };
    for (const page of pages) {
      const allowedPages = row.newPages ?? row.oldPages;
      const allowed = allowedPages === '*' || allowedPages.includes(page);
      const url = runtime.getURL(page);
      const sender = { id: runtime.id, frameId: 0, url };
      expect(await receive(sender), url).toBe(allowed ? 'admitted' : undefined);
      const withSuffix = allowed && row.url !== 'exact' && !(row.url === 'mixed' && page === panel);
      expect(await receive({ ...sender, url: `${url}?q=1#section` })).toBe(withSuffix ? 'admitted' : undefined);
      expect(await receive({ ...sender, id: 'other' })).toBeUndefined();
      expect(await receive({ ...sender, id: undefined })).toBeUndefined();
      expect(await receive({ ...sender, frameId: 1 })).toBeUndefined();
      expect(await receive({ ...sender, frameId: undefined })).toBe(allowed && row.frame === 'unchecked' ? 'admitted' : undefined);
      expect(await receive({ ...sender, url: `https://example.org/${page}` })).toBeUndefined();
      expect(await receive({ ...sender, url: `chrome-extension://other/${page}` })).toBeUndefined();
      expect(await receive({ ...sender, url: runtime.getURL(`other/../${page}`) })).toBeUndefined();
      expect(await receive({ ...sender, url: `${url}/other` })).toBeUndefined();
    }
    expect(await receive({ id: runtime.id, frameId: 0 })).toBeUndefined();
  });
}

test('legacy payload bounds and action fields reject malformed requests from allowed pages', () => {
  const router = createPageRouter(runtime);
  const malformed = [
    ['search', expeditions, message('trailmap.search', { query: 'q'.repeat(257), hybrid: true })],
    ['search', expeditions, message('trailmap.search', { query: 'q', hybrid: 1 })],
    ['review', review, message('trailmap.review.questions', { conceptIds: [1] })],
    ['jobs', settings, message('trailmap.retryModelJobs', { kind: 'concept_resolution' })],
    ['corrections', panel, correction('current-visit', { tabId: 1.5 })],
    ['corrections', panel, correction('my-notes', { expeditionId: 'e', text: '', edit: { sessionId: 'x'.repeat(65), visitId: 'v' } })],
    ['corrections', panel, correction('my-notes', { expeditionId: 'e', text: '', edit: { visitId: 'v' } })],
    ['expeditions', expeditions, organise('classify', { expeditionIds: [], kind: 'learning' })],
    ['privacy', settings, recording('set-expedition-threshold', { threshold: 'topicSwitchMinutes', minutes: 1441 })],
    ['privacy', settings, recording('set-chat-capture', { site: 'example.org', enabled: true })],
    ['threads', thread, message('trailmap.threadCorrection', { action: 'rename', threadId: 't', title: '   ' })],
    ['summary', panel, message('trailmap.summarizePage')],
    ['wrapUp', panel, message('trailmap.wrapUp', { expeditionId: '' })],
    ['citation', expedition, message('trailmap.openAiCitation', { visitId: 'v', url: 'file:///page.html' })],
    ['citation', expedition, message('trailmap.openAiCitation', { visitId: 'v', url: 'https://name@example.org/' })],
    ['reconnect', settings, 'trailmap.companion.reconnect'],
  ] as const;
  const unexpected = () => expect.unreachable();
  for (const route of new Set(malformed.map(([route]) => route))) {
    router.register(pageRequests[route] as PageRequest<z.ZodType>, { handle: unexpected, onError: unexpected });
  }
  for (const [route, page, input] of malformed) {
    expect(router.receive(input, { id: runtime.id, frameId: 0, url: runtime.getURL(page) }, unexpected), route).toBeUndefined();
  }
});

test('ignores unknown types and invalid payloads, then handles a valid request after readiness', async () => {
  const router = createPageRouter(runtime);
  const ready = Promise.withResolvers<void>();
  const calls: string[] = [];
  const replies: unknown[] = [];
  const replied = Promise.withResolvers<void>();
  const sender = { id: runtime.id, frameId: 0, url: runtime.getURL(expeditions) };
  router.register(pageRequests.ask, {
    ready: () => ready.promise,
    handle: ({ question }) => { calls.push(question); return 'answer'; },
    onError: () => 'failed',
  });
  const reply = (result: unknown) => { replies.push(result); replied.resolve(); };
  expect(router.receive(message('not-a-route'), sender, reply)).toBeUndefined();
  expect(router.receive(message('trailmap.ask', { question: 1 }), sender, reply)).toBeUndefined();
  expect(router.receive(message('trailmap.ask', { question: 'actual question' }), sender, reply)).toBe(true);
  expect(calls).toEqual([]);
  expect(replies).toEqual([]);
  ready.resolve();
  await replied.promise;
  expect(calls).toEqual(['actual question']);
  expect(replies).toEqual(['answer']);
});

test('rejected readiness, synchronous throws and rejected handlers each reply once', async () => {
  const fail = () => { throw new Error('private diagnostic'); };
  const reject = async () => fail();
  for (const [ready, handle] of [[reject, () => expect.unreachable()], [undefined, fail], [undefined, reject]] as const) {
    const router = createPageRouter(runtime);
    router.register(pageRequests.digest, { ready, handle, onError: () => 'failed' });
    const reply = Promise.withResolvers<void>();
    const replies: unknown[] = [];
    expect(router.receive(message('trailmap.digest.generate'), { id: runtime.id, frameId: 0, url: runtime.getURL(expeditions) },
      (result) => { replies.push(result); reply.resolve(); })).toBe(true);
    await reply.promise;
    expect(replies).toEqual(['failed']);
  }
});

test('the admitted companion relay can reject invalid requests without invoking its handler', () => {
  const router = createPageRouter(runtime);
  router.register(pageRequests.relay, {
    handle: () => expect.unreachable(), onError: () => 'failed', invalid: () => 'invalid', forbidden: () => 'forbidden',
  });
  const replies: unknown[] = [];
  const sender = { id: runtime.id, frameId: 0, url: runtime.getURL(panel) };
  const reply = (result: unknown) => replies.push(result);
  router.receive(relay('keys.status', { provider: 'anthropic' }), sender, reply);
  router.receive(relay('vault.setFolder'), sender, reply);
  router.receive(relay('vault.write', { folderId: 'f', path: 'note.md', markdown: 'note' }), sender, reply);
  router.receive(relay('auth.status'), { ...sender, id: 'other' }, reply);
  expect(replies).toEqual(['forbidden', 'forbidden', 'invalid']);
});
