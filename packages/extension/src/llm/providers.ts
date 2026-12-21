import { ANTHROPIC_DEFAULT_MODELS, KeyedProviderId, LLM_PROVIDER_NAMES, LlmProviderId, type LlmModel, type LlmTaskGroup } from '@trailmap/shared';
import type { CompanionStatus, ResponseFor } from '../companion/client';

const ANTHROPIC_ONLY: readonly KeyedProviderId[] = ['anthropic'];

export function isKeyedProvider(provider: LlmProviderId): provider is KeyedProviderId {
  return KeyedProviderId.safeParse(provider).success;
}

export function keyProvidersFor(supportsKeyed: boolean): readonly KeyedProviderId[] {
  return supportsKeyed ? KeyedProviderId.options : ANTHROPIC_ONLY;
}

/**
 * The companion only knows the new providers once its hello carries `keyedProviders`.
 * Without it Settings keeps the Anthropic key and tells the user to update.
 */
export function offeredKeyProviders(companion: CompanionStatus): {
  providers: readonly KeyedProviderId[]; needsUpdate: boolean; canDeleteKeys: boolean;
} {
  const connected = companion.state === 'connected';
  const supported = connected && companion.keyedProviders === true;
  return { providers: keyProvidersFor(supported), needsUpdate: connected && !supported, canDeleteKeys: supported };
}

export function offeredProviders(keyProviders: readonly KeyedProviderId[]): LlmProviderId[] {
  return LlmProviderId.options.filter((provider) => !isKeyedProvider(provider) || keyProviders.includes(provider));
}

export const COMPANION_UPDATE_COPY =
  'This companion is too old for the OpenRouter, Gemini API and OpenCode providers. Update the companion to use them.';

export const SUBSCRIPTION_SIGN_IN_COPY =
  'Sign in with Google and Sign in with Claude are not offered: those subscription sign-ins are licensed only for the vendors’ own apps, and using them in other tools can get the account suspended. Use an API key instead.';

/** Per-provider help shown beside the key field. Written against docs/notes/research/keyed-providers.md §6. */
export const KEY_PROVIDER_COPY: Record<KeyedProviderId, { privacy: string }> = {
  anthropic: { privacy: 'Anthropic’s API terms apply to what Trailmap sends.' },
  openrouter: {
    privacy: 'Trailmap asks OpenRouter to route only to upstream providers it lists as not storing or training on prompts. That is a request, not a guarantee, and some models may have no such upstream.',
  },
  gemini: {
    privacy: 'A free-tier Gemini API key’s prompts may be used by Google to improve its products and read by human reviewers. Use a key from a project with billing set up, such as a prepaid balance, so Google does not use your prompts.',
  },
  opencode: {
    privacy: 'Trailmap uses OpenCode’s pay-as-you-go service (Zen) with paid models only. Some models are hosted by providers that keep requests for a while; free OpenCode models may use your data and are not offered.',
  },
};

type Catalog = ResponseFor<'llm.models'>;

/** One shared status vocabulary for every provider (the Anthropic wording from before). */
export function providerStatusText(catalog: Catalog, provider: LlmProviderId, keySet: boolean | undefined): string {
  const keyed = isKeyedProvider(provider);
  const status = catalog.providers?.find((entry) => entry.provider === provider);
  if (keyed && keySet === false) return 'No key saved';
  switch (status?.error) {
    case 'not_signed_in': return 'Not signed in';
    case 'plan_usage_not_granted': return 'Plan usage off';
    case 'not_eligible': return 'Account not eligible';
    case 'api_key_missing': return 'No key saved';
    case 'invalid_api_key': return 'Key saved · not accepted';
    case 'provider_rate_limited': return 'Rate limited · try again later';
    case 'provider_quota_exceeded': return 'Check billing or spend limits';
    case 'provider_unreachable': return 'Not reachable';
    case 'usage_limit_exceeded': return 'Plan usage limit reached';
    case undefined:
      if (status) return catalog.models.some((model) => 'provider' in model && model.provider === provider)
        ? (keyed ? 'Connected · key saved' : 'Connected')
        : 'Connected · no models available';
      return 'Unavailable';
    default: return 'Unavailable';
  }
}

/** Providers with no client-side first-model fallback: they use a companion-resolved default or ask the user to choose. */
const NO_FIRST_MODEL_FALLBACK: ReadonlySet<LlmProviderId> = new Set(['openrouter', 'opencode', 'gemini']);

export function hasNoFirstModelFallback(provider: LlmProviderId): boolean {
  return NO_FIRST_MODEL_FALLBACK.has(provider);
}

export type PickerState =
  | { kind: 'chosen' }
  | { kind: 'default'; slug: string; label: string }
  | { kind: 'needs-choice' }
  | { kind: 'vanished'; model: string }
  | { kind: 'none' };

export function pickerState({ provider, group, models, route, defaults, catalogErrored }: {
  provider: LlmProviderId; group: LlmTaskGroup; models: Array<{ value: string; label: string }>;
  route: { model?: string }; defaults?: { extraction?: string; notes?: string }; catalogErrored?: boolean;
}): PickerState {
  if (catalogErrored) return route.model ? { kind: 'chosen' } : { kind: 'none' };
  if (route.model) return models.some(({ value }) => value === route.model) ? { kind: 'chosen' } : { kind: 'vanished', model: route.model };
  const resolved = defaults?.[group] ?? (provider === 'anthropic' ? ANTHROPIC_DEFAULT_MODELS[group]
    : hasNoFirstModelFallback(provider) ? undefined : models[0]?.value);
  if (resolved) return { kind: 'default', slug: resolved, label: models.find(({ value }) => value === resolved)?.label ?? resolved };
  return hasNoFirstModelFallback(provider) ? { kind: 'needs-choice' } : { kind: 'none' };
}

export function vanishedModelMessage(provider: LlmProviderId, model: string): string {
  return `${model} is no longer available from ${LLM_PROVIDER_NAMES[provider]}. Choose another model.`;
}

/** "Gemini API" becomes "Gemini": avoids repeating "API" and keeps button names distinct from the key field's label. */
export function providerShortName(provider: LlmProviderId): string {
  return LLM_PROVIDER_NAMES[provider].replace(/ API$/, '');
}

export function keyProviderLabel(provider: KeyedProviderId): string {
  return `${providerShortName(provider)} API key`;
}

export function modelOptionLabel(model: Pick<LlmModel, 'displayName' | 'structuredOutput'>): string {
  return model.structuredOutput === false ? `${model.displayName} (JSON by instructions)` : model.displayName;
}
