import { Button } from '@astryxdesign/core/Button';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { ANTHROPIC_DEFAULT_MODELS, LLM_PROVIDER_NAMES, LlmProviderId, KeyedProviderId, type LlmTaskGroup } from '@trailmap/shared';
import { useEffect, useState } from 'react';
import type { CompanionStatus, ResponseFor } from '../companion/client';
import { onCompanionEvent, requestCompanion } from '../companion/relay';
import { ChatGptConnection } from '../ui/ChatGptConnection';
import {
  COMPANION_UPDATE_COPY, KEY_PROVIDER_COPY, SUBSCRIPTION_SIGN_IN_COPY, keyProviderLabel, offeredKeyProviders, pickerState,
  providerStatusText, vanishedModelMessage, keyShortName,
} from './providers';
import { onModelRoutesChanged, readModelRoutes, saveModelRoute, type ModelRoutes } from './settings';

type Catalog = ResponseFor<'llm.models'>;
const isKeyed = (provider: LlmProviderId): provider is KeyedProviderId => KeyedProviderId.safeParse(provider).success;

const TASK_HINTS: Record<LlmTaskGroup, string> = {
  extraction: 'Lighter models are usually faster and use less of your plan or budget for frequent Page extraction.',
  notes: 'Mid-tier models balance quality, speed, and cost for notes and merge decisions.',
};

/** Standalone Settings section; credentials are only held in the input until sent to the companion. */
export function ProviderSettings({ companion }: { companion: CompanionStatus }) {
  const connected = companion.state === 'connected';
  const [catalog, setCatalog] = useState<Catalog>();
  const [keyInputs, setKeyInputs] = useState<Partial<Record<KeyedProviderId, string>>>({});
  const [keySets, setKeySets] = useState<Partial<Record<KeyedProviderId, boolean>>>({});
  const { providers: keyProviders, needsUpdate } = offeredKeyProviders(companion);
  const providersKey = keyProviders.join();
  const [routes, setRoutes] = useState<ModelRoutes>();
  const [version, refresh] = useState(0);
  const [error, setError] = useState<string>();
  const [catalogError, setCatalogError] = useState<string>();

  useEffect(() => {
    let revision = 0;
    const read = () => {
      const request = ++revision;
      void readModelRoutes().then(
        (routes) => { if (revision === request) setRoutes(routes); },
        () => { if (revision === request) setError('Could not read the saved model choices.'); },
      );
    };
    const stop = onModelRoutesChanged(read);
    read();
    return () => { revision++; stop(); };
  }, []);

  useEffect(() => onCompanionEvent(({ name }) => {
    if (name === 'auth.changed' || name === 'auth.completed') refresh((n) => n + 1);
  }), []);

  useEffect(() => {
    let current = true;
    setCatalog(undefined);
    setCatalogError(undefined);
    setKeySets({});
    if (connected) {
      for (const provider of providersKey.split(',') as KeyedProviderId[]) {
        void requestCompanion('keys.status', { provider }).then(
          ({ keySet }) => { if (current) setKeySets((sets) => ({ ...sets, [provider]: keySet })); },
          () => {}, // An unavailable secret store must not hide the other provider catalogs.
        );
      }
      void requestCompanion('llm.models', {}).then(
        (result) => {
          if (!current) return;
          if (result.providers) setCatalog(result);
          else setCatalogError('Update the companion to use model provider settings.');
        },
        () => { if (current) setCatalogError('Could not check model providers. Refresh or update the companion.'); },
      );
    } else {
      setKeyInputs({});
    }
    return () => { current = false; };
  }, [connected, version, providersKey]);

  async function saveKey(provider: KeyedProviderId) {
    const key = keyInputs[provider] ?? '';
    setError(undefined);
    setKeyInputs((inputs) => ({ ...inputs, [provider]: '' }));
    try {
      await requestCompanion('keys.set', { provider, key });
      refresh((n) => n + 1);
    } catch {
      setError(`Could not save the ${keyProviderLabel(provider)}. Check the key and the companion connection.`);
    }
  }

  async function removeKey(provider: KeyedProviderId) {
    setError(undefined);
    try {
      await requestCompanion('keys.delete', { provider });
      refresh((n) => n + 1);
    } catch {
      setError(`Could not remove the ${keyProviderLabel(provider)}. Check the companion connection.`);
    }
  }

  function modelsFor(provider: LlmProviderId) {
    return (catalog?.models ?? []).flatMap((model) => 'provider' in model && model.provider === provider
      ? [{ value: model.slug, label: model.displayName }] : []);
  }

  function taskFields(group: LlmTaskGroup, title: string) {
    if (!routes) return null;
    const route = routes[group];
    const models = modelsFor(route.provider);
    const shown = LlmProviderId.options.filter((provider) => !isKeyed(provider) || keyProviders.includes(provider));
    const choices = shown.map((provider) => ({ value: provider, label: LLM_PROVIDER_NAMES[provider],
      disabled: provider !== 'chatgpt' && provider !== route.provider && modelsFor(provider).length === 0 }));
    const defaults = catalog?.providers?.find(({ provider }) => provider === route.provider)?.defaultModels;
    const state = pickerState({ provider: route.provider, group, models, route, defaults });
    const missing = state.kind === 'vanished' ? state.model : undefined;
    // The "automatic" option always describes what an unset model would resolve to, even while one is chosen.
    const unset = pickerState({ provider: route.provider, group, models, route: {}, defaults });
    const automatic = { value: '', label: unset.kind === 'default' ? `Default: ${unset.label}`
      : unset.kind === 'needs-choice' ? 'Choose a model' : 'Automatic (no model available)' };
    const save = (provider: LlmProviderId, model?: string) => {
      setError(undefined);
      void saveModelRoute(group, { provider, model }).catch(() => setError('Could not save the model choice.'));
    };
    return (
      <VStack gap={1}>
        <Heading level={3}>{title}</Heading>
        <Selector label={`${title} provider`} options={choices} value={route.provider} onChange={(value) => {
          const provider = LlmProviderId.parse(value);
          if (provider === 'chatgpt') return save(provider);
          const available = modelsFor(provider);
          if (provider === 'openrouter' || provider === 'opencode' || provider === 'gemini') return save(provider);
          const preferred = provider === 'anthropic' ? ANTHROPIC_DEFAULT_MODELS[group] : undefined;
          save(provider, available.find(({ value }) => value === preferred)?.value ?? available[0]?.value);
        }} />
        {state.kind === 'needs-choice' && <Text as="p" role="status">{LLM_PROVIDER_NAMES[route.provider]} has no default model. Choose one to use it for {title.toLowerCase()}.</Text>}
        {state.kind === 'vanished' && <Text as="p" role="alert">{vanishedModelMessage(route.provider, state.model)}</Text>}
        <Selector label={`${title} model`} description={TASK_HINTS[group]} value={route.model ?? ''} hasSearch={models.length > 8}
          options={[automatic, ...(missing ? [{ value: missing, label: `${missing} (unavailable)`, disabled: true }] : []), ...models]}
          onChange={(model) => save(route.provider, model || undefined)} />
        {route.model && state.kind === 'chosen' && unset.kind === 'default' && <Text as="p" type="supporting">{automatic.label}</Text>}
      </VStack>
    );
  }

  return (
    <VStack as="section" id="model-providers" gap={3}>
      <Heading level={2}>Model providers</Heading>
      <Text type="supporting" as="p">Eligible browsing text goes to the chosen provider. Ollama runs locally. Use separate models for Page extraction and for notes and merge decisions.</Text>
      {!connected && <Text role="status">Connect the companion to set up model providers.</Text>}
      {connected && (
        <VStack gap={2} hAlign="start">
          <ChatGptConnection />
          {catalog && LlmProviderId.options.filter((provider) => !isKeyed(provider) || keyProviders.includes(provider)).map((provider) => (
            <Text as="p" key={provider}>{LLM_PROVIDER_NAMES[provider]}: {providerStatusText(catalog, provider, isKeyed(provider) ? keySets[provider] : undefined)}</Text>
          ))}
          {catalog?.providers?.find(({ provider, error }) => provider === 'ollama' && error === 'provider_unreachable') && (
            <Text type="supporting">Start Ollama on this computer, install a local model, then refresh providers.</Text>
          )}
          {!catalog && !catalogError && <Text role="status">Checking model providers…</Text>}
          {catalogError && <Text role="alert">{catalogError}</Text>}
          {needsUpdate && <Text role="status">{COMPANION_UPDATE_COPY}</Text>}
          <Text type="supporting" as="p">{SUBSCRIPTION_SIGN_IN_COPY}</Text>
          {(Object.keys(keySets).length > 0 || catalog) && keyProviders.map((provider) => (
            <VStack key={provider} gap={1} hAlign="start" as="section" aria-label={`${LLM_PROVIDER_NAMES[provider]} settings`}>
              <Heading level={3}>{LLM_PROVIDER_NAMES[provider]}</Heading>
              <Text type="supporting" as="p">{KEY_PROVIDER_COPY[provider].privacy}</Text>
              <TextInput label={keyProviderLabel(provider)} type="password" autoComplete="off" hasSpellCheck={false}
                value={keyInputs[provider] ?? ''} onChange={(value) => setKeyInputs((inputs) => ({ ...inputs, [provider]: value }))} width="100%" />
              <HStack gap={2} wrap="wrap">
                <Button label={`Save ${keyShortName(provider)} key`} variant="secondary" size="sm" clickAction={() => saveKey(provider)}
                  isDisabled={!(keyInputs[provider] ?? '').trim()} />
                {keySets[provider] && <Button label={`Remove ${keyShortName(provider)} key`} variant="destructive" size="sm"
                  clickAction={() => removeKey(provider)} />}
              </HStack>
            </VStack>
          ))}
          <Button label="Refresh providers" size="sm" onClick={() => refresh((n) => n + 1)} />
        </VStack>
      )}
      {connected && catalog && taskFields('extraction', 'Extraction')}
      {connected && catalog && taskFields('notes', 'Notes')}
      {error && <Text role="alert">{error}</Text>}
    </VStack>
  );
}
