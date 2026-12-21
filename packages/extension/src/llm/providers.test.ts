import { expect, test } from 'bun:test';
import { LLM_PROVIDER_NAMES, type LlmProviderId } from '@trailmap/shared';
import { modelFailureMessage } from '../jobs/labels';
import {
  ANTHROPIC_SIGN_IN_COPY, GOOGLE_CREDIT_CLAIM_URL, GOOGLE_CREDIT_TIP, KEY_PROVIDER_COPY, modelOptionLabel,
  offeredKeyProviders, offeredProviders, pickerState, providerStatusText, vertexEnableApiUrl,
} from './providers';

const catalog = (providers: Array<{ provider: LlmProviderId; error?: never | string; projectId?: string; defaultModels?: { extraction?: string; notes?: string } }>,
  models: Array<{ provider: LlmProviderId; slug: string; displayName: string }> = []) =>
  ({ type: 'llm.models' as const, id: 'x', models, providers } as Parameters<typeof providerStatusText>[0]);

test('old companions are gated on keyedProviders and vertexProvider independently', () => {
  const legacy = offeredKeyProviders({ state: 'connected', version: '1' });
  expect(legacy).toEqual({
    providers: ['anthropic'], needsUpdate: true, needsVertexUpdate: false, canDeleteKeys: false, supportsVertex: false,
  });
  expect(offeredProviders(legacy.providers)).toEqual(['chatgpt', 'anthropic', 'ollama']);

  const keyedOnly = offeredKeyProviders({ state: 'connected', version: '1', keyedProviders: true });
  expect(keyedOnly).toEqual({
    providers: ['anthropic', 'openrouter', 'gemini', 'opencode'],
    needsUpdate: true,
    needsVertexUpdate: true,
    canDeleteKeys: true,
    supportsVertex: false,
  });
  expect(offeredProviders(keyedOnly.providers)).toEqual(['chatgpt', 'anthropic', 'ollama', 'openrouter', 'gemini', 'opencode']);

  const current = offeredKeyProviders({ state: 'connected', version: '1', keyedProviders: true, vertexProvider: true });
  expect(current).toEqual({
    providers: ['anthropic', 'openrouter', 'gemini', 'opencode', 'vertex'],
    needsUpdate: false,
    needsVertexUpdate: false,
    canDeleteKeys: true,
    supportsVertex: true,
  });
  expect(offeredProviders(current.providers)).toEqual(['chatgpt', 'anthropic', 'ollama', 'openrouter', 'gemini', 'opencode', 'vertex']);

  expect(offeredKeyProviders({ state: 'disconnected' })).toEqual({
    providers: ['anthropic'], needsUpdate: false, needsVertexUpdate: false, canDeleteKeys: false, supportsVertex: false,
  });
});

test('status wording covers every keyed provider, Gemini region refusal, and Vertex AI API-not-enabled', () => {
  const entry = (provider: LlmProviderId, error?: string, projectId?: string) => catalog([{ provider, error, projectId }]);
  expect(providerStatusText(entry('gemini'), 'gemini', false)).toBe('No key saved');
  expect(providerStatusText(entry('gemini', 'region_not_supported'), 'gemini', true)).toBe('Not available in your region. Use Gemini platform (Vertex AI) instead.');
  expect(providerStatusText(entry('openrouter', 'invalid_api_key'), 'openrouter', true)).toBe('Key saved · not accepted');
  expect(providerStatusText(entry('opencode', 'provider_rate_limited'), 'opencode', true)).toBe('Rate limited · try again later');
  expect(providerStatusText(entry('gemini', 'provider_quota_exceeded'), 'gemini', true)).toBe('Check billing or spend limits');
  expect(providerStatusText(entry('openrouter', 'provider_unreachable'), 'openrouter', true)).toBe('Not reachable');
  expect(providerStatusText(catalog([{ provider: 'openrouter' }], [{ provider: 'openrouter', slug: 'a/b', displayName: 'B' }]),
    'openrouter', true)).toBe('Connected · key saved');
  expect(providerStatusText(entry('vertex', 'not_signed_in'), 'vertex', false, false)).toBe('Not signed in');
  expect(providerStatusText(entry('vertex', 'api_key_missing'), 'vertex', false, false)).toBe('No key saved');
  expect(providerStatusText(entry('vertex', 'project_required'), 'vertex', false, true)).toBe('Signed in · choose a project');
  expect(providerStatusText(entry('vertex', 'api_not_enabled', 'my-proj-1'), 'vertex', false, true))
    .toBe('Vertex AI API isn’t enabled in project my-proj-1');
  expect(providerStatusText(catalog([{ provider: 'vertex' }], [{ provider: 'vertex', slug: 'gemini-3.5-flash-lite', displayName: 'gemini-3.5-flash-lite' }]),
    'vertex', false, true)).toBe('Connected');
  expect(providerStatusText(catalog([{ provider: 'vertex' }], [{ provider: 'vertex', slug: 'gemini-3.5-flash-lite', displayName: 'gemini-3.5-flash-lite' }]),
    'vertex', true, true)).toBe('Connected');
  expect(providerStatusText(catalog([{ provider: 'vertex' }], [{ provider: 'vertex', slug: 'gemini-3.5-flash-lite', displayName: 'gemini-3.5-flash-lite' }]),
    'vertex', false, undefined)).toBe('Connected');
  expect(providerStatusText(catalog([{ provider: 'vertex' }], [{ provider: 'vertex', slug: 'gemini-3.5-flash-lite', displayName: 'gemini-3.5-flash-lite' }]),
    'vertex', true, false)).toBe('Connected · key saved');
  expect(vertexEnableApiUrl('my-proj-1')).toBe('https://console.cloud.google.com/apis/api/aiplatform.googleapis.com/overview?project=my-proj-1');
});

test('OpenRouter and OpenCode need a model choice; Gemini and Vertex show resolved defaults', () => {
  const models = [{ value: 'a/b', label: 'B' }];
  expect(pickerState({ provider: 'openrouter', group: 'notes', models, route: {} }))
    .toEqual({ kind: 'needs-choice' });
  expect(pickerState({ provider: 'opencode', group: 'extraction', models, route: {} })).toEqual({ kind: 'needs-choice' });
  expect(pickerState({ provider: 'gemini', group: 'notes', models: [{ value: 'gemini-helium', label: 'Helium' }], route: {},
    defaults: { extraction: 'gemini-3.5-flash-lite', notes: 'gemini-helium' } })).toEqual({ kind: 'default', slug: 'gemini-helium', label: 'Helium' });
  expect(pickerState({ provider: 'vertex', group: 'extraction', models: [{ value: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite' }], route: {},
    defaults: { extraction: 'gemini-3.5-flash-lite', notes: 'gemini-helium' } }))
    .toEqual({ kind: 'default', slug: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite' });
  // Partial Gemini defaults (e.g. only Helium listed): notes gets its default, extraction asks for a choice.
  expect(pickerState({ provider: 'gemini', group: 'notes', models: [{ value: 'gemini-helium', label: 'Helium' }], route: {},
    defaults: { notes: 'gemini-helium' } })).toEqual({ kind: 'default', slug: 'gemini-helium', label: 'Helium' });
  expect(pickerState({ provider: 'gemini', group: 'extraction', models: [{ value: 'gemini-helium', label: 'Helium' }], route: {},
    defaults: { notes: 'gemini-helium' } })).toEqual({ kind: 'needs-choice' });
  // Gemini / Vertex with no resolvable default ask for a choice.
  expect(pickerState({ provider: 'gemini', group: 'notes', models, route: {} })).toEqual({ kind: 'needs-choice' });
  expect(pickerState({ provider: 'vertex', group: 'notes', models, route: {} })).toEqual({ kind: 'needs-choice' });
  expect(pickerState({ provider: 'openrouter', group: 'notes', models, route: { model: 'a/b' } })).toEqual({ kind: 'chosen' });
});

test('a model that left the catalog is reported by name and provider, unless the catalog itself errored', () => {
  const state = pickerState({ provider: 'openrouter', group: 'notes', models: [{ value: 'a/b', label: 'B' }], route: { model: 'old/model' } });
  expect(state).toEqual({ kind: 'vanished', model: 'old/model' });
  expect(pickerState({ provider: 'openrouter', group: 'notes', models: [], route: { model: 'a/b' }, catalogErrored: true })).toEqual({ kind: 'chosen' });
  expect(pickerState({ provider: 'gemini', group: 'extraction', models: [], route: {}, catalogErrored: true })).toEqual({ kind: 'none' });
});

test('privacy copy, Claude warning, and Google credit tip match the spec', () => {
  expect(KEY_PROVIDER_COPY.openrouter.privacy).toContain('not storing or training');
  expect(KEY_PROVIDER_COPY.gemini.privacy).toContain('free-tier');
  expect(KEY_PROVIDER_COPY.opencode.privacy).toContain('free');
  expect(KEY_PROVIDER_COPY.vertex.privacy).toContain('Google Cloud');
  for (const copy of Object.values(KEY_PROVIDER_COPY)) expect(copy.privacy).not.toContain('$10');
  expect(ANTHROPIC_SIGN_IN_COPY).toContain('Claude');
  expect(ANTHROPIC_SIGN_IN_COPY).not.toContain('Google');
  expect(GOOGLE_CREDIT_TIP).toContain('Gemini platform (Vertex AI)');
  expect(GOOGLE_CREDIT_TIP).toContain('Gemini API');
  expect(GOOGLE_CREDIT_TIP).not.toMatch(/\$\d/);
  expect(GOOGLE_CREDIT_CLAIM_URL).toBe('https://developers.google.com/program');
});

test('failure messages name the provider and cover Vertex and Gemini region errors', () => {
  expect(modelFailureMessage('api_key_missing', 'gemini')).toBe('Save a Gemini API key in Settings.');
  expect(modelFailureMessage('api_key_missing', 'vertex')).toContain('Gemini platform (Vertex AI)');
  expect(modelFailureMessage('not_signed_in', 'vertex')).toContain('Google Cloud');
  expect(modelFailureMessage('project_required', 'vertex')).toContain('project');
  expect(modelFailureMessage('api_not_enabled', 'vertex')).toContain('Vertex AI API');
  expect(modelFailureMessage('region_not_supported', 'gemini')).toContain('Gemini platform (Vertex AI)');
  expect(modelFailureMessage('invalid_api_key', 'openrouter')).toContain(LLM_PROVIDER_NAMES.openrouter);
  expect(modelFailureMessage('model_not_found', 'opencode')).toContain('OpenCode');
});

test('models without structured output are marked in picker labels', () => {
  expect(modelOptionLabel({ displayName: 'MiniMax M3', structuredOutput: false })).toBe('MiniMax M3 (JSON by instructions)');
  expect(modelOptionLabel({ displayName: 'GLM 5', structuredOutput: true })).toBe('GLM 5');
  expect(modelOptionLabel({ displayName: 'GLM 5' })).toBe('GLM 5');
});
