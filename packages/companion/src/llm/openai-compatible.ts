import { createHash } from 'node:crypto';
import { LLM_PROVIDER_NAMES, llmTaskGroup, type KeyedProviderId, type LlmModel, type LlmCompletion } from '@trailmap/shared';
import type { CompanionContext } from '../handle';
import { decoderSchema } from './decoder-schema';
import { CATALOG_DEADLINE_MS, INFERENCE_DEADLINE_MS, JSON_HEADERS, requestJson, retryAfterMs, runDispatch } from './http';
import { COMPATIBLE_PROFILES, parseUpstreamError, type CompatibleProfile, type UpstreamError } from './compatible-profiles';
import { invalidOutput, keyAccount, LlmFailure, outputValidator, type LlmProvider } from './provider';

const SCHEMA_WORDS = /response_format|json_schema|structured/i;
const MAX_REPLY_CHARS = 1_048_576;

/** The provider refused the schema-constrained request itself, not the task. */
class SchemaRejected extends LlmFailure {}

/** Never surfaces upstream text: every message here is fixed. */
function genericError(label: string, status: number, retry: number | undefined) {
  if (status === 401 || status === 403) return new LlmFailure('invalid_api_key', `${label} did not accept the saved API key or its permissions.`);
  if (status === 402) return new LlmFailure('provider_quota_exceeded', `Check your ${label} billing and credit.`);
  if (status === 404) return new LlmFailure('model_not_found', `The selected ${label} model is not available.`);
  if (status === 408) return new LlmFailure('provider_unreachable', `${label} is not reachable.`);
  if (status === 429) return new LlmFailure('provider_rate_limited', `${label} is rate limiting requests. Try again later.`, { retryAfterMs: retry });
  if (status >= 500) return new LlmFailure('usage_unavailable', `${label} is temporarily unavailable.`);
  return new LlmFailure('provider_rejected', `${label} rejected the model request.`);
}

function replyOf(body: unknown) {
  const choice = body && typeof body === 'object' ? (body as { choices?: unknown[] }).choices?.[0] : undefined;
  const fields = choice && typeof choice === 'object' ? choice as { message?: { content?: unknown }; finish_reason?: unknown; error?: unknown } : {};
  return {
    content: typeof fields.message?.content === 'string' ? fields.message.content : undefined,
    finish: typeof fields.finish_reason === 'string' ? fields.finish_reason.toLowerCase() : undefined,
    choiceError: fields.error,
  };
}

interface CachedCatalog {
  base: string;
  keyHash: string;
  models: readonly LlmModel[];
}

interface ProviderCacheState {
  entries: Map<CompatibleProfile['id'], CachedCatalog>;
  versions: Map<CompatibleProfile['id'], number>;
}

const cacheByContext = new WeakMap<CompanionContext, ProviderCacheState>();

function cacheState(ctx: CompanionContext): ProviderCacheState {
  let state = cacheByContext.get(ctx);
  if (!state) {
    state = { entries: new Map(), versions: new Map() };
    cacheByContext.set(ctx, state);
  }
  return state;
}

function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

export function invalidateCompatibleCache(ctx: CompanionContext, provider: KeyedProviderId) {
  if (provider === 'anthropic' || provider === 'vertex') return;
  const state = cacheByContext.get(ctx);
  if (!state) return;
  state.entries.delete(provider);
  state.versions.set(provider, (state.versions.get(provider) ?? 0) + 1);
}

export function openAiCompatibleProvider(profile: CompatibleProfile) {
  return (ctx: CompanionContext): LlmProvider => {
    const label = LLM_PROVIDER_NAMES[profile.id];
    const now = ctx.now ?? Date.now;
    const base = (ctx.env[profile.baseUrlEnv] ?? profile.baseUrl).replace(/\/+$/, '');
    const account = keyAccount(profile.id);
    const mapFailure = (status: number, error: UpstreamError, retryHeader: string | null, detectSchemaRejection = false) => {
      if (detectSchemaRejection && SCHEMA_WORDS.test(error.message)
        && (status === 400 || profile.schemaRejectionStatuses.includes(status))) {
        return new SchemaRejected('provider_rejected', `${label} does not accept schema-constrained output for this model.`);
      }
      const timestamp = now();
      const retry = retryAfterMs(retryHeader, timestamp);
      return profile.mapError?.({ status, error, retryAfterMs: retry, now: timestamp }) ?? genericError(label, status, retry);
    };
    async function apiKey() {
      const key = await ctx.secrets.get(account);
      if (!key) throw new LlmFailure('api_key_missing', profile.missingKey);
      return key;
    }

    async function catalog(key: string): Promise<LlmModel[]> {
      const state = cacheState(ctx);
      const version = state.versions.get(profile.id) ?? 0;
      const signal = AbortSignal.timeout(CATALOG_DEADLINE_MS);
      for (const [index, path] of profile.catalogPaths.entries()) {
        const last = index === profile.catalogPaths.length - 1;
        try {
          const { body, status } = await requestJson(label, `${base}${path}`, { signal, headers: { authorization: `Bearer ${key}` } },
            (res, error) => mapFailure(res.status, parseUpstreamError(error), res.headers.get('retry-after')));
          const root = body && typeof body === 'object' ? body as { data?: unknown; models?: unknown } : {};
          const entries = Array.isArray(root.data) ? root.data : root.models;
          if (!Array.isArray(entries)) throw new LlmFailure('usage_unavailable', `${label} did not return a model catalog.`).diagnose('catalog_unavailable', status);
          const unique = new Map<string, LlmModel>();
          for (const model of profile.mapCatalog(entries)) {
            // Guard against a misbehaving upstream echoing the API key back in a model id or label.
            if (!model.slug.includes(key) && !model.displayName.includes(key)) unique.set(model.slug, model);
          }
          const models = [...unique.values()];
          if ((state.versions.get(profile.id) ?? 0) === version) {
            state.entries.set(profile.id, { base, keyHash: hashKey(key), models });
          }
          return models;
        } catch (error) {
          if (last || !(error instanceof LlmFailure) || error.code !== 'model_not_found') throw error;
        }
      }
      return [];
    }

    async function cachedCatalog(key: string): Promise<readonly LlmModel[]> {
      const hit = cacheState(ctx).entries.get(profile.id);
      if (hit && hit.base === base && hit.keyHash === hashKey(key)) return hit.models;
      return catalog(key);
    }

    return {
      models: async () => catalog(await apiKey()),
      ...(profile.resolveDefault ? { resolveDefault: profile.resolveDefault } : {}),
      async complete(request: LlmCompletion) {
        const key = await apiKey();
        const validate = outputValidator(request.schema);
        const model = request.model ?? (profile.resolveDefault
          ? profile.resolveDefault(await cachedCatalog(key), llmTaskGroup(request.task))?.slug : undefined);
        if (!model) throw new LlmFailure('model_not_found', `Choose a model in Settings for ${label}.`);
        const timeoutSignal = ctx.timeoutSignal ?? ((ms: number) => AbortSignal.timeout(ms));
        const input = [{ role: 'user' as const, content: request.input }];
        const { $schema: _dialect, ...plainSchema } = request.schema;

        const infer = (instructions: string, mode: 'schema' | 'plain') => runDispatch(
          ctx, request.auditId, { provider: label, model, instructions, input }, async () => {
            const responseFormat = mode === 'schema'
              ? { response_format: { type: 'json_schema', json_schema: { name: request.schemaName, strict: true, schema: decoderSchema(request.schema) } } }
              : profile.jsonObjectMode ? { response_format: { type: 'json_object' } } : {};
            const { body, status } = await requestJson(label, `${base}${profile.completionsPath ?? '/chat/completions'}`, {
              method: 'POST', signal: timeoutSignal(INFERENCE_DEADLINE_MS), headers: { ...JSON_HEADERS, authorization: `Bearer ${key}` },
              body: JSON.stringify({ model, messages: [{ role: 'system', content: instructions }, { role: 'user', content: request.input }],
                ...responseFormat, ...profile.extraBody }),
            }, (res, error) => mapFailure(res.status, parseUpstreamError(error), res.headers.get('retry-after'), mode === 'schema'));
            // Errors during generation can arrive as HTTP 200 with the error in the body.
            const reply = replyOf(body);
            const bodyError = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined;
            const embeddedError = bodyError ?? reply.choiceError;
            if (embeddedError) {
              const inBody = parseUpstreamError({ error: embeddedError });
              const code = inBody.code ?? 502;
              throw mapFailure(code, inBody, null).diagnose('http_status', code);
            }
            const text = reply.content;
            const output = reply.finish === 'stop' && text !== undefined && text.length > 0 && text.length <= MAX_REPLY_CHARS
              ? validate(text) : undefined;
            if (output === undefined) throw invalidOutput(label, text, status);
            return output;
          });

        const withRepair = async (instructions: string, mode: 'schema' | 'plain') => {
          try {
            return await infer(instructions, mode);
          } catch (error) {
            if (!(error instanceof LlmFailure) || error.code !== 'invalid_output') throw error;
            return infer(`${instructions}\nThe previous answer did not match the schema. Return a corrected JSON object.`, mode);
          }
        };
        const plainInstructions = `${request.instructions}\n\nReturn only JSON matching this schema:\n${JSON.stringify(plainSchema)}`;
        if (profile.catalogStructuredOutput) {
          const catalogModels = await cachedCatalog(key).catch(() => undefined);
          if (catalogModels?.find((entry) => entry.slug === model)?.structuredOutput === false) {
            return withRepair(plainInstructions, 'plain');
          }
        }
        try {
          return await withRepair(request.instructions, 'schema');
        } catch (error) {
          if (!(error instanceof SchemaRejected)) throw error;
          return withRepair(plainInstructions, 'plain');
        }
      },
    };
  };
}

export const openRouterProvider = openAiCompatibleProvider(COMPATIBLE_PROFILES.openrouter);
export const geminiProvider = openAiCompatibleProvider(COMPATIBLE_PROFILES.gemini);
export const openCodeProvider = openAiCompatibleProvider(COMPATIBLE_PROFILES.opencode);
