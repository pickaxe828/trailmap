import { LLM_PROVIDER_NAMES, LlmProviderId, type KeyedProviderId, type LlmCompletion } from '@trailmap/shared';
import type { CompanionContext } from '../handle';
import { ANTHROPIC_KEY_ACCOUNT, anthropicProvider } from './anthropic';
import { resolveChatGptDefault } from './chatgpt-default';
import { ollamaProvider } from './ollama';
import { openAiProvider } from './openai';
import { LlmFailure, type LlmProvider } from './provider';

/** Each key lives in its own secret-store account. Anthropic keeps its original account name (no migration). */
export function keyAccount(provider: KeyedProviderId): string {
  return provider === 'anthropic' ? ANTHROPIC_KEY_ACCOUNT : `${provider}.api-key`;
}

/** Placeholder until the shared OpenAI-compatible implementation lands: key check only, then a stable error. */
function notImplementedProvider(provider: 'openrouter' | 'gemini' | 'opencode') {
  return (ctx: CompanionContext): LlmProvider => {
    const label = LLM_PROVIDER_NAMES[provider];
    async function requireKey(): Promise<never> {
      if (!await ctx.secrets.get(keyAccount(provider))) throw new LlmFailure('api_key_missing', `Save a ${label} API key in Trailmap Settings.`);
      throw new LlmFailure('provider_rejected', `${label} is not available in this companion version yet.`);
    }
    return { complete: requireKey, models: requireKey };
  };
}

const providers = {
  chatgpt: openAiProvider, anthropic: anthropicProvider, ollama: ollamaProvider,
  openrouter: notImplementedProvider('openrouter'), gemini: notImplementedProvider('gemini'), opencode: notImplementedProvider('opencode'),
};

export async function complete(ctx: CompanionContext, request: LlmCompletion) {
  const provider = request.provider ?? 'chatgpt';
  try {
    return await providers[provider](ctx).complete(request);
  } catch (error) {
    const failure = error instanceof LlmFailure ? error : undefined;
    const code = failure?.code ?? 'internal';
    const reason = failure?.reason ?? code;
    const status = failure?.status;
    ctx.log(`llm.complete failed provider=${provider} code=${code} reason=${reason}${status === undefined ? '' : ` status=${status}`}`);
    throw error;
  }
}

export async function modelCatalog(ctx: CompanionContext) {
  const catalogs = await Promise.all(LlmProviderId.options.map(async (provider) => {
    try {
      const models = await providers[provider](ctx).models();
      const extraction = provider === 'chatgpt' ? resolveChatGptDefault(models, 'extraction') : undefined;
      const notes = provider === 'chatgpt' ? resolveChatGptDefault(models, 'notes') : undefined;
      const status = extraction && notes
        ? { provider, defaultModels: { extraction: extraction.slug, notes: notes.slug } }
        : { provider };
      return { status, models: models.map((model) => ({ ...model, provider })) };
    } catch (error) {
      return { status: { provider, error: error instanceof LlmFailure ? error.code : 'internal' as const }, models: [] };
    }
  }));
  return { models: catalogs.flatMap((catalog) => catalog.models), providers: catalogs.map(({ status }) => status) };
}
