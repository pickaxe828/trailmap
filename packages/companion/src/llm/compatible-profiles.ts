import { z } from 'zod';
import { LlmModel, type LlmTaskGroup } from '@trailmap/shared';
import { isGeminiTextModel, resolveGeminiDefault } from './gemini-default';
import { LlmFailure } from './provider';

/** What the three keyed providers put in an error body: `{error}`, `[{error}]` (Gemini) or `{type:"error",error}` (OpenCode). */
export interface UpstreamError { message: string; type?: string; status?: string; limitSource?: string; code?: number }

export interface ErrorContext { status: number; error: UpstreamError; retryAfterMs?: number; now: number }

/** Everything that differs between OpenRouter, the Gemini API and OpenCode. The shared factory does the rest. */
export interface CompatibleProfile {
  id: 'openrouter' | 'gemini' | 'opencode';
  /** Fixed endpoint; only the `TRAILMAP_*` variable below can replace it (tests). */
  baseUrl: string;
  baseUrlEnv: string;
  /** Chat Completions path under `baseUrl`. Defaults to `/chat/completions`. */
  completionsPath?: string;
  missingKey: string;
  /** Paths tried in order; a later one is used only if the earlier answers 404. */
  catalogPaths: string[];
  mapCatalog(entries: unknown[]): LlmModel[];
  /** Absent means the user has to choose a model. */
  resolveDefault?(models: readonly LlmModel[], group: LlmTaskGroup): LlmModel | undefined;
  extraBody?: Record<string, unknown>;
  /** Plain-instruction mode asks for `json_object` only where the provider is known to take it. */
  jsonObjectMode: boolean;
  /** When true, consult the cached catalog before inference to send models with `structuredOutput: false` straight to plain mode. */
  catalogStructuredOutput?: boolean;
  /** Statuses (besides 400) that can mean "the response_format was refused". */
  schemaRejectionStatuses: number[];
  mapError?(context: ErrorContext): LlmFailure | undefined;
}

const Entry = z.looseObject({ id: z.string() });
const OpenRouterEntry = z.looseObject({
  id: z.string(),
  name: z.string().nullish(),
  supported_parameters: z.array(z.unknown()).optional(),
  architecture: z.looseObject({ output_modalities: z.array(z.unknown()).optional() }).optional(),
});
const OpenCodeEntry = z.looseObject({
  id: z.string(),
  name: z.string().nullish(),
  type: z.string().optional(),
  api: z.looseObject({ 'chat-completions': z.unknown().optional() }).optional(),
  modalities: z.looseObject({ output: z.array(z.unknown()).optional() }).optional(),
  cost: z.looseObject({ text: z.looseObject({ input: z.looseObject({ price: z.number().optional() }).optional() }).optional() }).optional(),
  capabilities: z.looseObject({ structured_output: z.unknown().optional() }).optional(),
});
const text = (value: unknown) => typeof value === 'string' ? value : undefined;
const model = (slug: string, displayName?: string, structuredOutput?: boolean) => {
  const parsed = LlmModel.safeParse({ slug, displayName: displayName || slug, ...(structuredOutput === false ? { structuredOutput: false } : {}) });
  return parsed.success ? [parsed.data] : [];
};

export function parseUpstreamError(body: unknown): UpstreamError {
  const root: unknown = Array.isArray(body) ? body[0] : body;
  const error = root && typeof root === 'object' ? (root as { error?: unknown }).error : undefined;
  if (!error || typeof error !== 'object') return { message: '' };
  const fields = error as Record<string, unknown>;
  const metadata = fields.metadata && typeof fields.metadata === 'object' ? fields.metadata as Record<string, unknown> : {};
  return {
    message: text(fields.message) ?? '', type: text(fields.type), status: text(fields.status), limitSource: text(metadata.limit_source),
    code: typeof fields.code === 'number' ? fields.code : undefined,
  };
}

const NO_UPSTREAM = /^no allowed providers are available|no available (?:model )?provider.*routing requirements/i;

const openrouter: CompatibleProfile = {
  id: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', baseUrlEnv: 'TRAILMAP_OPENROUTER_BASE_URL',
  missingKey: 'Save an OpenRouter API key in Trailmap Settings.',
  // The key-scoped list already respects the account's privacy settings; the public list is the fallback.
  catalogPaths: ['/models/user', '/models'],
  mapCatalog: (entries) => entries.flatMap((entry) => {
    const parsed = OpenRouterEntry.safeParse(entry);
    if (!parsed.success) return [];
    const { id, name, supported_parameters, architecture } = parsed.data;
    if (!supported_parameters?.includes('structured_outputs')) return [];
    if (!architecture?.output_modalities?.includes('text')) return [];
    return model(id, name ?? undefined);
  }),
  // Never ask OpenRouter to route to an upstream that may store or train on the prompt, or ignore the schema.
  extraBody: { provider: { data_collection: 'deny', require_parameters: true } },
  jsonObjectMode: true,
  schemaRejectionStatuses: [404, 503],
  mapError({ status, error, retryAfterMs, now }) {
    if ((status === 404 || status === 503) && NO_UPSTREAM.test(error.message)) {
      return new LlmFailure('provider_rejected', 'No upstream allowed by your OpenRouter privacy settings serves this model. Pick another model in Trailmap Settings.');
    }
    if (status === 402) {
      return error.limitSource === 'openrouter_in_flight_budget' || retryAfterMs !== undefined
        ? new LlmFailure('provider_rate_limited', 'OpenRouter is limiting requests for now. Try again later.', { retryAfterMs })
        : new LlmFailure('provider_quota_exceeded', 'Check your OpenRouter credits and key limits.');
    }
    if (status === 403) {
      return error.limitSource
        ? new LlmFailure('provider_quota_exceeded', 'Check your OpenRouter credits and key limits.')
        : new LlmFailure('provider_rejected', 'OpenRouter refused this request. Check your guardrails or pick another model.');
    }
    if (status === 429 && retryAfterMs === undefined && /per-day|daily|per day/i.test(error.message)) {
      // The free-model daily window resets at 00:00 UTC.
      const current = new Date(now);
      const midnight = Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), current.getUTCDate() + 1);
      return new LlmFailure('provider_rate_limited', 'OpenRouter is rate limiting requests. Try again later.', { retryAfterMs: midnight - now });
    }
  },
};

const gemini: CompatibleProfile = {
  id: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', baseUrlEnv: 'TRAILMAP_GEMINI_BASE_URL',
  missingKey: 'Save a Gemini API key in Trailmap Settings.',
  catalogPaths: ['/models'],
  // The OpenAI-shaped list has no capability fields, so text generation is decided by id.
  mapCatalog: (entries) => entries.flatMap((entry) => {
    const id = Entry.safeParse(entry).data?.id.replace(/^models\//, '');
    return id && isGeminiTextModel(id) ? model(id) : [];
  }),
  resolveDefault: resolveGeminiDefault,
  jsonObjectMode: false,
  schemaRejectionStatuses: [],
  mapError({ status, error, retryAfterMs }) {
    if (status === 400 && /valid API key/i.test(error.message)) return new LlmFailure('invalid_api_key', 'Gemini did not accept the saved API key.');
    if (status === 400 && /user location is not supported/i.test(error.message)) {
      return new LlmFailure('region_not_supported', 'Gemini API is not available in your region. Use Gemini platform (Vertex AI) instead.');
    }
    if (status === 400 && error.status === 'FAILED_PRECONDITION') return new LlmFailure('provider_quota_exceeded', 'Check billing for your Gemini API key.');
    // Google does not document Retry-After on 429s: wait a minute rather than hammering the quota.
    if (status === 429) return new LlmFailure('provider_rate_limited', 'Gemini is rate limiting requests. Try again later.', { retryAfterMs: retryAfterMs ?? 60_000 });
  },
};

const opencode: CompatibleProfile = {
  id: 'opencode', baseUrl: 'https://opencode.ai/inference', baseUrlEnv: 'TRAILMAP_OPENCODE_BASE_URL',
  completionsPath: '/openai/v1/chat/completions',
  missingKey: 'Save an OpenCode API key in Trailmap Settings.',
  catalogPaths: ['/v1/models'],
  // Free models answer 403 to every client but OpenCode itself, so only paid Chat Completions text models are listed.
  mapCatalog: (entries) => entries.flatMap((entry) => {
    const parsed = OpenCodeEntry.safeParse(entry);
    if (!parsed.success) return [];
    const { id, name, type, api, modalities, cost, capabilities } = parsed.data;
    if (type !== 'chat' || !api?.['chat-completions']) return [];
    if (!modalities?.output?.includes('text')) return [];
    const price = cost?.text?.input?.price;
    if (typeof price !== 'number' || price <= 0) return [];
    const structuredOutput = capabilities?.structured_output === true ? undefined : false;
    return model(id, name ?? undefined, structuredOutput);
  }),
  jsonObjectMode: false,
  catalogStructuredOutput: true,
  schemaRejectionStatuses: [],
  mapError({ status, error }) {
    if (status === 403) {
      return error.type === 'EntitlementError'
        ? new LlmFailure('provider_quota_exceeded', 'Your OpenCode workspace needs an active plan or balance for this model.')
        : new LlmFailure('provider_rejected', 'OpenCode refused this model. Choose a paid model in Trailmap Settings.');
    }
    if (status === 410) return new LlmFailure('model_not_found', 'The selected OpenCode model is no longer available.');
  },
};

export const COMPATIBLE_PROFILES = { openrouter, gemini, opencode } as const;
