import { z } from 'zod';

/** Stable provider-independent error codes for model callers and the durable queue. */
export const LlmErrorCode = z.enum([
  'not_eligible',
  'usage_limit_exceeded',
  'usage_unavailable',
  'plan_usage_not_granted',
  'not_signed_in',
  'invalid_output',
  'provider_rejected',
  'dispatch_cancelled',
  'api_key_missing',
  'invalid_api_key',
  'provider_rate_limited',
  'provider_unreachable',
  'provider_quota_exceeded',
  'model_not_found',
  'api_not_enabled',
  'region_not_supported',
  'project_required',
]);
export type LlmErrorCode = z.infer<typeof LlmErrorCode>;

export const LlmOutput = z.json();
export type LlmOutput = z.infer<typeof LlmOutput>;

export const LlmProviderId = z.enum(['chatgpt', 'anthropic', 'ollama', 'openrouter', 'gemini', 'opencode', 'vertex']);
export type LlmProviderId = z.infer<typeof LlmProviderId>;
export const LLM_PROVIDER_NAMES: Record<LlmProviderId, string> = {
  chatgpt: 'ChatGPT plan', anthropic: 'Anthropic', ollama: 'Ollama', openrouter: 'OpenRouter', gemini: 'Gemini API', opencode: 'OpenCode',
  vertex: 'Gemini platform (Vertex AI)',
};

/** Providers that accept an API key saved in the companion's secret store. */
export const KeyedProviderId = z.enum(['anthropic', 'openrouter', 'gemini', 'opencode', 'vertex']);
export type KeyedProviderId = z.infer<typeof KeyedProviderId>;

export type LlmTaskGroup = 'extraction' | 'notes';
export function llmTaskGroup(task: string): LlmTaskGroup {
  return task === 'page_enrichment' || task === 'page_summary' ? 'extraction' : 'notes';
}

export const ANTHROPIC_DEFAULT_MODELS: Record<LlmTaskGroup, string> = {
  extraction: 'claude-haiku-5-5', notes: 'claude-sonnet-5-5',
};

export const LlmCompletion = z.object({
  provider: LlmProviderId.optional(),
  task: z.string().min(1).max(100),
  auditId: z.uuid().optional(),
  model: z.string().min(1).max(200).optional(),
  instructions: z.string().min(1).max(16_000),
  input: z.string().min(1).max(120_000),
  schema: z.record(z.string(), LlmOutput),
  schemaName: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
});
export type LlmCompletion = z.infer<typeof LlmCompletion>;

/** Exact textual fields of one outbound inference request (including fallbacks), without credentials. */
export const ModelDispatch = z.object({
  provider: z.string(),
  model: z.string(),
  instructions: z.string(),
  input: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() })),
});
export type ModelDispatch = z.infer<typeof ModelDispatch>;

export const RAW_MODEL_OUTPUT_MAX_BYTES = 32 * 1024;
export const ModelAttemptResult = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('succeeded'), output: LlmOutput }),
  z.object({ outcome: z.literal('failed'), errorCode: LlmErrorCode.or(z.literal('internal')),
    output: z.string().refine((text) => new TextEncoder().encode(text).length <= RAW_MODEL_OUTPUT_MAX_BYTES).optional() }),
  z.object({ outcome: z.literal('cancelled'), errorCode: z.literal('dispatch_cancelled') }),
]);
export type ModelAttemptResult = z.infer<typeof ModelAttemptResult>;

export const LlmModel = z.object({
  slug: z.string().min(1).max(200),
  displayName: z.string().min(1),
  structuredOutput: z.boolean().optional(),
});
export type LlmModel = z.infer<typeof LlmModel>;

/** Google Cloud project IDs: 6–30 lowercase letters, digits or hyphens, starting with a letter and ending with a letter or digit. */
export const GoogleProjectId = z.string().trim().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/);
export type GoogleProjectId = z.infer<typeof GoogleProjectId>;

export const ProviderModel = LlmModel.extend({ provider: LlmProviderId });
export const ProviderCatalogStatus = z.object({
  provider: LlmProviderId,
  error: LlmErrorCode.or(z.literal('internal')).optional(),
  projectId: GoogleProjectId.optional(),
  defaultModels: z.object({ extraction: LlmModel.shape.slug.optional(), notes: LlmModel.shape.slug.optional() }).optional(),
});

/** Leaves room for the companion's upstream deadline and Native Messaging. */
export const LLM_REQUEST_TIMEOUT_MS = 190_000;
