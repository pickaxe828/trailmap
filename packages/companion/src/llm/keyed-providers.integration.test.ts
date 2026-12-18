import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleMessage, type CompanionContext } from '../handle';
import { FileSecretStore } from '../secrets';

const logs: string[] = [];
let dir: string;
let ctx: CompanionContext;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'trailmap-keyed-'));
  logs.length = 0;
  ctx = { env: {}, secrets: new FileSecretStore(join(dir, 'secrets.json')), log: (line) => logs.push(line) };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const send = (type: string, payload = {}) => handleMessage({ type, id: 'test', ...payload }, ctx);
const PROVIDERS = ['anthropic', 'openrouter', 'gemini', 'opencode'] as const;

test('companion.hello advertises keyed providers', async () => {
  expect(await send('companion.hello')).toMatchObject({ type: 'companion.hello', keyedProviders: true });
});

for (const provider of PROVIDERS) {
  test(`${provider} key: save, status and remove report presence only, survive a restart and are never logged`, async () => {
    const key = `fixture-only-${provider}-key`;
    expect(await send('keys.status', { provider })).toEqual({ type: 'keys.status', id: 'test', keySet: false });
    expect(await send('keys.set', { provider, key })).toEqual({ type: 'keys.set', id: 'test', keySet: true });
    ctx = { ...ctx, secrets: new FileSecretStore(join(dir, 'secrets.json')) };
    expect(await send('keys.status', { provider })).toEqual({ type: 'keys.status', id: 'test', keySet: true });
    expect(await send('keys.delete', { provider })).toEqual({ type: 'keys.delete', id: 'test', keySet: false });
    expect(await send('keys.status', { provider })).toEqual({ type: 'keys.status', id: 'test', keySet: false });
    expect(logs.join('\n')).not.toContain(key);
  });
}

test('each provider keeps its own key', async () => {
  await send('keys.set', { provider: 'anthropic', key: 'a-key' });
  await send('keys.set', { provider: 'gemini', key: 'g-key' });
  await send('keys.delete', { provider: 'gemini' });
  expect(await send('keys.status', { provider: 'anthropic' })).toMatchObject({ keySet: true });
  expect(await send('keys.status', { provider: 'openrouter' })).toMatchObject({ keySet: false });
});

test('the Anthropic key saved under the existing account is still found', async () => {
  await ctx.secrets.set('anthropic.api-key', 'old-key');
  expect(await send('keys.status', { provider: 'anthropic' })).toMatchObject({ keySet: true });
});

test('providers that are not implemented yet report api_key_missing without a key, a stable error with one', async () => {
  for (const provider of ['openrouter', 'gemini', 'opencode']) {
    const request = { provider, task: 'page_enrichment', input: 'secret page text', instructions: 'x', schema: { type: 'object' }, schemaName: 'x' };
    expect(await send('llm.complete', request)).toMatchObject({ type: 'error', code: 'api_key_missing' });
    await send('keys.set', { provider, key: `${provider}-secret-key` });
    expect(await send('llm.complete', request)).toMatchObject({ type: 'error', code: 'provider_rejected' });
  }
  const catalog = await send('llm.models');
  expect(catalog).toMatchObject({ type: 'llm.models' });
  expect(logs.join('\n')).not.toMatch(/secret/);
});
