import { createHash } from 'node:crypto';
import { GoogleProjectId, LLM_PROVIDER_NAMES, LlmModel, llmTaskGroup, type LlmCompletion } from '@trailmap/shared';
import { z } from 'zod';
import { GoogleAuthError, getGoogleCloudAuth } from '../auth/google';
import type { CompanionContext } from '../handle';
import { decoderSchema } from './decoder-schema';
import { isGeminiTextModel, resolveGeminiDefault } from './gemini-default';
import { CATALOG_DEADLINE_MS, INFERENCE_DEADLINE_MS, JSON_HEADERS, requestJson, retryAfterMs, runDispatch } from './http';
import { invalidOutput, keyAccount, LlmFailure, outputValidator, type LlmProvider } from './provider';

const label = LLM_PROVIDER_NAMES.vertex;
const VERTEX_BASE_URL = 'https://aiplatform.googleapis.com';
const MAX_REPLY_CHARS = 1_048_576;
const MAX_MODEL_PAGES = 5;
const SCHEMA_WORDS = /responseJsonSchema|response_json_schema|responseSchema|response_schema|responseMimeType|response_mime_type|schema/i;

/**
 * Built-in Gemini model catalog for Vertex AI API-key mode.
 * `GET /v1beta1/publishers/google/models` rejects API keys (verified 2026-12-21; see docs/notes/research/vertex-ai.md §2, §5),
 * so API-key mode probes `:countTokens` to verify the key and serves this fixed first-party Gemini list.
 */
export const VERTEX_KEY_MODELS: readonly LlmModel[] = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
].map((slug) => ({ slug, displayName: slug }));

const VERTEX_PROBE_MODEL = VERTEX_KEY_MODELS[0]!.slug;

class SchemaRejected extends LlmFailure {}
class OAuthUnauthorized extends LlmFailure {}

const ErrorInfo = z.looseObject({
  '@type': z.string().optional(),
  reason: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const GoogleErrorBody = z.looseObject({
  error: z.looseObject({
    code: z.number().optional(),
    message: z.string().optional(),
    status: z.string().optional(),
    details: z.array(z.unknown()).optional(),
  }),
});

const PublisherModelsResponse = z.looseObject({
  publisherModels: z.array(z.looseObject({
    name: z.string().optional(),
  })).optional(),
  nextPageToken: z.string().optional(),
});

const GenerateContentResponse = z.looseObject({
  candidates: z.array(z.looseObject({
    finishReason: z.string().optional(),
    content: z.looseObject({
      parts: z.array(z.looseObject({
        text: z.string().optional(),
        thought: z.boolean().optional(),
      })).optional(),
    }).optional(),
  })).optional(),
});

type Credential =
  | { mode: 'oauth'; token: string; projectId: string }
  | { mode: 'api_key'; key: string };

interface CachedCatalog {
  cacheKey: string;
  models: readonly LlmModel[];
}

interface VertexCacheState {
  entry?: CachedCatalog;
  version: number;
}

const cacheByContext = new WeakMap<CompanionContext, VertexCacheState>();

function cacheState(ctx: CompanionContext): VertexCacheState {
  let state = cacheByContext.get(ctx);
  if (!state) {
    state = { version: 0 };
    cacheByContext.set(ctx, state);
  }
  return state;
}

export function invalidateVertexCache(ctx: CompanionContext): void {
  const state = cacheByContext.get(ctx);
  if (!state) return;
  state.entry = undefined;
  state.version += 1;
}

function credentialCacheKey(base: string, cred: Credential): string {
  if (cred.mode === 'oauth') return `oauth:${base}:${cred.projectId}`;
  return `key:${base}:${createHash('sha256').update(cred.key).digest('hex')}`;
}

interface ParsedGoogleError {
  message: string;
  status?: string;
  reason?: string;
  service?: string;
  consumerProject?: string;
}

function parseGoogleError(body: unknown): ParsedGoogleError {
  const root: unknown = Array.isArray(body) ? body[0] : body;
  const parsed = GoogleErrorBody.safeParse(root);
  if (!parsed.success) return { message: '' };
  const err = parsed.data.error;
  let reason: string | undefined;
  let service: string | undefined;
  let consumerProject: string | undefined;
  for (const detail of err.details ?? []) {
    const info = ErrorInfo.safeParse(detail);
    if (!info.success) continue;
    if (info.data.reason) reason ??= info.data.reason;
    const svc = info.data.metadata?.service;
    if (typeof svc === 'string') service ??= svc;
    const consumer = info.data.metadata?.consumer;
    if (typeof consumer === 'string' && consumer.startsWith('projects/')) {
      const parsedId = GoogleProjectId.safeParse(consumer.slice('projects/'.length));
      if (parsedId.success) consumerProject ??= parsedId.data;
    }
  }
  return { message: err.message ?? '', status: err.status, reason, service, consumerProject };
}

function mapVertexError(
  status: number,
  body: unknown,
  retryHeader: string | null,
  cred: Credential,
  now: number,
  detectSchemaRejection = false,
): LlmFailure {
  const error = parseGoogleError(body);
  if (detectSchemaRejection && status === 400 && SCHEMA_WORDS.test(error.message)) {
    return new SchemaRejected('provider_rejected', `${label} does not accept schema-constrained output for this model.`);
  }
  const projectId = cred.mode === 'oauth' ? cred.projectId : error.consumerProject;
  if (
    status === 403 && (
      error.reason === 'SERVICE_DISABLED'
      || /aiplatform\.googleapis\.com.*(not been used|is disabled|has not been enabled)/i.test(error.message)
      || /vertex ai api has not been used|api is not enabled/i.test(error.message)
    )
  ) {
    return new LlmFailure(
      'api_not_enabled',
      projectId ? `Vertex AI API is not enabled in project ${projectId}.` : 'Vertex AI API is not enabled in this Google Cloud project.',
      projectId ? { projectId } : {},
    );
  }
  if (
    status === 402
    || (status === 403 && error.reason === 'BILLING_DISABLED')
    || ((status === 400 || status === 403) && /billing/i.test(error.message))
  ) {
    return new LlmFailure('provider_quota_exceeded', `Check billing for ${label}.`);
  }
  if (status === 401 || (status === 400 && /valid API key/i.test(error.message))) {
    return cred.mode === 'oauth'
      ? new OAuthUnauthorized('not_signed_in', 'Your Google Cloud session ended. Sign in again in Trailmap Settings.')
      : new LlmFailure('invalid_api_key', `${label} did not accept the saved API key.`);
  }
  if (status === 403) {
    return cred.mode === 'oauth'
      ? new LlmFailure('provider_rejected', `${label} refused this request. Check your Google Cloud project permissions.`)
      : new LlmFailure('invalid_api_key', `${label} did not accept the saved API key or its permissions.`);
  }
  if (status === 404) {
    return new LlmFailure('model_not_found', `The selected ${label} model is not available.`);
  }
  if (status === 429) {
    return new LlmFailure('provider_rate_limited', `${label} is rate limiting requests. Try again later.`, {
      retryAfterMs: retryAfterMs(retryHeader, now) ?? 60_000,
    });
  }
  if (status >= 500) {
    return new LlmFailure('usage_unavailable', `${label} is temporarily unavailable.`);
  }
  return new LlmFailure('provider_rejected', `${label} rejected the model request.`);
}

function extractReply(body: unknown): { text?: string; finish?: string } {
  const parsed = GenerateContentResponse.safeParse(body);
  if (!parsed.success) return {};
  const candidate = parsed.data.candidates?.[0];
  if (!candidate) return {};
  const parts = candidate.content?.parts ?? [];
  const chunks: string[] = [];
  for (const part of parts) {
    if (part.thought === true) continue;
    if (typeof part.text === 'string') chunks.push(part.text);
  }
  return {
    text: chunks.length > 0 ? chunks.join('') : undefined,
    finish: candidate.finishReason?.toUpperCase(),
  };
}

export function vertexProvider(ctx: CompanionContext): LlmProvider {
  const now = ctx.now ?? Date.now;
  const base = (ctx.env.TRAILMAP_VERTEX_BASE_URL ?? VERTEX_BASE_URL).replace(/\/+$/, '');
  const account = keyAccount('vertex');
  const google = getGoogleCloudAuth(ctx);

  function mapGoogleAuthFailure(error: unknown): never {
    if (error instanceof GoogleAuthError) {
      if (error.code === 'auth_required') {
        throw new LlmFailure('not_signed_in', error.message).diagnose('not_signed_in', error.status);
      }
      throw new LlmFailure('usage_unavailable', error.message).diagnose('auth_unavailable', error.status);
    }
    throw new LlmFailure('usage_unavailable', 'Could not read Google Cloud credentials.').diagnose('auth_unavailable');
  }

  async function refreshOAuthOrInvalidate(failedToken: string): Promise<Extract<Credential, { mode: 'oauth' }>> {
    let creds: { token: string; projectId: string | null };
    try {
      creds = await google.forceRefreshCredentials(failedToken);
    } catch (error) {
      mapGoogleAuthFailure(error);
    }
    if (!creds.projectId) {
      throw new LlmFailure('project_required', 'Choose a Google Cloud project in Trailmap Settings.');
    }
    return { mode: 'oauth', token: creds.token, projectId: creds.projectId };
  }

  /**
   * Credential precedence: while signed in to Google Cloud (or after an expired/revoked session
   * before explicit sign-out), OAuth is always used and any saved API key is ignored.
   * A failing signed-in lookup or request never falls back to the API key.
   */
  async function resolveCredential(): Promise<Credential> {
    if (await google.usesGoogleAccount()) {
      let creds: { token: string; projectId: string | null };
      try {
        creds = await google.getCredentials();
      } catch (error) {
        mapGoogleAuthFailure(error);
      }
      if (!creds.projectId) {
        throw new LlmFailure('project_required', 'Choose a Google Cloud project in Trailmap Settings.');
      }
      return { mode: 'oauth', token: creds.token, projectId: creds.projectId };
    }
    const key = await ctx.secrets.get(account);
    if (key) return { mode: 'api_key', key };
    if (google.isConfigured()) {
      throw new LlmFailure('not_signed_in', 'Sign in with Google Cloud or save a Gemini platform (Vertex AI) API key in Trailmap Settings.');
    }
    throw new LlmFailure('api_key_missing', 'Save a Gemini platform (Vertex AI) API key in Trailmap Settings.');
  }

  async function catalog(cred: Credential, retriedAuth = false): Promise<LlmModel[]> {
    const state = cacheState(ctx);
    const version = state.version;
    const cacheKey = credentialCacheKey(base, cred);
    const signal = AbortSignal.timeout(CATALOG_DEADLINE_MS);

    if (cred.mode === 'api_key') {
      await requestJson(
        label,
        `${base}/v1/publishers/google/models/${encodeURIComponent(VERTEX_PROBE_MODEL)}:countTokens`,
        {
          method: 'POST',
          signal,
          headers: { ...JSON_HEADERS, 'x-goog-api-key': cred.key },
          body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'ping' }] }] }),
        },
        (res, errBody) => mapVertexError(res.status, errBody, res.headers.get('retry-after'), cred, now()),
      );
      const models = [...VERTEX_KEY_MODELS];
      if (state.version === version) state.entry = { cacheKey, models };
      return models;
    }

    const unique = new Map<string, LlmModel>();
    let pageToken: string | undefined;
    try {
      for (let page = 0; page < MAX_MODEL_PAGES; page += 1) {
        const url = new URL(`${base}/v1beta1/publishers/google/models`);
        url.searchParams.set('pageSize', '100');
        if (pageToken) url.searchParams.set('pageToken', pageToken);
        const { body, status } = await requestJson(
          label,
          url.href,
          {
            signal,
            headers: {
              authorization: `Bearer ${cred.token}`,
              'x-goog-user-project': cred.projectId,
            },
          },
          (res, errBody) => mapVertexError(res.status, errBody, res.headers.get('retry-after'), cred, now()),
        );
        const parsed = PublisherModelsResponse.safeParse(body);
        if (!parsed.success) {
          throw new LlmFailure('usage_unavailable', `${label} did not return a model catalog.`).diagnose('catalog_unavailable', status);
        }
        for (const entry of parsed.data.publisherModels ?? []) {
          const name = entry.name;
          if (!name || !name.startsWith('publishers/google/models/')) continue;
          const slug = name.slice('publishers/google/models/'.length);
          if (!isGeminiTextModel(slug)) continue;
          const model = LlmModel.safeParse({ slug, displayName: slug });
          if (model.success) unique.set(model.data.slug, model.data);
        }
        pageToken = parsed.data.nextPageToken;
        if (!pageToken) break;
      }
    } catch (error) {
      if (error instanceof OAuthUnauthorized) {
        if (!retriedAuth) return catalog(await refreshOAuthOrInvalidate(cred.token), true);
        await google.invalidateSession();
      }
      throw error;
    }
    const models = [...unique.values()];
    if (state.version === version) state.entry = { cacheKey, models };
    return models;
  }

  async function cachedCatalog(cred: Credential): Promise<readonly LlmModel[]> {
    const cacheKey = credentialCacheKey(base, cred);
    const hit = cacheState(ctx).entry;
    if (hit && hit.cacheKey === cacheKey) return hit.models;
    return catalog(cred);
  }

  return {
    models: async () => catalog(await resolveCredential()),
    resolveDefault: resolveGeminiDefault,
    async complete(request: LlmCompletion) {
      let cred = await resolveCredential();
      const validate = outputValidator(request.schema);
      const model = request.model ?? resolveGeminiDefault(await cachedCatalog(cred), llmTaskGroup(request.task))?.slug;
      if (!model) throw new LlmFailure('model_not_found', `Choose a model in Settings for ${label}.`);

      const timeoutSignal = ctx.timeoutSignal ?? ((ms: number) => AbortSignal.timeout(ms));
      const input = [{ role: 'user' as const, content: request.input }];
      const { $schema: _dialect, ...plainSchema } = request.schema;

      const sendGenerate = async (instructions: string, mode: 'schema' | 'plain', retriedAuth = false): Promise<{ body: unknown; status: number }> => {
        const endpoint = cred.mode === 'oauth'
          ? `${base}/v1/projects/${encodeURIComponent(cred.projectId)}/locations/global/publishers/google/models/${encodeURIComponent(model)}:generateContent`
          : `${base}/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent`;
        const authHeaders: Record<string, string> = cred.mode === 'oauth'
          ? { authorization: `Bearer ${cred.token}` }
          : { 'x-goog-api-key': cred.key };
        const generationConfig = mode === 'schema'
          ? { responseMimeType: 'application/json', responseJsonSchema: decoderSchema(request.schema) }
          : { responseMimeType: 'application/json' };
        try {
          return await requestJson(
            label,
            endpoint,
            {
              method: 'POST',
              signal: timeoutSignal(INFERENCE_DEADLINE_MS),
              headers: { ...JSON_HEADERS, ...authHeaders },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: instructions }] },
                contents: [{ role: 'user', parts: [{ text: request.input }] }],
                generationConfig,
              }),
            },
            (res, errBody) => mapVertexError(res.status, errBody, res.headers.get('retry-after'), cred, now(), mode === 'schema'),
          );
        } catch (error) {
          if (error instanceof OAuthUnauthorized && cred.mode === 'oauth') {
            if (!retriedAuth) {
              cred = await refreshOAuthOrInvalidate(cred.token);
              return sendGenerate(instructions, mode, true);
            }
            await google.invalidateSession();
          }
          throw error;
        }
      };

      const infer = (instructions: string, mode: 'schema' | 'plain') => runDispatch(
        ctx, request.auditId, { provider: label, model, instructions, input }, async () => {
          const { body, status } = await sendGenerate(instructions, mode);
          const reply = extractReply(body);
          const output = reply.finish === 'STOP' && reply.text !== undefined && reply.text.length > 0 && reply.text.length <= MAX_REPLY_CHARS
            ? validate(reply.text) : undefined;
          if (output === undefined) throw invalidOutput(label, reply.text, status);
          return output;
        },
      );

      const withRepair = async (instructions: string, mode: 'schema' | 'plain') => {
        try {
          return await infer(instructions, mode);
        } catch (error) {
          if (!(error instanceof LlmFailure) || error.code !== 'invalid_output') throw error;
          return infer(`${instructions}\nThe previous answer did not match the schema. Return a corrected JSON object.`, mode);
        }
      };

      const plainInstructions = `${request.instructions}\n\nReturn only JSON matching this schema:\n${JSON.stringify(plainSchema)}`;
      try {
        return await withRepair(request.instructions, 'schema');
      } catch (error) {
        if (!(error instanceof SchemaRejected)) throw error;
        return withRepair(plainInstructions, 'plain');
      }
    },
  };
}
