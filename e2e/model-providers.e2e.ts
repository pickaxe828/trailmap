import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, test as base } from './fixtures';

const fakeKey = 'fixture-only-anthropic-key';
const fakeGeminiKey = 'fixture-only-gemini-key';
const fakeGoogleClientId = 'fixture-google-client.apps.googleusercontent.com';
const fakeGoogleClientSecret = 'fixture-google-client-secret';
const fakeGoogleEmail = 'cloud-reader@example.test';
const fakeGoogleAccess = 'fixture-google-access-token';
const fakeGoogleRefresh = 'fixture-google-refresh-token';
const mockSummary = 'The selected model summarizes how replicated lists record deletions.';
const mockGeminiSummary = 'Gemini summarizes how replicated lists preserve deletions.';
const mockVertexSummary = 'Vertex AI summarizes how replicated lists handle tombstones.';
const mockNotes = 'The local model found that tombstones preserve deletion history.';

async function readText(req: import('node:http').IncomingMessage) {
  let raw = '';
  for await (const part of req) raw += part;
  return raw;
}

async function readJson(req: import('node:http').IncomingMessage) {
  return JSON.parse(await readText(req));
}

async function choose(page: import('@playwright/test').Page, field: string, option: string) {
  await page.getByRole('combobox', { name: field, exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}
const test = base.extend<{ localApi: string }>({
  localApi: async ({}, use) => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'e2e-google-key', alg: 'RS256', use: 'sig' };
    const googleCodes = new Map<string, URL>();
    let origin = '';
    const server = createServer(async (req, res) => {
      const answer = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      const url = new URL(req.url ?? '/', origin || 'http://127.0.0.1');
      if (url.pathname === '/.well-known/openid-configuration') {
        return answer(200, {
          issuer: origin,
          authorization_endpoint: `${origin}/o/oauth2/v2/auth`,
          token_endpoint: `${origin}/token`,
          revocation_endpoint: `${origin}/revoke`,
          jwks_uri: `${origin}/certs`,
        });
      }
      if (url.pathname === '/certs') return answer(200, { keys: [jwk] });
      if (url.pathname === '/o/oauth2/v2/auth') {
        const redirect = new URL(url.searchParams.get('redirect_uri')!);
        const code = randomUUID();
        googleCodes.set(code, url);
        redirect.searchParams.set('code', code);
        redirect.searchParams.set('state', url.searchParams.get('state')!);
        res.writeHead(302, { location: redirect.href });
        res.end();
        return;
      }
      if (req.method === 'POST' && url.pathname === '/token') {
        const form = new URLSearchParams(await readText(req));
        const code = form.get('code') ?? '';
        const pending = googleCodes.get(code);
        if (!pending || !googleCodes.delete(code)) return answer(400, { error: 'invalid_grant' });
        const expected = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        if (expected !== pending.searchParams.get('code_challenge')) return answer(400, { error: 'invalid_grant' });
        const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
        const header = encode({ alg: 'RS256', kid: jwk.kid });
        const claims = encode({
          iss: origin, aud: fakeGoogleClientId, azp: fakeGoogleClientId, sub: 'e2e-google-sub',
          nonce: pending.searchParams.get('nonce'), email: fakeGoogleEmail, email_verified: true,
          exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000) - 10,
        });
        const signed = `${header}.${claims}`;
        const sig = sign('RSA-SHA256', Buffer.from(signed), privateKey).toString('base64url');
        return answer(200, {
          access_token: fakeGoogleAccess, refresh_token: fakeGoogleRefresh, id_token: `${signed}.${sig}`,
          token_type: 'Bearer', expires_in: 3600, scope: pending.searchParams.get('scope') ?? '',
        });
      }
      if (req.method === 'POST' && url.pathname === '/revoke') return answer(200, {});
      if (req.method === 'GET' && url.pathname === '/v3/projects:search') {
        if (req.headers.authorization !== `Bearer ${fakeGoogleAccess}`) return answer(401, { error: { code: 401, message: 'Unauthorized' } });
        return answer(200, {
          projects: [
            { projectId: 'trailmap-prod-1', displayName: 'Trailmap Prod', state: 'ACTIVE' },
            { projectId: 'trailmap-dev-2', displayName: 'Trailmap Dev', state: 'ACTIVE' },
          ],
        });
      }
      if (req.method === 'GET' && url.pathname === '/v1beta1/publishers/google/models') {
        if (req.headers.authorization !== `Bearer ${fakeGoogleAccess}` || req.headers['x-goog-user-project'] !== 'trailmap-prod-1') {
          return answer(401, { error: { code: 401, message: 'Unauthorized' } });
        }
        return answer(200, {
          publisherModels: [
            { name: 'publishers/google/models/gemini-3.5-flash-lite' },
            { name: 'publishers/google/models/gemini-3.8-flash' },
            { name: 'publishers/google/models/gemini-helium' },
            { name: 'publishers/anthropic/models/claude-sonnet-4' },
          ],
        });
      }
      if (req.method === 'POST' && url.pathname === '/v1/projects/trailmap-prod-1/locations/global/publishers/google/models/gemini-3.8-flash:generateContent') {
        if (req.headers.authorization !== `Bearer ${fakeGoogleAccess}`) return answer(401, { error: { code: 401, message: 'Unauthorized' } });
        const body = await readJson(req);
        const properties = body.generationConfig?.responseJsonSchema?.properties;
        if (body.generationConfig?.responseMimeType === 'application/json' && properties?.summary && properties?.page_kind) {
          const output = {
            summary: mockVertexSummary,
            takeaways: ['Tombstones keep deletion order.', 'Replicas converge without coordination.'],
            answers_question: 'How do replicas delete items?',
            page_kind: 'article',
            concepts: [{ name: 'Tombstone', kind: 'concept', gloss: 'A deletion marker.', role: 'explains', salience: 'central' }],
            relations: [],
          };
          return answer(200, { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify(output) }] } }] });
        }
        return answer(400, {});
      }
      if (req.url === '/api/tags') return answer(200, { models: [{ name: 'gemma:latest' }, { name: 'gemma:notes' }] });
      if (req.method === 'POST' && req.url === '/api/chat') {
        const body = await readJson(req);
        if (body.model !== 'gemma:notes') return answer(404, {});
        const properties = body.format?.properties;
        const output = properties?.merge_with ? {
          title: 'Deleting replicated items', driving_question: 'How do replicas delete items?', kind: 'learning', merge_with: [],
        } : properties?.key_ideas ? {
          found: mockNotes, key_ideas: [{ idea: 'Tombstones remember deletes.', page: 'p1' }],
          trail: 'The Page describes replicated lists.', loose_ends: [],
        } : undefined;
        if (!output) return answer(400, {});
        return answer(200, { done: true, done_reason: 'stop', message: { content: JSON.stringify(output) } });
      }
      if (req.url?.startsWith('/gemini/v1/')) {
        if (req.headers.authorization !== `Bearer ${fakeGeminiKey}`) return answer(401, { error: { message: 'No fixture key' } });
        if (req.method === 'GET' && req.url === '/gemini/v1/models') {
          return answer(200, { data: [
            { id: 'models/gemini-2.5-flash-lite' },
            { id: 'models/gemini-2.5-flash' },
            { id: 'models/gemini-embedding-001' },
          ] });
        }
        if (req.method === 'POST' && req.url === '/gemini/v1/chat/completions') {
          const body = await readJson(req);
          const properties = body.response_format?.json_schema?.schema?.properties;
          if (body.model === 'gemini-2.5-flash' && body.response_format?.type === 'json_schema' && properties?.summary && properties?.page_kind) {
            const output = {
              summary: mockGeminiSummary,
              takeaways: ['Tombstones keep deletion order.', 'Replicas converge without coordination.'],
              answers_question: 'How do replicas delete items?',
              page_kind: 'article',
              concepts: [{ name: 'Tombstone', kind: 'concept', gloss: 'A deletion marker.', role: 'explains', salience: 'central' }],
              relations: [],
            };
            return answer(200, { choices: [{ message: { role: 'assistant', content: JSON.stringify(output) }, finish_reason: 'stop' }] });
          }
        }
        return answer(400, {});
      }
      if (req.headers['x-api-key'] !== fakeKey) return answer(401, { error: { message: 'No fixture key' } });
      if (req.method === 'GET' && req.url === '/anthropic/v1/models') return answer(200, { has_more: false, data: [
        { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5' }, { id: 'fixture-claude', display_name: 'Fixture Claude' },
      ] });
      if (req.method === 'POST' && req.url === '/anthropic/v1/messages') {
        const body = await readJson(req);
        const properties = body.output_config?.format?.schema?.properties;
        if (body.model === 'fixture-claude' && properties?.summary) {
          const output = {
            summary: mockSummary, takeaways: ['Deletions leave evidence.', 'Replicas can converge.'],
            ...(properties.page_kind ? { answers_question: 'How do replicas delete items?', page_kind: 'article', concepts: [], relations: [] } : {}),
          };
          return answer(200, { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(output) }] });
        }
      }
      answer(400, {});
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try { await use(origin); }
    finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
  },
  companionEnv: async ({ companionEnv, localApi }, use) => {
    await use({ ...companionEnv, TRAILMAP_OPENAI_BASE_URL: `${localApi}/openai/v1`,
      TRAILMAP_OPENAI_AUTH_BASE_URL: localApi, TRAILMAP_ANTHROPIC_BASE_URL: `${localApi}/anthropic/v1`,
      TRAILMAP_OLLAMA_BASE_URL: localApi, TRAILMAP_GEMINI_BASE_URL: `${localApi}/gemini/v1`,
      TRAILMAP_VERTEX_BASE_URL: localApi, TRAILMAP_GOOGLE_AUTH_BASE_URL: localApi,
      TRAILMAP_GOOGLE_CRM_BASE_URL: localApi,
      TRAILMAP_GOOGLE_OAUTH_CLIENT_ID: fakeGoogleClientId,
      TRAILMAP_GOOGLE_OAUTH_CLIENT_SECRET: fakeGoogleClientSecret });
  },
});

test.use({ companionInstalled: true });

test('onboarding can save an Anthropic key and select Ollama for notes', async ({ openExtensionPage }, info) => {
  const onboarding = await openExtensionPage('onboarding.html');
  await onboarding.getByRole('button', { name: 'Next: AI notes' }).click();
  await onboarding.getByRole('button', { name: 'Next: Model providers' }).click();
  await onboarding.getByLabel('Anthropic API key').fill(fakeKey);
  await onboarding.getByRole('button', { name: 'Save Anthropic key' }).click();
  await expect(onboarding.getByText('Anthropic: Connected · key saved')).toBeVisible();
  for (const [field, option] of [['Extraction provider', 'Anthropic'], ['Notes provider', 'Ollama']] as const) {
    await choose(onboarding, field, option);
    await expect(onboarding.getByRole('combobox', { name: field, exact: true })).toHaveText(option);
  }
  await onboarding.screenshot({ path: process.env.PROOF_DIR
    ? join(process.env.PROOF_DIR, 'onboarding-providers.png') : info.outputPath('onboarding-providers.png'), fullPage: true });
  await onboarding.getByRole('link', { name: 'Open Settings' }).click();
  await onboarding.getByRole('tab', { name: 'Model providers' }).click();
  await expect(onboarding.getByRole('combobox', { name: 'Extraction provider', exact: true })).toHaveText('Anthropic');
  await expect(onboarding.getByRole('combobox', { name: 'Notes provider', exact: true })).toHaveText('Ollama');
});

test('saves the key and uses independent model choices from Settings', async ({
  context, openExtensionPage, fixtureUrl, readCapture, companionDataDir,
}, info) => {
  const settings = await openExtensionPage('settings.html#model-providers');
  await settings.setViewportSize({ width: 820, height: 2200 });
  const key = settings.getByLabel('Anthropic API key');
  await expect(settings.getByText('Anthropic: No key saved')).toBeVisible();
  await key.fill(fakeKey);
  await settings.getByRole('button', { name: 'Save Anthropic key' }).click();
  await expect(key).toHaveValue('');
  await expect(settings.getByText('Anthropic: Connected · key saved')).toBeVisible();
  await choose(settings, 'Extraction provider', 'Anthropic');
  await choose(settings, 'Extraction model', 'Fixture Claude');
  await choose(settings, 'Notes provider', 'Ollama');
  await choose(settings, 'Notes model', 'gemma:notes');
  await settings.reload();
  await expect(settings.getByRole('combobox', { name: 'Extraction model', exact: true })).toHaveText('Fixture Claude');
  await expect(settings.getByRole('combobox', { name: 'Notes model', exact: true })).toHaveText('gemma:notes');
  await expect(key).toHaveValue('');
  expect(await settings.evaluate(async () => JSON.stringify(await chrome.storage.local.get()))).not.toContain(fakeKey);
  expect(await readFile(join(companionDataDir, 'companion.log'), 'utf8')).not.toContain(fakeKey);

  await settings.locator('#model-providers').screenshot({ path: process.env.PROOF_DIR
    ? join(process.env.PROOF_DIR, 'model-providers.png') : info.outputPath('model-providers.png') });

  const panel = await openExtensionPage('sidepanel.html');
  const article = await context.newPage();
  await article.goto(fixtureUrl('learn.test', '/content/article.html'));
  await article.bringToFront();
  await expect.poll(async () => (await readCapture('pages')).some(({ text }) => text.includes('Tombstones preserve causal history'))).toBe(true);
  await article.locator('#short-copy').selectText();
  await expect.poll(async () => (await readCapture('visits')).find(({ url }) => url === article.url())?.engagement).toBe('read');
  await panel.getByRole('button', { name: 'Summarize this page' }).evaluate((button) => (button as HTMLButtonElement).click());
  await expect(panel.getByRole('heading', { name: 'Summary: Deleting items in a replicated list' })).toBeVisible();
  await expect(panel.getByText('Sends this page’s captured text to your extraction provider.')).toBeVisible();
  await expect.poll(async () => (await readCapture('pages')).some(({ summary }) => summary === mockSummary)).toBe(true);

  await panel.getByRole('button', { name: /^Wrap up expedition/ }).click();
  await expect.poll(async () => (await readCapture('expeditions'))[0]?.fieldNotes).toContain(mockNotes);
  await settings.getByRole('tab', { name: 'Sent-to-model log' }).click();
  for (const [entry, model] of [
    [/Anthropic · Page summary ·/, 'fixture-claude'],
    [/Anthropic · Page summary \(on demand\) ·/, 'fixture-claude'],
    [/Ollama · Field notes ·/, 'gemma:notes'],
  ] as const) {
    const trigger = settings.getByRole('button', { name: entry });
    await trigger.click();
    const controls = await trigger.getAttribute('aria-controls');
    await expect(settings.locator(`[id="${controls}"]`).getByText(`Model: ${model}`, { exact: true })).toBeVisible();
  }
});

test('Settings offers a key per API-key provider, with privacy copy, and removes a saved key', async ({ openExtensionPage }, info) => {
  const settings = await openExtensionPage('settings.html#model-providers');
  await settings.setViewportSize({ width: 820, height: 1800 });
  for (const label of ['OpenRouter API key', 'Gemini API key', 'OpenCode API key']) await expect(settings.getByLabel(label)).toBeVisible();
  await expect(settings.getByText(/not storing or training on prompts/)).toBeVisible();
  await expect(settings.getByText(/Sign in with Claude is not offered/)).toBeVisible();
  await expect(settings.getByText(/Sign in with Google and Sign in with Claude are not offered/)).toHaveCount(0);
  await expect(settings.getByText(/Google AI Pro and Ultra plans include monthly Google Cloud credit/).first()).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Remove Gemini key' })).toHaveCount(0);
  await settings.getByLabel('Gemini API key').fill(fakeGeminiKey);
  await settings.getByRole('button', { name: 'Save Gemini key' }).click();
  await expect(settings.getByLabel('Gemini API key')).toHaveValue('');
  await expect(settings.getByRole('button', { name: 'Remove Gemini key' })).toBeVisible();
  await settings.locator('#model-providers').screenshot({ path: process.env.PROOF_DIR
    ? join(process.env.PROOF_DIR, 'model-providers-keyed.png') : info.outputPath('model-providers-keyed.png') });
  await settings.getByRole('button', { name: 'Remove Gemini key' }).click();
  await expect(settings.getByText('Gemini API: No key saved')).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Remove Gemini key' })).toHaveCount(0);
});

test('Page enrichment succeeds through Gemini API and records the provider in Sent to model', async ({
  context, openExtensionPage, fixtureUrl, readCapture, companionDataDir,
}) => {
  const settings = await openExtensionPage('settings.html#model-providers');
  const key = settings.getByLabel('Gemini API key');
  await expect(settings.getByText('Gemini API: No key saved')).toBeVisible();
  await key.fill(fakeGeminiKey);
  await settings.getByRole('button', { name: 'Save Gemini key' }).click();
  await expect(key).toHaveValue('');
  await expect(settings.getByText('Gemini API: Connected · key saved')).toBeVisible();

  await choose(settings, 'Extraction provider', 'Gemini API');
  await expect(settings.getByRole('combobox', { name: 'Extraction model', exact: true })).toHaveText('Default: gemini-2.5-flash-lite');
  await choose(settings, 'Extraction model', 'gemini-2.5-flash');
  await expect(settings.getByRole('combobox', { name: 'Extraction model', exact: true })).toHaveText('gemini-2.5-flash');

  const article = await context.newPage();
  await article.goto(fixtureUrl('learn.test', '/content/article.html'));
  await article.bringToFront();
  await expect.poll(async () => (await readCapture('pages')).some(({ text }) => text.includes('Tombstones preserve causal history'))).toBe(true);
  await article.locator('#short-copy').selectText();
  await expect.poll(async () => (await readCapture('visits')).find(({ url }) => url === article.url())?.engagement).toBe('read');

  await expect.poll(async () => (await readCapture('pages')).find(({ summary }) => summary === mockGeminiSummary), { timeout: 0 }).toMatchObject({
    summary: mockGeminiSummary,
    pageKind: 'article',
    answersQuestion: 'How do replicas delete items?',
    takeaways: ['Tombstones keep deletion order.', 'Replicas converge without coordination.'],
  });

  await settings.bringToFront();
  await settings.getByRole('tab', { name: 'Diagnostics' }).click();
  await expect(settings.getByRole('region', { name: 'Model jobs' }).getByRole('region', { name: 'Page summary' })
    .getByText('Last provider: Gemini API')).toBeVisible();
  await settings.getByRole('tab', { name: 'Sent-to-model log' }).click();
  const trigger = settings.getByRole('button', { name: /Gemini API · Page summary · Succeeded/ });
  await expect(trigger).toBeVisible();
  await trigger.click();
  const controls = await trigger.getAttribute('aria-controls');
  await expect(settings.locator(`[id="${controls}"]`).getByText('Model: gemini-2.5-flash', { exact: true })).toBeVisible();

  expect(await settings.evaluate(async () => JSON.stringify(await chrome.storage.local.get()))).not.toContain(fakeGeminiKey);
  expect(await readFile(join(companionDataDir, 'companion.log'), 'utf8')).not.toContain(fakeGeminiKey);
});

test('Sign in with Google Cloud picks a project and enriches a Page through Gemini platform (Vertex AI)', async ({
  context, openExtensionPage, fixtureUrl, readCapture, companionDataDir,
}, info) => {
  const settings = await openExtensionPage('settings.html#model-providers');
  await settings.setViewportSize({ width: 820, height: 2200 });
  await expect(settings.getByText('Gemini platform (Vertex AI): Not signed in')).toBeVisible();

  const authTabPromise = context.waitForEvent('page');
  await settings.getByRole('button', { name: 'Sign in with Google Cloud' }).click();
  const authTab = await authTabPromise;
  await expect(authTab.getByText('Signed in to Google Cloud. You can close this tab.')).toBeVisible();
  await authTab.close();

  await expect(settings.getByText(`Signed in as ${fakeGoogleEmail} · choose a project`)).toBeVisible();
  await choose(settings, 'Google Cloud project', 'Trailmap Prod (trailmap-prod-1)');
  await settings.getByRole('button', { name: 'Save project' }).click();

  await expect(settings.getByText(`Signed in as ${fakeGoogleEmail} · project trailmap-prod-1`)).toBeVisible();
  await expect(settings.getByText('Gemini platform (Vertex AI): Connected')).toBeVisible();

  await choose(settings, 'Extraction provider', 'Gemini platform (Vertex AI)');
  await expect(settings.getByRole('combobox', { name: 'Extraction model', exact: true })).toHaveText('Default: gemini-3.5-flash-lite');
  await choose(settings, 'Extraction model', 'gemini-3.8-flash');
  await expect(settings.getByRole('combobox', { name: 'Extraction model', exact: true })).toHaveText('gemini-3.8-flash');

  await settings.locator('#model-providers').screenshot({ path: process.env.PROOF_DIR
    ? join(process.env.PROOF_DIR, 'vertex-signed-in.png') : info.outputPath('vertex-signed-in.png') });

  const article = await context.newPage();
  await article.goto(fixtureUrl('learn.test', '/content/article.html'));
  await article.bringToFront();
  await expect.poll(async () => (await readCapture('pages')).some(({ text }) => text.includes('Tombstones preserve causal history'))).toBe(true);
  await article.locator('#short-copy').selectText();
  await expect.poll(async () => (await readCapture('visits')).find(({ url }) => url === article.url())?.engagement).toBe('read');

  await expect.poll(async () => (await readCapture('pages')).find(({ summary }) => summary === mockVertexSummary), { timeout: 0 }).toMatchObject({
    summary: mockVertexSummary,
    pageKind: 'article',
    answersQuestion: 'How do replicas delete items?',
    takeaways: ['Tombstones keep deletion order.', 'Replicas converge without coordination.'],
  });

  await settings.bringToFront();
  await settings.getByRole('tab', { name: 'Diagnostics' }).click();
  await expect(settings.getByRole('region', { name: 'Model jobs' }).getByRole('region', { name: 'Page summary' })
    .getByText('Last provider: Gemini platform (Vertex AI)')).toBeVisible();
  await settings.getByRole('tab', { name: 'Sent-to-model log' }).click();
  const trigger = settings.getByRole('button', { name: /Gemini platform \(Vertex AI\) · Page summary · Succeeded/ });
  await expect(trigger).toBeVisible();
  await trigger.click();
  const controls = await trigger.getAttribute('aria-controls');
  await expect(settings.locator(`[id="${controls}"]`).getByText('Model: gemini-3.8-flash', { exact: true })).toBeVisible();

  await settings.screenshot({ path: process.env.PROOF_DIR
    ? join(process.env.PROOF_DIR, 'vertex-sent-to-model.png') : info.outputPath('vertex-sent-to-model.png') });

  const storageDump = await settings.evaluate(async () => JSON.stringify(await chrome.storage.local.get()));
  expect(storageDump).not.toContain(fakeGoogleAccess);
  expect(storageDump).not.toContain(fakeGoogleRefresh);
  const companionLog = await readFile(join(companionDataDir, 'companion.log'), 'utf8');
  expect(companionLog).not.toContain(fakeGoogleAccess);
  expect(companionLog).not.toContain(fakeGoogleRefresh);
  expect(companionLog).not.toContain(fakeGoogleEmail);
});
