/**
 * Background wiring for the companion client. Later tickets import `getCompanionClient()` to make requests:
 *
 *   const reply = await getCompanionClient().request('companion.hello', {});
 *
 * Status is mirrored into `chrome.storage.session` so the side panel (a separate context) can show it live.
 */
import type { PageRouter } from '../page-messages/router';
import { pageRequests } from '../page-messages/routes';
import { CompanionClient, CompanionRequestError } from './client';
import { chromeTransport } from './chrome-transport';
import { COMPANION_EVENT, type RelayReply } from './relay';
import { COMPANION_STATUS_KEY } from './status';
import { VAULT_FOLDER_KEY } from '../vault/settings';

const KEEPALIVE_ALARM = 'trailmap.companion.retry';

let client: CompanionClient | null = null;

export function getCompanionClient(): CompanionClient {
  client ??= new CompanionClient({ transport: chromeTransport });
  return client;
}

/** Call once, synchronously, from the background's top level so listeners exist before any event arrives. */
export function startCompanion(router: PageRouter): void {
  const companion = getCompanionClient();
  companion.subscribe((status) => void chrome.storage.session.set({ [COMPANION_STATUS_KEY]: status }));

  // The service worker sleeps when idle and dies on crashes, so timers alone cannot keep retrying.
  // The alarm wakes it every 30 s (the minimum) to retry while the companion is missing.
  void chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === KEEPALIVE_ALARM) companion.reconnectNow();
  });

  companion.onEvent((event) => {
    // Both events can contain Page text; only the worker's audit handler needs them.
    if (event.name === 'llm.dispatch' || event.name === 'llm.dispatchFinished') return;
    void chrome.runtime.sendMessage({ type: COMPANION_EVENT, event }).catch(() => {});
  });

  router.register(pageRequests.reconnect, {
    handle: () => companion.reconnectNow(),
    onError: () => undefined,
  });

  let selectingVault = false;
  async function requestAndSaveFolder(path?: string | null) {
    selectingVault = true;
    try {
      const response = await companion.request('vault.setFolder', { path });
      if (!response.cancelled) await chrome.storage.local.set({ [VAULT_FOLDER_KEY]: response.folder });
      return response;
    } finally {
      selectingVault = false;
    }
  }
  const malformed = (): RelayReply => ({ ok: false, code: 'invalid_message', message: 'Malformed companion request.' });
  router.register(pageRequests.relay, {
    async handle({ request }): Promise<RelayReply> {
      const { type, id: _id, ...payload } = request;
      if (type === 'vault.setFolder' && selectingVault) {
        return { ok: false, code: 'vault_unavailable', message: 'Finish choosing the vault folder in the other tab.' };
      }
      const response = type === 'vault.setFolder' ? await requestAndSaveFolder(request.path) : await companion.request(type, payload);
      return { ok: true, response };
    },
    invalid: malformed,
    forbidden: ({ request }) => request.type === 'vault.setFolder' ? malformed()
      : request.type.startsWith('google.')
        ? { ok: false, code: 'invalid_message', message: 'Google Cloud sign-in can only be managed from Settings.' }
        : { ok: false, code: 'invalid_message', message: 'API keys can only be managed from Settings.' },
    onError: (error) => ({
      ok: false,
      code: error instanceof CompanionRequestError ? error.code : 'internal',
      message: error instanceof CompanionRequestError ? error.message : 'The companion request failed.',
      details: error instanceof CompanionRequestError ? error.details : undefined,
    }),
  });

  companion.start();
}
