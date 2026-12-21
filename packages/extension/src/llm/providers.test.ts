import { expect, test } from 'bun:test';
import { LLM_PROVIDER_NAMES, type LlmProviderId } from '@trailmap/shared';
import { modelFailureMessage } from '../jobs/labels';
import {
  KEY_PROVIDER_COPY, modelOptionLabel, offeredKeyProviders, offeredProviders, pickerState, providerStatusText,
  SUBSCRIPTION_SIGN_IN_COPY,
} from './providers';

const catalog = (providers: Array<{ provider: LlmProviderId; error?: never | string; defaultModels?: { extraction?: string; notes?: string } }>,
  models: Array<{ provider: LlmProviderId; slug: string; displayName: string }> = []) =>
  ({ type: 'llm.models' as const, id: 'x', models, providers } as Parameters<typeof providerStatusText>[0]);

test('a companion without the keyedProviders flag is told to update, is offered only Anthropic, and cannot delete keys', () => {
  const old = offeredKeyProviders({ state: 'connected', version: '1' });
  expect(old).toEqual({ providers: ['anthropic'], needsUpdate: true, canDeleteKeys: false });
  expect(offeredProviders(old.providers)).toEqual(['chatgpt', 'anthropic', 'ollama']);
  const current = offeredKeyProviders({ state: 'connected', version: '1', keyedProviders: true });
  expect(current).toEqual({
    providers: ['anthropic', 'openrouter', 'gemini', 'opencode'], needsUpdate: false, canDeleteKeys: true,
  });
  expect(offeredProviders(current.providers)).toEqual(['chatgpt', 'anthropic', 'ollama', 'openrouter', 'gemini', 'opencode']);
  expect(offeredKeyProviders({ state: 'disconnected' })).toEqual({ providers: ['anthropic'], needsUpdate: false, canDeleteKeys: false });
});

test('status wording is shared by every keyed provider', () => {
  const entry = (provider: LlmProviderId, error?: string) => catalog([{ provider, error }]);
  expect(providerStatusText(entry('gemini'), 'gemini', false)).toBe('No key saved');
  expect(providerStatusText(entry('openrouter', 'invalid_api_key'), 'openrouter', true)).toBe('Key saved · not accepted');
  expect(providerStatusText(entry('opencode', 'provider_rate_limited'), 'opencode', true)).toBe('Rate limited · try again later');
  expect(providerStatusText(entry('gemini', 'provider_quota_exceeded'), 'gemini', true)).toBe('Check billing or spend limits');
  expect(providerStatusText(entry('openrouter', 'provider_unreachable'), 'openrouter', true)).toBe('Not reachable');
  expect(providerStatusText(catalog([{ provider: 'openrouter' }], [{ provider: 'openrouter', slug: 'a/b', displayName: 'B' }]),
    'openrouter', true)).toBe('Connected · key saved');
});

test('OpenRouter and OpenCode need a model choice; Gemini shows its resolved default', () => {
  const models = [{ value: 'a/b', label: 'B' }];
  expect(pickerState({ provider: 'openrouter', group: 'notes', models, route: {} }))
    .toEqual({ kind: 'needs-choice' });
  expect(pickerState({ provider: 'opencode', group: 'extraction', models, route: {} })).toEqual({ kind: 'needs-choice' });
  expect(pickerState({ provider: 'gemini', group: 'notes', models: [{ value: 'gemini-helium', label: 'Helium' }], route: {},
    defaults: { extraction: 'gemini-3.5-flash-lite', notes: 'gemini-helium' } })).toEqual({ kind: 'default', slug: 'gemini-helium', label: 'Helium' });
  // Partial Gemini defaults (e.g. only Helium listed): notes gets its default, extraction asks for a choice.
  expect(pickerState({ provider: 'gemini', group: 'notes', models: [{ value: 'gemini-helium', label: 'Helium' }], route: {},
    defaults: { notes: 'gemini-helium' } })).toEqual({ kind: 'default', slug: 'gemini-helium', label: 'Helium' });
  expect(pickerState({ provider: 'gemini', group: 'extraction', models: [{ value: 'gemini-helium', label: 'Helium' }], route: {},
    defaults: { notes: 'gemini-helium' } })).toEqual({ kind: 'needs-choice' });
  // Gemini with no resolvable default asks for a choice.
  expect(pickerState({ provider: 'gemini', group: 'notes', models, route: {} })).toEqual({ kind: 'needs-choice' });
  expect(pickerState({ provider: 'openrouter', group: 'notes', models, route: { model: 'a/b' } })).toEqual({ kind: 'chosen' });
});

test('a model that left the catalog is reported by name and provider, unless the catalog itself errored', () => {
  const state = pickerState({ provider: 'openrouter', group: 'notes', models: [{ value: 'a/b', label: 'B' }], route: { model: 'old/model' } });
  expect(state).toEqual({ kind: 'vanished', model: 'old/model' });
  expect(pickerState({ provider: 'openrouter', group: 'notes', models: [], route: { model: 'a/b' }, catalogErrored: true })).toEqual({ kind: 'chosen' });
  expect(pickerState({ provider: 'gemini', group: 'extraction', models: [], route: {}, catalogErrored: true })).toEqual({ kind: 'none' });
});

test('privacy copy names the data use and never claims the unconfirmed Google credit', () => {
  expect(KEY_PROVIDER_COPY.openrouter.privacy).toContain('not storing or training');
  expect(KEY_PROVIDER_COPY.gemini.privacy).toContain('free-tier');
  expect(KEY_PROVIDER_COPY.opencode.privacy).toContain('free');
  for (const copy of Object.values(KEY_PROVIDER_COPY)) expect(copy.privacy).not.toContain('$10');
  expect(SUBSCRIPTION_SIGN_IN_COPY).toContain('Google');
  expect(SUBSCRIPTION_SIGN_IN_COPY).toContain('Claude');
});

test('failure messages name the keyed provider', () => {
  expect(modelFailureMessage('api_key_missing', 'gemini')).toBe('Save a Gemini API key in Settings.');
  expect(modelFailureMessage('invalid_api_key', 'openrouter')).toContain(LLM_PROVIDER_NAMES.openrouter);
  expect(modelFailureMessage('model_not_found', 'opencode')).toContain('OpenCode');
});

test('models without structured output are marked in picker labels', () => {
  expect(modelOptionLabel({ displayName: 'MiniMax M3', structuredOutput: false })).toBe('MiniMax M3 (JSON by instructions)');
  expect(modelOptionLabel({ displayName: 'GLM 5', structuredOutput: true })).toBe('GLM 5');
  expect(modelOptionLabel({ displayName: 'GLM 5' })).toBe('GLM 5');
});
