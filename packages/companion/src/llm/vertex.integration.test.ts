import { afterEach, beforeEach, expect, test } from 'bun:test';
import { CompanionResponse, type CompanionEvent, type ModelAttemptResult, type ModelDispatch } from '@trailmap/shared';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { disposeGoogleCloudAuth } from '../auth/google';
import {
  MOCK_GOOGLE_CLIENT_ID,
  MOCK_GOOGLE_CLIENT_SECRET,
  MOCK_GOOGLE_EMAIL,
  startMockGoogleOAuth,
} from '../auth/mock-google-oauth';
import { handleMessage, type CompanionContext } from '../handle';
import { FileSecretStore } from '../secrets';
import { INFERENCE_DEADLINE_MS } from './http';

const FIXED_NOW = Date.UTC(2026, 11, 21, 8, 0, 0);
const FAKE_VERTEX_KEY = 'AQ.fixture-only-vertex-key';
const schema = {
  type: 'object',
  properties: { takeaways: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 5 } },
  required: ['takeaways'],
  additionalProperties: false,
};
const relaxed = {
  type: 'object',
  properties: { takeaways: { type: 'array', items: { type: 'string' } } },
  required: ['takeaways'],
  additionalProperties: false,
};
const validText = '{"takeaways":["CRDTs merge concurrent edits.","Tombstones track deletions."]}';
const vertexReply = (text: string, finishReason = 'STOP', extraParts: Array<Record<string, unknown>> = []) => Response.json({
  candidates: [{ finishReason, content: { role: 'model', parts: [...extraParts, { text }] } }],
});

let dir: string;
let mock: ReturnType<typeof startMockGoogleOAuth>;
let nowMs: number;
let logs: string[];
let events: CompanionEvent[];
let ctx: CompanionContext;

function makeContext(envOverrides: Record<string, string | undefined> = {}): CompanionContext {
  return {
    env: {
      TRAILMAP_GOOGLE_AUTH_BASE_URL: mock.origin,
      TRAILMAP_GOOGLE_CRM_BASE_URL: mock.origin,
      TRAILMAP_GOOGLE_OAUTH_CLIENT_ID: MOCK_GOOGLE_CLIENT_ID,
      TRAILMAP_GOOGLE_OAUTH_CLIENT_SECRET: MOCK_GOOGLE_CLIENT_SECRET,
      ...envOverrides,
    },
    secrets: new FileSecretStore(join(dir, 'secrets.json')),
    log: (line) => logs.push(line),
    emit: (event) => events.push(event),
    now: () => nowMs,
  };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'trailmap-vertex-'));
  mock = startMockGoogleOAuth();
  nowMs = FIXED_NOW;
  logs = [];
  events = [];
  ctx = makeContext();
});

afterEach(async () => {
  disposeGoogleCloudAuth(ctx);
  await mock.server.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

const send = (type: string, payload = {}, target = ctx) => handleMessage({ type, id: 'test', ...payload }, target);

async function completeSignIn(target = ctx) {
  const start = await send('google.signIn', {}, target);
  expect(start.type).toBe('google.signIn');
  if (start.type !== 'google.signIn') throw new Error('Expected google.signIn');
  const res = await fetch(start.url);
  expect(res.status).toBe(200);
  expect(await res.text()).toContain('Signed in');
  return start.url;
}

interface SeenVertex {
  method: string;
  path: string;
  query: string;
  auth: string | null;
  apiKey: string | null;
  userProject: string | null;
  body: any;
}

async function withVertex(
  handler: (seen: SeenVertex, count: number) => Response | Promise<Response>,
  run: (seen: SeenVertex[]) => Promise<void>,
  target = ctx,
) {
  const seen: SeenVertex[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      const url = new URL(request.url);
      const raw = await request.text();
      const entry: SeenVertex = {
        method: request.method,
        path: url.pathname,
        query: url.search,
        auth: request.headers.get('authorization'),
        apiKey: request.headers.get('x-goog-api-key'),
        userProject: request.headers.get('x-goog-user-project'),
        body: raw ? JSON.parse(raw) : undefined,
      };
      seen.push(entry);
      return handler(entry, seen.length);
    },
  });
  target.env.TRAILMAP_VERTEX_BASE_URL = server.url.origin;
  try {
    await run(seen);
  } finally {
    await server.stop(true);
  }
}

const completeVertex = (payload = {}, target = ctx) => send('llm.complete', {
  provider: 'vertex',
  task: 'page_enrichment',
  input: 'This Page explains CRDT tombstones.',
  instructions: 'Extract takeaways.',
  schema,
  schemaName: 'page_enrichment',
  model: 'gemini-3.5-flash-lite',
  ...payload,
}, target);

test('companion.hello advertises vertexProvider capability flag', async () => {
  expect(await send('companion.hello')).toMatchObject({
    type: 'companion.hello',
    keyedProviders: true,
    vertexProvider: true,
  });
});

test('sign-in returns PKCE URL using runtime client override, exchanges code, emits completion, remembers project across restart, and refreshes expired token', async () => {
  const customId = 'fork-client-id.apps.googleusercontent.com';
  const customSecret = 'fork-client-secret';
  disposeGoogleCloudAuth(ctx);
  ctx = makeContext({
    TRAILMAP_GOOGLE_OAUTH_CLIENT_ID: customId,
    TRAILMAP_GOOGLE_OAUTH_CLIENT_SECRET: customSecret,
  });

  const authUrl = new URL(await completeSignIn());
  expect(authUrl.searchParams.get('client_id')).toBe(customId);
  expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
  expect(authUrl.searchParams.get('access_type')).toBe('offline');
  expect(mock.exchanges[0]?.get('client_id')).toBe(customId);
  expect(mock.exchanges[0]?.get('client_secret')).toBe(customSecret);
  expect(events.some((e) => e.name === 'google.completed')).toBe(true);

  expect(await send('google.status')).toEqual({
    type: 'google.status',
    id: 'test',
    configured: true,
    signedIn: true,
    email: MOCK_GOOGLE_EMAIL,
    projectId: null,
    signingIn: false,
  });

  expect(await send('google.projects')).toEqual({
    type: 'google.projects',
    id: 'test',
    projects: [
      { projectId: 'trailmap-prod-1', displayName: 'Trailmap Prod' },
      { projectId: 'trailmap-dev-2', displayName: 'Trailmap Dev' },
    ],
  });

  expect(await send('google.setProject', { projectId: 'trailmap-prod-1' })).toEqual({
    type: 'google.setProject',
    id: 'test',
    projectId: 'trailmap-prod-1',
  });

  // Companion restart: fresh context sharing only the secret store remembers sign-in and project.
  const restarted = makeContext({
    TRAILMAP_GOOGLE_OAUTH_CLIENT_ID: customId,
    TRAILMAP_GOOGLE_OAUTH_CLIENT_SECRET: customSecret,
  });
  try {
    expect(await send('google.status', {}, restarted)).toMatchObject({
      signedIn: true,
      email: MOCK_GOOGLE_EMAIL,
      projectId: 'trailmap-prod-1',
    });

    // Advance clock past expiry so the next Vertex call refreshes the OAuth token automatically.
    nowMs = FIXED_NOW + 3_700_000;
    await withVertex(() => vertexReply(validText), async (seen) => {
      expect(await completeVertex({}, restarted)).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
      expect(seen[0]).toMatchObject({
        method: 'POST',
        path: '/v1/projects/trailmap-prod-1/locations/global/publishers/google/models/gemini-3.5-flash-lite:generateContent',
        auth: 'Bearer google-access-1',
        apiKey: null,
      });
    }, restarted);
    expect(mock.exchanges.at(-1)?.get('grant_type')).toBe('refresh_token');
    expect(mock.exchanges.at(-1)?.get('refresh_token')).toBe('google-refresh-0');
  } finally {
    disposeGoogleCloudAuth(restarted);
  }

  expect(logs.join('\n')).not.toMatch(/google-access|google-refresh|cloud-user@example|fork-client-secret|CRDT|takeaways/);
});

test('typed project ID works even when project listing fails', async () => {
  await completeSignIn();
  mock.behavior.projectsStatus = 403;
  expect(await send('google.projects')).toMatchObject({ type: 'error', code: 'auth_unavailable' });
  expect(await send('google.setProject', { projectId: 'typed-project-99' })).toEqual({
    type: 'google.setProject',
    id: 'test',
    projectId: 'typed-project-99',
  });
  expect(await send('google.status')).toMatchObject({ signedIn: true, projectId: 'typed-project-99' });
});

test('sign-out revokes token and reports when revocation is not confirmed', async () => {
  await completeSignIn();
  expect(await send('google.signOut')).toEqual({ type: 'google.signOut', id: 'test', revocationConfirmed: true });
  expect(mock.revocations).toHaveLength(1);
  expect(mock.revocations[0]?.get('token')).toBe('google-refresh-0');
  expect(await send('google.status')).toMatchObject({ signedIn: false, email: null, projectId: null });

  // When Google does not confirm revocation (e.g. 400 invalid_token), signOut still clears local state and reports false.
  mock.behavior.revokeStatus = 400;
  await completeSignIn();
  expect(await send('google.signOut')).toEqual({ type: 'google.signOut', id: 'test', revocationConfirmed: false });
  expect(await send('google.status')).toMatchObject({ signedIn: false, email: null, projectId: null });
});

test('API key alone works; with both sign-in and key, sign-in is used; after sign-out, key is used; failing sign-in never falls back to key', async () => {
  await send('keys.set', { provider: 'vertex', key: FAKE_VERTEX_KEY });
  expect(await send('keys.status', { provider: 'vertex' })).toEqual({ type: 'keys.status', id: 'test', keySet: true });

  // 1. API key alone: uses express endpoint and x-goog-api-key header.
  await withVertex((entry) => {
    if (entry.path.endsWith(':countTokens')) return Response.json({ totalTokens: 1 });
    return vertexReply(validText);
  }, async (seen) => {
    const catalog = CompanionResponse.parse(await send('llm.models'));
    expect(catalog.type).toBe('llm.models');
    if (catalog.type === 'llm.models') {
      expect(catalog.providers).toContainEqual({
        provider: 'vertex',
        defaultModels: { extraction: 'gemini-3.5-flash-lite', notes: 'gemini-helium' },
      });
    }
    expect(await completeVertex()).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
    const gen = seen.find((entry) => entry.path.endsWith(':generateContent'))!;
    expect(gen).toMatchObject({
      path: '/v1/publishers/google/models/gemini-3.5-flash-lite:generateContent',
      apiKey: FAKE_VERTEX_KEY,
      auth: null,
    });
  });

  // 2. With both sign-in and key saved: sign-in is used, key is ignored.
  await completeSignIn();
  await send('google.setProject', { projectId: 'trailmap-prod-1' });
  await withVertex(() => vertexReply(validText), async (seen) => {
    expect(await completeVertex()).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      path: '/v1/projects/trailmap-prod-1/locations/global/publishers/google/models/gemini-3.5-flash-lite:generateContent',
      auth: 'Bearer google-access-0',
      apiKey: null,
    });
  });

  // 3. A failing signed-in request NEVER retries with the saved API key.
  await withVertex(() => Response.json({
    error: {
      code: 403, status: 'PERMISSION_DENIED', message: 'Vertex AI API has not been used in project trailmap-prod-1 before or it is disabled.',
      details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED', metadata: { service: 'aiplatform.googleapis.com', consumer: 'projects/trailmap-prod-1' } }],
    },
  }, { status: 403 }), async (seen) => {
    expect(await completeVertex()).toMatchObject({ type: 'error', code: 'api_not_enabled', projectId: 'trailmap-prod-1' });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.apiKey).toBeNull();
  });

  // 4. After sign-out, the saved API key is used again.
  await send('google.signOut');
  await withVertex(() => vertexReply(validText), async (seen) => {
    expect(await completeVertex()).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      path: '/v1/publishers/google/models/gemini-3.5-flash-lite:generateContent',
      apiKey: FAKE_VERTEX_KEY,
      auth: null,
    });
  });
});

test('no OAuth client configured disables sign-in while API key still works', async () => {
  disposeGoogleCloudAuth(ctx);
  ctx = makeContext({
    TRAILMAP_GOOGLE_OAUTH_CLIENT_ID: '',
    TRAILMAP_GOOGLE_OAUTH_CLIENT_SECRET: '',
  });
  expect(await send('google.status')).toEqual({
    type: 'google.status',
    id: 'test',
    configured: false,
    signedIn: false,
    email: null,
    projectId: null,
    signingIn: false,
  });
  expect(await send('google.signIn')).toMatchObject({ type: 'error', code: 'auth_unavailable' });
  expect(await send('llm.models')).toMatchObject({
    providers: expect.arrayContaining([{ provider: 'vertex', error: 'api_key_missing' }]),
  });

  await send('keys.set', { provider: 'vertex', key: FAKE_VERTEX_KEY });
  await withVertex(() => vertexReply(validText), async (seen) => {
    expect(await completeVertex()).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
    expect(seen[0]!.apiKey).toBe(FAKE_VERTEX_KEY);
  });
});

test('OAuth catalog filters to Gemini text models only, excludes partner models, and resolves defaults', async () => {
  await completeSignIn();
  await send('google.setProject', { projectId: 'trailmap-prod-1' });
  await withVertex((entry) => {
    expect(entry.path).toBe('/v1beta1/publishers/google/models');
    expect(entry.userProject).toBe('trailmap-prod-1');
    return Response.json({
      publisherModels: [
        { name: 'publishers/google/models/gemini-3.5-flash-lite' },
        { name: 'publishers/google/models/gemini-helium' },
        { name: 'publishers/google/models/gemini-3.8-flash' },
        { name: 'publishers/google/models/gemini-embedding-001' },
        { name: 'publishers/google/models/gemini-2.5-flash-tts' },
        { name: 'publishers/anthropic/models/claude-sonnet-4' },
        { name: 'publishers/meta/models/llama-4-maverick' },
      ],
    });
  }, async () => {
    const reply = CompanionResponse.parse(await send('llm.models'));
    expect(reply.type).toBe('llm.models');
    if (reply.type === 'llm.models') {
      const vertexModels = reply.models.filter((m) => 'provider' in m && m.provider === 'vertex').map((m) => m.slug);
      expect(vertexModels).toEqual(['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-3.8-flash']);
      expect(reply.providers).toContainEqual({
        provider: 'vertex',
        defaultModels: { extraction: 'gemini-3.5-flash-lite', notes: 'gemini-helium' },
      });
    }
  });
});

test('schema output, one audited repair, truncation, and plain-instruction fallback with deterministic deadlines', async () => {
  await completeSignIn();
  await send('google.setProject', { projectId: 'trailmap-prod-1' });
  const audits: ModelDispatch[] = [];
  const finishes: ModelAttemptResult[] = [];
  const deadlines: number[] = [];
  ctx.authorizeDispatch = async (_id, dispatch) => {
    audits.push(dispatch);
    return (result) => { finishes.push(result); };
  };
  ctx.timeoutSignal = (ms) => {
    deadlines.push(ms);
    return new AbortController().signal;
  };

  // 1. Valid schema output (ignoring thought parts) + audited dispatch & finish.
  await withVertex(() => vertexReply(validText, 'STOP', [{ text: 'thinking...', thought: true }]), async (seen) => {
    expect(await completeVertex({ auditId: crypto.randomUUID() })).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
    expect(seen[0]!.body).toEqual({
      systemInstruction: { parts: [{ text: 'Extract takeaways.' }] },
      contents: [{ role: 'user', parts: [{ text: 'This Page explains CRDT tombstones.' }] }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: relaxed },
    });
  });
  expect(audits).toEqual([{
    provider: 'Gemini platform (Vertex AI)',
    model: 'gemini-3.5-flash-lite',
    instructions: 'Extract takeaways.',
    input: [{ role: 'user', content: 'This Page explains CRDT tombstones.' }],
  }]);
  expect(finishes).toEqual([{ outcome: 'succeeded', output: JSON.parse(validText) }]);
  expect(deadlines).toEqual([INFERENCE_DEADLINE_MS]);

  // 2. Invalid schema output triggers one audited repair; truncation counts as invalid.
  audits.length = 0;
  finishes.length = 0;
  const replies = [vertexReply('{"takeaways":["only one"]}'), vertexReply(validText)];
  await withVertex(() => replies.shift()!, async (seen) => {
    expect(await completeVertex({ auditId: crypto.randomUUID() })).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
    expect(seen).toHaveLength(2);
    expect(audits).toHaveLength(2);
    expect(audits[1]!.instructions).toContain('did not match the schema');
    expect(finishes).toEqual([
      { outcome: 'failed', errorCode: 'invalid_output', output: '{"takeaways":["only one"]}' },
      { outcome: 'succeeded', output: JSON.parse(validText) },
    ]);
  });

  await withVertex(() => vertexReply(validText, 'MAX_TOKENS'), async () => {
    expect(await completeVertex()).toMatchObject({ type: 'error', code: 'invalid_output' });
  });

  // 3. 400 rejecting responseJsonSchema falls back to plain-instruction JSON mode.
  const fallbackReplies = [
    Response.json({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'responseJsonSchema is not supported' } }, { status: 400 }),
    vertexReply(validText),
  ];
  await withVertex(() => fallbackReplies.shift()!, async (seen) => {
    expect(await completeVertex()).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
    expect(seen).toHaveLength(2);
    expect(seen[1]!.body.generationConfig).toEqual({ responseMimeType: 'application/json' });
    expect(seen[1]!.body.systemInstruction.parts[0].text).toContain('"minItems":2');
  });
});

test('error mapping covers API not enabled (with project), billing, permission, unknown model, rate limit, 5xx, unreachable, and logs stay secret-free', async () => {
  await completeSignIn();
  await send('google.setProject', { projectId: 'trailmap-prod-1' });

  const cases: Array<{ name: string; res: () => Response; expected: Record<string, unknown> }> = [
    {
      name: 'SERVICE_DISABLED -> api_not_enabled with projectId',
      res: () => Response.json({
        error: {
          code: 403, status: 'PERMISSION_DENIED', message: 'Vertex AI API has not been used in project trailmap-prod-1',
          details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED', metadata: { service: 'aiplatform.googleapis.com', consumer: 'projects/trailmap-prod-1' } }],
        },
      }, { status: 403 }),
      expected: { type: 'error', code: 'api_not_enabled', projectId: 'trailmap-prod-1' },
    },
    {
      name: 'BILLING_DISABLED -> provider_quota_exceeded',
      res: () => Response.json({
        error: {
          code: 403, status: 'PERMISSION_DENIED', message: 'Billing must be enabled',
          details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'BILLING_DISABLED' }],
        },
      }, { status: 403 }),
      expected: { type: 'error', code: 'provider_quota_exceeded' },
    },
    {
      name: '403 IAM permission -> provider_rejected',
      res: () => Response.json({ error: { code: 403, status: 'PERMISSION_DENIED', message: 'IAM permission denied' } }, { status: 403 }),
      expected: { type: 'error', code: 'provider_rejected' },
    },
    {
      name: '404 unknown model -> model_not_found',
      res: () => Response.json({ error: { code: 404, status: 'NOT_FOUND', message: 'Model not found' } }, { status: 404 }),
      expected: { type: 'error', code: 'model_not_found' },
    },
    {
      name: '429 with Retry-After -> provider_rate_limited with retryAfterMs',
      res: () => Response.json({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' } }, { status: 429, headers: { 'retry-after': '17' } }),
      expected: { type: 'error', code: 'provider_rate_limited', retryAfterMs: 17_000 },
    },
    {
      name: '503 -> usage_unavailable',
      res: () => Response.json({ error: { code: 503, status: 'UNAVAILABLE', message: 'Try again' } }, { status: 503 }),
      expected: { type: 'error', code: 'usage_unavailable' },
    },
  ];

  for (const c of cases) {
    await withVertex(c.res, async () => {
      expect(await completeVertex()).toMatchObject(c.expected);
    });
  }

  // Catalog also carries projectId on api_not_enabled.
  await withVertex(() => Response.json({
    error: {
      code: 403, status: 'PERMISSION_DENIED', message: 'API disabled',
      details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED', metadata: { service: 'aiplatform.googleapis.com', consumer: 'projects/trailmap-prod-1' } }],
    },
  }, { status: 403 }), async () => {
    expect(await send('llm.models')).toMatchObject({
      providers: expect.arrayContaining([{ provider: 'vertex', error: 'api_not_enabled', projectId: 'trailmap-prod-1' }]),
    });
  });

  // Unreachable endpoint.
  ctx.env.TRAILMAP_VERTEX_BASE_URL = 'http://127.0.0.1:1';
  expect(await completeVertex()).toMatchObject({ type: 'error', code: 'provider_unreachable' });

  // Non-billing 400 FAILED_PRECONDITION maps to provider_rejected, not provider_quota_exceeded.
  await withVertex(() => Response.json({
    error: { code: 400, status: 'FAILED_PRECONDITION', message: 'Requested feature is not available' },
  }, { status: 400 }), async () => {
    expect(await completeVertex()).toMatchObject({ type: 'error', code: 'provider_rejected' });
  });

  // API-key mode: 401 and 403 map to invalid_api_key and never leak the key, instructions, or input into logs.
  await send('google.signOut');
  await send('keys.set', { provider: 'vertex', key: FAKE_VERTEX_KEY });
  for (const status of [401, 403] as const) {
    await withVertex(() => Response.json({
      error: { code: status, status: status === 401 ? 'UNAUTHENTICATED' : 'PERMISSION_DENIED', message: `Bad key ${FAKE_VERTEX_KEY}` },
    }, { status }), async () => {
      expect(await completeVertex()).toMatchObject({ type: 'error', code: 'invalid_api_key' });
    });
  }

  // Secret hygiene check across every failure log line (both OAuth and API-key modes).
  const combinedLogs = logs.join('\n');
  expect(combinedLogs).toContain('provider=vertex');
  expect(combinedLogs).toContain('code=invalid_api_key');
  expect(combinedLogs).not.toMatch(/google-access|google-refresh|AQ\.fixture|cloud-user@example|CRDT|takeaways/);
});

test('expired or revoked OAuth session never silently falls back to a saved API key until explicit sign-out', async () => {
  await send('keys.set', { provider: 'vertex', key: FAKE_VERTEX_KEY });
  await completeSignIn();
  await send('google.setProject', { projectId: 'trailmap-prod-1' });

  // Expire token and make refresh fail with invalid_grant.
  nowMs = FIXED_NOW + 3_700_000;
  mock.behavior.refreshError = 'invalid_grant';
  await withVertex(() => { throw new Error('must not fall back to API key'); }, async (seen) => {
    expect(await completeVertex()).toMatchObject({ type: 'error', code: 'not_signed_in' });
    // Consecutive request MUST also fail with not_signed_in, never falling through to the saved API key.
    expect(await completeVertex()).toMatchObject({ type: 'error', code: 'not_signed_in' });
    expect(await send('llm.models')).toMatchObject({
      providers: expect.arrayContaining([{ provider: 'vertex', error: 'not_signed_in' }]),
    });
    expect(seen).toEqual([]);
  });
  expect(await send('google.status')).toMatchObject({ signedIn: false, sessionExpired: true, email: null, projectId: null });

  // Explicit sign-out removes the Google account record, re-enabling the saved API key.
  expect(await send('google.signOut')).toEqual({ type: 'google.signOut', id: 'test', revocationConfirmed: true });
  expect(await send('google.status')).toMatchObject({ signedIn: false, email: null, projectId: null });
  await withVertex(() => vertexReply(validText), async (seen) => {
    expect(await completeVertex()).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
    expect(seen[0]!.apiKey).toBe(FAKE_VERTEX_KEY);
  });
});

test('HTTP 401 from Vertex AI in OAuth mode refreshes once and recovers, or invalidates the session without key fallback', async () => {
  await send('keys.set', { provider: 'vertex', key: FAKE_VERTEX_KEY });
  await completeSignIn();
  await send('google.setProject', { projectId: 'trailmap-prod-1' });

  // Case 1: first request gets 401 on stale access token -> forces refresh -> retries and succeeds.
  await withVertex((entry) => {
    if (entry.auth === 'Bearer google-access-0') {
      return Response.json({ error: { code: 401, status: 'UNAUTHENTICATED', message: 'Token revoked' } }, { status: 401 });
    }
    return vertexReply(validText);
  }, async (seen) => {
    expect(await completeVertex()).toMatchObject({ type: 'llm.complete', output: JSON.parse(validText) });
    expect(seen).toHaveLength(2);
    expect(seen[0]!.auth).toBe('Bearer google-access-0');
    expect(seen[1]!.auth).toBe('Bearer google-access-1');
    expect(seen.every((entry) => entry.apiKey === null)).toBe(true);
  });

  // Case 2: Vertex keeps returning 401 even after refresh -> invalidates session so google.status matches not_signed_in, with zero key fallback.
  await withVertex(() => Response.json({ error: { code: 401, status: 'UNAUTHENTICATED', message: 'Still rejected' } }, { status: 401 }), async (seen) => {
    expect(await completeVertex()).toMatchObject({ type: 'error', code: 'not_signed_in' });
    expect(seen).toHaveLength(2);
    expect(seen.every((entry) => entry.apiKey === null)).toBe(true);
  });
  expect(await send('google.status')).toMatchObject({ signedIn: false, sessionExpired: true });
});
