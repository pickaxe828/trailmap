import { afterEach, beforeEach, expect, test } from 'bun:test';
import { CompanionResponse, type ModelAttemptResult, type ModelDispatch } from '@trailmap/shared';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleMessage, type CompanionContext } from '../handle';
import { INFERENCE_DEADLINE_MS } from './http';
import { FileSecretStore } from '../secrets';

type Id = 'openrouter' | 'gemini' | 'opencode';
const IDS: Id[] = ['openrouter', 'gemini', 'opencode'];
const FIXED_NOW = Date.UTC(2026, 11, 19, 22, 30, 0);
const keyOf = (id: Id) => `fixture-only-${id}-key`;
const logs: string[] = [];
let dir: string;
let ctx: CompanionContext;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'trailmap-compat-'));
  logs.length = 0;
  ctx = { env: {}, secrets: new FileSecretStore(join(dir, 'secrets.json')), log: (line) => logs.push(line), now: () => FIXED_NOW };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const send = (type: string, payload = {}) => handleMessage({ type, id: 'test', ...payload }, ctx);
const saveKey = (id: Id) => send('keys.set', { provider: id, key: keyOf(id) });
const schema = {
  type: 'object', properties: { takeaways: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 5 } },
  required: ['takeaways'], additionalProperties: false,
};
const relaxed = {
  type: 'object', properties: { takeaways: { type: 'array', items: { type: 'string' } } },
  required: ['takeaways'], additionalProperties: false,
};
const completion = (provider: Id, payload = {}) => send('llm.complete', {
  provider, task: 'page_enrichment', input: 'This Page is about CRDTs.', instructions: 'Extract takeaways.',
  schema, schemaName: 'page_enrichment', model: 'vendor/model-a', ...payload,
});
const validText = '{"takeaways":["A CRDT can merge concurrent edits.","Tombstones mark deletions."]}';
const chat = (content: string | null, finish = 'stop') => Response.json({ choices: [{ message: { role: 'assistant', content }, finish_reason: finish }] });

interface Seen { method: string; path: string; auth: string | null; body: any }
async function withApi(id: Id, handler: (seen: Seen, count: number) => Response | Promise<Response>, run: (seen: Seen[]) => Promise<void>) {
  const seen: Seen[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0, fetch: async (request) => {
      const text = await request.text();
      const entry = { method: request.method, path: new URL(request.url).pathname, auth: request.headers.get('authorization'),
        body: text ? JSON.parse(text) : undefined };
      seen.push(entry);
      return handler(entry, seen.length);
    },
  });
  ctx.env[`TRAILMAP_${id.toUpperCase()}_BASE_URL`] = id === 'opencode' ? `${server.url.origin}/inference` : `${server.url.origin}/v1`;
  try { await run(seen); } finally { await server.stop(true); }
}
const inferences = (seen: Seen[]) => seen.filter((entry) => entry.method === 'POST');

for (const id of IDS) {
  test(`${id}: without a saved key nothing is requested and the catalog says api_key_missing`, async () => {
    await withApi(id, () => { throw new Error('unexpected request'); }, async (seen) => {
      expect(await completion(id)).toMatchObject({ type: 'error', code: 'api_key_missing' });
      expect(await send('llm.models')).toMatchObject({ providers: expect.arrayContaining([{ provider: id, error: 'api_key_missing' }]) });
      expect(seen).toEqual([]);
    });
  });

  test(`${id}: sends audited strict json_schema chat completions and returns validated output`, async () => {
    await saveKey(id);
    const audits: ModelDispatch[] = [];
    const finishes: ModelAttemptResult[] = [];
    ctx.authorizeDispatch = async (_id, dispatch) => { audits.push(dispatch); return (result) => { finishes.push(result); }; };
    await withApi(id, (entry) => entry.method === 'GET' ? Response.json({ data: [] }) : chat(validText), async (seen) => {
      const reply = await completion(id, { auditId: crypto.randomUUID() });
      expect(reply).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
      const posts = inferences(seen);
      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatchObject({ method: 'POST', path: id === 'opencode' ? '/inference/openai/v1/chat/completions' : '/v1/chat/completions', auth: `Bearer ${keyOf(id)}` });
      expect(posts[0]!.body).toMatchObject({
        model: 'vendor/model-a',
        messages: [{ role: 'system', content: 'Extract takeaways.' }, { role: 'user', content: 'This Page is about CRDTs.' }],
        response_format: { type: 'json_schema', json_schema: { name: 'page_enrichment', strict: true, schema: relaxed } },
      });
      for (const field of ['temperature', 'top_p', 'max_tokens']) expect(posts[0]!.body).not.toHaveProperty(field);
      if (id === 'openrouter') expect(posts[0]!.body.provider).toEqual({ data_collection: 'deny', require_parameters: true });
      else expect(posts[0]!.body).not.toHaveProperty('provider');
    });
    expect(audits).toEqual([{ provider: ({ openrouter: 'OpenRouter', gemini: 'Gemini API', opencode: 'OpenCode' })[id],
      model: 'vendor/model-a', instructions: 'Extract takeaways.', input: [{ role: 'user', content: 'This Page is about CRDTs.' }] }]);
    expect(finishes).toEqual([{ outcome: 'succeeded', output: JSON.parse(validText) }]);
    expect(logs.join('\n')).not.toMatch(/fixture-only|CRDT|takeaways/);
  });

  test(`${id}: one audited repair after output that fails the original schema, then invalid_output`, async () => {
    await saveKey(id);
    const audits: ModelDispatch[] = [];
    const finishes: ModelAttemptResult[] = [];
    ctx.authorizeDispatch = async (_id, dispatch) => { audits.push(dispatch); return (result) => { finishes.push(result); }; };
    let replies = ['{"takeaways":["only one"]}', validText];
    await withApi(id, (entry) => entry.method === 'GET' ? Response.json({ data: [] }) : chat(replies.shift()!), async (seen) => {
      expect(await completion(id, { auditId: crypto.randomUUID() })).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
      expect(inferences(seen)).toHaveLength(2);
      expect(audits).toHaveLength(2);
      expect(audits[1]!.instructions).toStartWith('Extract takeaways.');
      expect(audits[1]!.instructions).toContain('did not match the schema');
      expect(finishes).toEqual([
        { outcome: 'failed', errorCode: 'invalid_output', output: '{"takeaways":["only one"]}' },
        { outcome: 'succeeded', output: JSON.parse(validText) },
      ]);
      replies = ['{"takeaways":[]}', 'not json', validText];
      expect(await completion(id, { auditId: crypto.randomUUID() })).toMatchObject({ type: 'error', code: 'invalid_output' });
      expect(inferences(seen)).toHaveLength(4);
      expect(finishes.slice(2)).toEqual([
        { outcome: 'failed', errorCode: 'invalid_output', output: '{"takeaways":[]}' },
        { outcome: 'failed', errorCode: 'invalid_output', output: 'not json' },
      ]);
    });
  });

  test(`${id}: a reply cut off by length or a content filter is invalid output, and empty content too`, async () => {
    await saveKey(id);
    for (const reply of [chat(validText, 'length'), chat(validText, 'content_filter'), chat('')]) {
      await withApi(id, () => reply.clone(), async () => {
        expect(await completion(id)).toMatchObject({ type: 'error', code: 'invalid_output' });
      });
    }
  });

  test(`${id}: a model with no schema support gets the plain-instruction fallback, still validated`, async () => {
    await saveKey(id);
    const audits: ModelDispatch[] = [];
    ctx.authorizeDispatch = async (_id, dispatch) => { audits.push(dispatch); return true; };
    await withApi(id, (entry) => entry.method === 'GET' ? Response.json({ data: [] })
      : entry.body.response_format?.type === 'json_schema'
        ? Response.json({ error: { code: 400, message: "Unsupported parameter: 'response_format.json_schema'" } }, { status: 400 })
        : chat(validText), async (seen) => {
      expect(await completion(id, { auditId: crypto.randomUUID() })).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
      const posts = inferences(seen);
      expect(posts).toHaveLength(2);
      const plain = posts[1]!.body;
      expect(plain.messages[0].content).toContain('Extract takeaways.');
      expect(plain.messages[0].content).toContain('"takeaways"');
      expect(plain.response_format?.type).not.toBe('json_schema');
    });
    expect(audits).toHaveLength(2);
    expect(audits[1]!.instructions).toContain('"takeaways"');
  });

  test(`${id}: an unrelated 400 does not trigger the fallback`, async () => {
    await saveKey(id);
    await withApi(id, () => Response.json({ error: { code: 400, message: 'context too long' } }, { status: 400 }), async (seen) => {
      expect(await completion(id)).toMatchObject({ type: 'error', code: 'provider_rejected' });
      expect(inferences(seen)).toHaveLength(1);
    });
  });

  test(`${id}: maps HTTP errors to stable codes without echoing upstream text`, async () => {
    await saveKey(id);
    const cases: [number, string, Record<string, string>?][] = [
      [401, 'invalid_api_key'], [402, 'provider_quota_exceeded'], [404, 'model_not_found'],
      [429, 'provider_rate_limited', { 'retry-after': '12' }], [500, 'usage_unavailable'], [503, 'usage_unavailable'],
      [418, 'provider_rejected'],
    ];
    for (const [status, code, headers] of cases) {
      await withApi(id, () => Response.json({ error: { code: status, message: 'LEAKED upstream text' } }, { status, headers }), async () => {
        const reply = await completion(id);
        expect(reply).toMatchObject({ type: 'error', code });
        if (status === 429) expect(reply).toMatchObject({ retryAfterMs: 12_000 });
        expect(JSON.stringify(reply)).not.toContain('LEAKED');
      });
    }
    expect(logs).toContain(`llm.complete failed provider=${id} code=model_not_found reason=http_status status=404`);
    expect(logs.join('\n')).not.toMatch(/LEAKED|fixture-only|CRDT/);
  });

  test(`${id}: a refused connection is provider_unreachable`, async () => {
    await saveKey(id);
    ctx.env[`TRAILMAP_${id.toUpperCase()}_BASE_URL`] = 'http://127.0.0.1:1/v1';
    expect(await completion(id)).toMatchObject({ type: 'error', code: 'provider_unreachable' });
  });
}

test('OpenRouter and OpenCode with no chosen model give model_not_found without any request', async () => {
  for (const id of ['openrouter', 'opencode'] as const) {
    await saveKey(id);
    await withApi(id, () => { throw new Error('unexpected request'); }, async (seen) => {
      const reply = await completion(id, { model: undefined });
      expect(reply).toMatchObject({ type: 'error', code: 'model_not_found', message: expect.stringContaining('Choose a model in Settings') });
      expect(seen).toEqual([]);
    });
  }
});

test('OpenRouter error quirks: routing 404, credit kinds, budget 403, errors inside a 200 body, daily cap', async () => {
  await saveKey('openrouter');
  const reply = async (status: number, body: unknown, headers: Record<string, string> = {}) => {
    let result: unknown;
    await withApi('openrouter', () => Response.json(body, { status, headers }), async () => { result = await completion('openrouter'); });
    return result;
  };
  const err = (code: number, message: string, metadata?: unknown) => ({ error: { code, message, metadata } });
  const noProviders = err(404, 'No allowed providers are available for the selected model. Pick another.');
  expect(await reply(404, noProviders)).toMatchObject({ code: 'provider_rejected', message: expect.stringContaining('another model') });
  expect(await reply(503, err(503, 'No available model provider that meets your routing requirements'))).toMatchObject({ code: 'provider_rejected' });
  expect(await reply(402, err(402, 'Insufficient credits', { limit_source: 'openrouter_credits' }))).toMatchObject({ code: 'provider_quota_exceeded' });
  expect(await reply(402, err(402, 'busy', { limit_source: 'openrouter_in_flight_budget' }), { 'retry-after': '7' }))
    .toMatchObject({ code: 'provider_rate_limited', retryAfterMs: 7000 });
  expect(await reply(402, err(402, 'busy'), { 'retry-after': '7' })).toMatchObject({ code: 'provider_rate_limited', retryAfterMs: 7000 });
  expect(await reply(403, err(403, 'cap', { limit_source: 'openrouter_key_limit' }))).toMatchObject({ code: 'provider_quota_exceeded' });
  expect(await reply(403, err(403, 'flagged by moderation'))).toMatchObject({ code: 'provider_rejected' });
  expect(await reply(401, err(401, 'invalid key'))).toMatchObject({ code: 'invalid_api_key' });
  expect(await reply(503, err(503, 'upstream gateway overloaded'))).toMatchObject({ code: 'usage_unavailable' });
  expect(await reply(200, err(502, 'upstream down'))).toMatchObject({ code: 'usage_unavailable' });
  expect(await reply(200, { choices: [{ error: { code: 429, message: 'slow' }, message: { content: '{' } }] })).toMatchObject({ code: 'provider_rate_limited' });
  expect(await reply(200, { error: null, choices: [{ error: null, message: { role: 'assistant', content: validText }, finish_reason: 'stop' }] }))
    .toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
  expect(await reply(200, { error: null, choices: [{ error: { code: 429, message: 'slow' }, message: { content: '{' } }] }))
    .toMatchObject({ code: 'provider_rate_limited' });
  const daily = await reply(429, err(429, 'Rate limit exceeded: free-models-per-day. Add credits to unlock more.'));
  expect(daily).toMatchObject({ code: 'provider_rate_limited', retryAfterMs: 90 * 60_000 });
  const httpDate = new Date(FIXED_NOW + 30_000).toUTCString();
  expect(await reply(429, err(429, 'slow'), { 'retry-after': httpDate })).toMatchObject({ code: 'provider_rate_limited', retryAfterMs: 30_000 });
  // Non-zero milliseconds in `now` must still yield a positive integer retryAfterMs that passes the wire schema.
  ctx.now = () => FIXED_NOW + 710;
  const subSecondDate = new Date(FIXED_NOW + 1_000).toUTCString(); // 290 ms delta (triggers float inaccuracy via /1000 * 1000)
  const subSecondReply = await reply(429, err(429, 'slow'), { 'retry-after': subSecondDate });
  expect(subSecondReply).toMatchObject({ code: 'provider_rate_limited', retryAfterMs: 290 });
  expect(CompanionResponse.safeParse(subSecondReply).success).toBe(true);
});

test('OpenRouter falls back to plain instructions when no allowed upstream supports response_format', async () => {
  await saveKey('openrouter');
  await withApi('openrouter', (entry) => entry.body.response_format?.type === 'json_schema'
    ? Response.json({ error: { code: 404, message: 'No allowed providers are available for the selected model. response_format is not supported.' } }, { status: 404 })
    : chat(validText), async (seen) => {
    expect(await completion('openrouter')).toMatchObject({ type: 'llm.complete' });
    expect(seen).toHaveLength(2);
    expect(seen[1]!.body.response_format).toEqual({ type: 'json_object' });
    expect(seen[1]!.body.provider).toEqual({ data_collection: 'deny', require_parameters: true });
  });
});

test('Gemini: array error bodies, bad-key 400, region refusal, billing precondition, and a retry floor for 429', async () => {
  await saveKey('gemini');
  const reply = async (status: number, body: unknown) => {
    let result: unknown;
    await withApi('gemini', () => Response.json(body, { status }), async () => { result = await completion('gemini'); });
    return result;
  };
  expect(await reply(400, [{ error: { code: 400, message: 'Please pass a valid API key', status: 'INVALID_ARGUMENT' } }])).toMatchObject({ code: 'invalid_api_key' });
  expect(await reply(400, [{ error: { code: 400, message: 'User location is not supported for the API use.', status: 'FAILED_PRECONDITION' } }])).toMatchObject({ code: 'region_not_supported' });
  await withApi('gemini', () => Response.json({ error: { code: 400, message: 'User location is not supported for the API use.', status: 'FAILED_PRECONDITION' } }, { status: 400 }), async () => {
    expect((await catalogOf()).providers).toContainEqual({ provider: 'gemini', error: 'region_not_supported' });
  });
  expect(await reply(400, { error: { code: 400, message: 'Billing is not enabled', status: 'FAILED_PRECONDITION' } })).toMatchObject({ code: 'provider_quota_exceeded' });
  expect(await reply(400, [{ error: { code: 400, message: 'bad schema', status: 'INVALID_ARGUMENT' } }])).toMatchObject({ code: 'provider_rejected' });
  expect(await reply(429, [{ error: { code: 429, message: 'quota', status: 'RESOURCE_EXHAUSTED' } }])).toMatchObject({ code: 'provider_rate_limited', retryAfterMs: 60_000 });
});

test('OpenCode: entitlement and free-model 403s are not an invalid key, and 410 is model_not_found', async () => {
  await saveKey('opencode');
  const reply = async (status: number, body: unknown) => {
    let result: unknown;
    await withApi('opencode', () => Response.json(body, { status }), async () => { result = await completion('opencode'); });
    return result;
  };
  const env = (type: string) => ({ type: 'error', error: { type, message: 'x' } });
  expect(await reply(403, env('EntitlementError'))).toMatchObject({ code: 'provider_quota_exceeded' });
  expect(await reply(403, env('ModelAccessError'))).toMatchObject({ code: 'provider_rejected' });
  expect(await reply(401, env('AuthError'))).toMatchObject({ code: 'invalid_api_key' });
  expect(await reply(410, env('Gone'))).toMatchObject({ code: 'model_not_found' });
});

const catalogOf = async () => {
  const reply = await send('llm.models') as { models: { provider: string; slug: string; displayName: string; structuredOutput?: boolean }[]; providers: any[] };
  return reply;
};

test('OpenRouter catalog keeps text models with structured outputs and uses the key-scoped list', async () => {
  await saveKey('openrouter');
  await withApi('openrouter', () => Response.json({ data: [
    { id: 'a/structured', name: 'A Structured', supported_parameters: ['structured_outputs', 'response_format'], architecture: { output_modalities: ['text'] } },
    { id: 'b/json-only', name: 'B', supported_parameters: ['response_format'], architecture: { output_modalities: ['text'] } },
    { id: 'c/image', name: 'C', supported_parameters: ['structured_outputs'], architecture: { output_modalities: ['image'] } },
    { id: 'd/both', supported_parameters: ['structured_outputs'], architecture: { output_modalities: ['text', 'image'] } },
  ] }), async (seen) => {
    const catalog = await catalogOf();
    expect(catalog.models.filter((m) => m.provider === 'openrouter')).toEqual([
      { provider: 'openrouter', slug: 'a/structured', displayName: 'A Structured' },
      { provider: 'openrouter', slug: 'd/both', displayName: 'd/both' },
    ]);
    expect(catalog.providers).toContainEqual({ provider: 'openrouter' });
    expect(seen[0]).toMatchObject({ path: '/v1/models/user', auth: `Bearer ${keyOf('openrouter')}` });
  });
});

test('OpenCode catalog keeps paid chat-completions text models only and marks plain-JSON models', async () => {
  await saveKey('opencode');
  const entry = (id: string, extra: object = {}) => ({ id, name: id.toUpperCase(), type: 'chat', modalities: { output: ['text'] },
    api: { 'chat-completions': { base_url: 'x' } }, cost: { text: { input: { price: 0.5 } } }, ...extra });
  await withApi('opencode', (seen) => seen.method === 'GET' && seen.path === '/inference/v1/models'
    ? Response.json({ data: [
      entry('paid-structured', { capabilities: { structured_output: true } }),
      entry('paid-plain'),
      entry('paid-false', { capabilities: { structured_output: false } }),
      entry('free', { cost: { text: { input: { price: 0 } } } }), entry('responses-only', { api: { responses: {} } }),
      entry('embed', { type: 'embedding' }), entry('image-out', { modalities: { output: ['image'] } }),
    ] })
    : Response.json({ error: { message: 'not found' } }, { status: 404 }), async (seen) => {
    expect((await catalogOf()).models.filter((m) => m.provider === 'opencode')).toEqual([
      { provider: 'opencode', slug: 'paid-structured', displayName: 'PAID-STRUCTURED' },
      { provider: 'opencode', slug: 'paid-plain', displayName: 'PAID-PLAIN', structuredOutput: false },
      { provider: 'opencode', slug: 'paid-false', displayName: 'PAID-FALSE', structuredOutput: false },
    ]);
    expect(seen[0]).toMatchObject({ method: 'GET', path: '/inference/v1/models', auth: `Bearer ${keyOf('opencode')}` });
  });
});

test('OpenCode models without structured_output capability go straight to plain-instruction mode', async () => {
  await saveKey('opencode');
  const entry = (id: string, extra: object = {}) => ({ id, name: id.toUpperCase(), type: 'chat', modalities: { output: ['text'] },
    api: { 'chat-completions': { base_url: 'x' } }, cost: { text: { input: { price: 0.5 } } }, ...extra });
  const catalogBody = { data: [
    entry('structured-model', { capabilities: { structured_output: true } }),
    entry('plain-model'),
  ] };
  await withApi('opencode', (seen) => seen.method === 'GET' ? Response.json(catalogBody) : chat(validText), async (seen) => {
    const gets = () => seen.filter((item) => item.method === 'GET');
    // Warm cache via llm.models: plain-model goes straight to plain instructions without refetching catalog.
    await catalogOf();
    expect(gets()).toHaveLength(1);
    expect(await completion('opencode', { model: 'plain-model' })).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
    expect(gets()).toHaveLength(1);
    expect(inferences(seen)).toHaveLength(1);
    expect(inferences(seen)[0]!.body).not.toHaveProperty('response_format');
    expect(inferences(seen)[0]!.body.messages[0].content).toContain('"takeaways"');

    // Structured model still uses json_schema.
    expect(await completion('opencode', { model: 'structured-model' })).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
    expect(inferences(seen)[1]!.body.response_format?.type).toBe('json_schema');

    // Cold cache (after key reset): complete() fetches catalog once and still skips json_schema.
    await saveKey('opencode');
    expect(await completion('opencode', { model: 'plain-model' })).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
    expect(await completion('opencode', { model: 'plain-model' })).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
    expect(gets()).toHaveLength(2);
    expect(inferences(seen)).toHaveLength(4);
    expect(inferences(seen)[2]!.body).not.toHaveProperty('response_format');
    expect(inferences(seen)[3]!.body).not.toHaveProperty('response_format');
  });
});

test('Gemini catalog keeps text models, resolves defaults (helium for notes) and uses them when no model is chosen', async () => {
  await saveKey('gemini');
  const ids = ['models/gemini-3.5-flash-lite', 'models/gemini-3.1-flash-lite', 'models/gemini-3.8-flash', 'models/gemini-3.6-flash',
    'models/gemini-helium', 'models/gemini-3.5-flash-lite-preview', 'models/gemini-embedding-001', 'models/gemini-3.5-flash-tts', 'models/text-bison'];
  await withApi('gemini', (entry) => entry.method === 'GET' ? Response.json({ data: ids.map((id) => ({ id })) }) : chat(validText), async (seen) => {
    const catalog = await catalogOf();
    expect(catalog.models.filter((m) => m.provider === 'gemini').map((m) => m.slug).sort()).toEqual([
      'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.5-flash-lite-preview', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-helium',
    ]);
    expect(catalog.providers).toContainEqual({ provider: 'gemini', defaultModels: { extraction: 'gemini-3.5-flash-lite', notes: 'gemini-helium' } });
    seen.length = 0;
    await completion('gemini', { model: undefined });
    await completion('gemini', { model: undefined, task: 'field_notes' });
    expect(inferences(seen).map((entry) => entry.body.model)).toEqual(['gemini-3.5-flash-lite', 'gemini-helium']);
  });
});

test('Gemini notes default steps to the newest Flash, then Flash-Lite, and is absent when nothing fits', async () => {
  await saveKey('gemini');
  const status = async (ids: string[]) => {
    let found: unknown;
    await withApi('gemini', () => Response.json({ data: ids.map((id) => ({ id })) }), async () => {
      found = (await catalogOf()).providers.find((p) => p.provider === 'gemini');
    });
    return found;
  };
  expect(await status(['gemini-3.5-flash-lite', 'gemini-3.8-flash'])).toEqual({ provider: 'gemini', defaultModels: { extraction: 'gemini-3.5-flash-lite', notes: 'gemini-3.8-flash' } });
  expect(await status(['gemini-3.5-flash-lite'])).toEqual({ provider: 'gemini', defaultModels: { extraction: 'gemini-3.5-flash-lite', notes: 'gemini-3.5-flash-lite' } });
  expect(await status(['gemini-3.8-flash'])).toEqual({ provider: 'gemini', defaultModels: { extraction: 'gemini-3.8-flash', notes: 'gemini-3.8-flash' } });
  expect(await status(['gemini-helium'])).toEqual({ provider: 'gemini', defaultModels: { notes: 'gemini-helium' } });
  expect(await status(['gemini-4-neon'])).toEqual({ provider: 'gemini' });
  await withApi('gemini', (entry) => entry.method === 'GET' ? Response.json({ data: [{ id: 'gemini-helium' }] }) : chat(validText), async (seen) => {
    expect(await completion('gemini', { model: undefined })).toMatchObject({ type: 'error', code: 'model_not_found', message: expect.stringContaining('Choose a model in Settings') });
    expect(await completion('gemini', { model: undefined, task: 'field_notes' })).toMatchObject({ type: 'llm.complete' });
    expect(inferences(seen).map((entry) => entry.body.model)).toEqual(['gemini-helium']);
  });
  let reply: unknown;
  await withApi('gemini', () => Response.json({ data: [{ id: 'gemini-4-neon' }] }), async () => { reply = await completion('gemini', { model: undefined }); });
  expect(reply).toMatchObject({ type: 'error', code: 'model_not_found', message: expect.stringContaining('Choose a model in Settings') });
});

test('a catalog failure for one keyed provider does not hide the others', async () => {
  await saveKey('openrouter');
  await saveKey('gemini');
  await withApi('openrouter', () => Response.json({}, { status: 401 }), async () => {
    await withApi('gemini', () => Response.json({ data: [{ id: 'gemini-3.5-flash-lite' }] }), async () => {
      const catalog = await catalogOf();
      expect(catalog.providers).toContainEqual({ provider: 'openrouter', error: 'invalid_api_key' });
      expect(catalog.models.some((m) => m.provider === 'gemini')).toBe(true);
    });
  });
});

test('the audit guard denying dispatch sends nothing', async () => {
  await saveKey('openrouter');
  ctx.authorizeDispatch = async () => false;
  await withApi('openrouter', () => { throw new Error('unexpected'); }, async (seen) => {
    expect(await completion('openrouter', { auditId: crypto.randomUUID() })).toMatchObject({ type: 'error', code: 'dispatch_cancelled' });
    expect(seen).toEqual([]);
  });
});

test('a slow first attempt does not eat the repair attempt deadline', async () => {
  await saveKey('openrouter');
  const deadlines: number[] = [];
  const controllers: AbortController[] = [];
  ctx.timeoutSignal = (ms) => {
    deadlines.push(ms);
    const controller = new AbortController();
    controllers.push(controller);
    return controller.signal;
  };
  ctx.authorizeDispatch = async () => () => {
    if (controllers.length === 1) controllers[0]!.abort(new DOMException('deadline', 'TimeoutError'));
  };
  const replies = ['{"takeaways":["only one"]}', validText];
  await withApi('openrouter', () => chat(replies.shift()!), async (seen) => {
    expect(await completion('openrouter', { auditId: crypto.randomUUID() })).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
    expect(inferences(seen)).toHaveLength(2);
    expect(deadlines).toEqual([INFERENCE_DEADLINE_MS, INFERENCE_DEADLINE_MS]);
    expect(controllers[0]!.signal.aborted).toBe(true);
    expect(controllers[1]!.signal.aborted).toBe(false);
  });
});

test('Gemini caches the resolved catalog per key across completions and invalidates on key changes', async () => {
  await saveKey('gemini');
  let models = ['gemini-3.5-flash-lite', 'gemini-helium'];
  await withApi('gemini', (entry) => entry.method === 'GET' ? Response.json({ data: models.map((id) => ({ id })) }) : chat(validText), async (seen) => {
    const gets = () => seen.filter((entry) => entry.method === 'GET');
    expect(await completion('gemini', { model: undefined })).toMatchObject({ type: 'llm.complete' });
    expect(await completion('gemini', { model: undefined, task: 'field_notes' })).toMatchObject({ type: 'llm.complete' });
    expect(gets()).toHaveLength(1);
    expect(inferences(seen).map((entry) => entry.body.model)).toEqual(['gemini-3.5-flash-lite', 'gemini-helium']);

    // Saving a key invalidates the cached default so the next completion refetches.
    models = ['gemini-3.8-flash'];
    await send('keys.set', { provider: 'gemini', key: keyOf('gemini') });
    expect(await completion('gemini', { model: undefined })).toMatchObject({ type: 'llm.complete' });
    expect(gets()).toHaveLength(2);
    expect(inferences(seen).at(-1)!.body.model).toBe('gemini-3.8-flash');

    // Removing and re-saving a key also invalidates, and llm.models warms the cache for complete().
    models = ['gemini-3.5-flash-lite'];
    await send('keys.delete', { provider: 'gemini' });
    await saveKey('gemini');
    await catalogOf();
    expect(gets()).toHaveLength(3);
    expect(await completion('gemini', { model: undefined })).toMatchObject({ type: 'llm.complete' });
    expect(gets()).toHaveLength(3);
    expect(inferences(seen).at(-1)!.body.model).toBe('gemini-3.5-flash-lite');
  });
});
