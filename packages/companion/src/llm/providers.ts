import { LlmProviderId, type KeyedProviderId, type LlmCompletion } from '@trailmap/shared';
import type { CompanionContext } from '../handle';
import { anthropicProvider } from './anthropic';
import { ollamaProvider } from './ollama';
import { openAiProvider } from './openai';
import { geminiProvider, invalidateCompatibleCache, openCodeProvider, openRouterProvider } from './openai-compatible';
import { LlmFailure } from './provider';
import { invalidateVertexCache, vertexProvider } from './vertex';

export function invalidateProviderCache(ctx: CompanionContext, provider: KeyedProviderId) {
  if (provider === 'vertex') invalidateVertexCache(ctx);
  else invalidateCompatibleCache(ctx, provider);
}

const providers = {
  chatgpt: openAiProvider, anthropic: anthropicProvider, ollama: ollamaProvider,
  openrouter: openRouterProvider, gemini: geminiProvider, opencode: openCodeProvider,
  vertex: vertexProvider,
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
      const impl = providers[provider](ctx);
      const models = await impl.models();
      const extraction = impl.resolveDefault?.(models, 'extraction')?.slug;
      const notes = impl.resolveDefault?.(models, 'notes')?.slug;
      const defaultModels = extraction || notes
        ? { ...(extraction ? { extraction } : {}), ...(notes ? { notes } : {}) }
        : undefined;
      const status = defaultModels ? { provider, defaultModels } : { provider };
      return { status, models: models.map((model) => ({ ...model, provider })) };
    } catch (error) {
      const failure = error instanceof LlmFailure ? error : undefined;
      return {
        status: {
          provider,
          error: failure ? failure.code : 'internal' as const,
          ...(failure?.details.projectId ? { projectId: failure.details.projectId } : {}),
        },
        models: [],
      };
    }
  }));
  return { models: catalogs.flatMap((catalog) => catalog.models), providers: catalogs.map(({ status }) => status) };
}
