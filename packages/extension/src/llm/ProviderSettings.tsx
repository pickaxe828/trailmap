import { Button } from '@astryxdesign/core/Button';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Link } from '@astryxdesign/core/Link';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { ANTHROPIC_DEFAULT_MODELS, LLM_PROVIDER_NAMES, LlmProviderId, type GoogleCloudStatus, type KeyedProviderId, type LlmTaskGroup } from '@trailmap/shared';
import { useEffect, useState } from 'react';
import type { CompanionStatus, ResponseFor } from '../companion/client';
import { onCompanionEvent, requestCompanion } from '../companion/relay';
import { ChatGptConnection } from '../ui/ChatGptConnection';
import { GoogleCloudConnection } from '../ui/GoogleCloudConnection';
import {
  ANTHROPIC_SIGN_IN_COPY, COMPANION_UPDATE_COPY, GOOGLE_CREDIT_CLAIM_URL, GOOGLE_CREDIT_TIP, KEY_PROVIDER_COPY,
  VERTEX_UPDATE_COPY, hasNoFirstModelFallback, isKeyedProvider, keyProviderLabel, modelOptionLabel,
  offeredKeyProviders, offeredProviders, pickerState, providerShortName, providerStatusText, vanishedModelMessage,
  vertexEnableApiUrl,
} from './providers';
import { onModelRoutesChanged, readModelRoutes, saveModelRoute, type ModelRoutes } from './settings';

type Catalog = ResponseFor<'llm.models'>;

const TASK_HINTS: Record<LlmTaskGroup, string> = {
  extraction: 'Lighter models are usually faster and use less of your plan or budget for frequent Page extraction.',
  notes: 'Mid-tier models balance quality, speed, and cost for notes and merge decisions.',
};

function GoogleCreditTip() {
  return (
    <Text type="supporting" as="p">
      {GOOGLE_CREDIT_TIP}{' '}
      <Link hasUnderline href={GOOGLE_CREDIT_CLAIM_URL} target="_blank" rel="noopener noreferrer">
        Claim monthly Google Cloud credit
      </Link>
    </Text>
  );
}

/** Standalone Settings section; credentials are only held in the input until sent to the companion. */
export function ProviderSettings({ companion }: { companion: CompanionStatus }) {
  const connected = companion.state === 'connected';
  const [catalog, setCatalog] = useState<Catalog>();
  const [keyInputs, setKeyInputs] = useState<Partial<Record<KeyedProviderId, string>>>({});
  const [keySets, setKeySets] = useState<Partial<Record<KeyedProviderId, boolean>>>({});
  const [googleStatus, setGoogleStatus] = useState<GoogleCloudStatus>();
  const { providers: keyProviders, needsUpdate, needsVertexUpdate, canDeleteKeys, supportsVertex } = offeredKeyProviders(companion);
  const shownProviders = offeredProviders(keyProviders);
  const otherKeyProviders = keyProviders.filter((provider) => provider !== 'vertex');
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
    if (name === 'auth.changed' || name === 'auth.completed' || name === 'google.changed' || name === 'google.completed') {
      refresh((n) => n + 1);
    }
  }), []);

  useEffect(() => {
    let current = true;
    setCatalog(undefined);
    setCatalogError(undefined);
    setKeySets({});
    if (connected) {
      for (const provider of keyProviders) {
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
  }, [connected, version, canDeleteKeys, supportsVertex]);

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
    if (!canDeleteKeys) return;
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
      ? [{ value: model.slug, label: modelOptionLabel(model) }] : []);
  }

  function keyField(provider: KeyedProviderId) {
    return (
      <>
        <TextInput label={keyProviderLabel(provider)} type="password" autoComplete="off" hasSpellCheck={false}
          value={keyInputs[provider] ?? ''} onChange={(value) => setKeyInputs((inputs) => ({ ...inputs, [provider]: value }))} width="100%" />
        <HStack gap={2} wrap="wrap">
          <Button label={`Save ${providerShortName(provider)} key`} variant="secondary" size="sm" clickAction={() => saveKey(provider)}
            isDisabled={!(keyInputs[provider] ?? '').trim()} />
          {canDeleteKeys && keySets[provider] && <Button label={`Remove ${providerShortName(provider)} key`} variant="destructive" size="sm"
            clickAction={() => removeKey(provider)} />}
        </HStack>
      </>
    );
  }

  function taskFields(group: LlmTaskGroup, title: string) {
    if (!routes) return null;
    const route = routes[group];
    const models = modelsFor(route.provider);
    const choices = shownProviders.map((provider) => ({ value: provider, label: LLM_PROVIDER_NAMES[provider],
      disabled: provider !== 'chatgpt' && provider !== route.provider && modelsFor(provider).length === 0 }));
    const providerStatus = catalog?.providers?.find(({ provider }) => provider === route.provider);
    const catalogErrored = Boolean(providerStatus?.error);
    const defaults = providerStatus?.defaultModels;
    const state = pickerState({ provider: route.provider, group, models, route, defaults, catalogErrored });
    const missing = state.kind === 'vanished' ? state.model : undefined;
    // The "automatic" option always describes what an unset model would resolve to, even while one is chosen.
    const unset = pickerState({ provider: route.provider, group, models, route: {}, defaults, catalogErrored });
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
          if (provider === 'chatgpt' || hasNoFirstModelFallback(provider)) return save(provider);
          const available = modelsFor(provider);
          const preferred = provider === 'anthropic' ? ANTHROPIC_DEFAULT_MODELS[group] : undefined;
          save(provider, available.find(({ value }) => value === preferred)?.value ?? available[0]?.value);
        }} />
        {state.kind === 'needs-choice' && <Text as="p" role="status">{LLM_PROVIDER_NAMES[route.provider]} has no default model. Choose one to use it for {title.toLowerCase()}.</Text>}
        {state.kind === 'vanished' && <Text as="p" role="alert">{vanishedModelMessage(route.provider, state.model)}</Text>}
        <Selector label={`${title} model`} description={TASK_HINTS[group]} value={route.model ?? ''} hasSearch={models.length > 8}
          options={[
            automatic,
            ...(missing ? [{ value: missing, label: `${missing} (unavailable)`, disabled: true }]
              : route.model && catalogErrored ? [{ value: route.model, label: route.model, disabled: true }] : []),
            ...models,
          ]}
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
          {supportsVertex && (
            <VStack gap={1} hAlign="start" as="section" aria-label={`${LLM_PROVIDER_NAMES.vertex} settings`}>
              <Heading level={3}>{LLM_PROVIDER_NAMES.vertex}</Heading>
              <Text type="supporting" as="p">{KEY_PROVIDER_COPY.vertex.privacy}</Text>
              <GoogleCreditTip />
              <GoogleCloudConnection onStatusChange={setGoogleStatus} />
              <Text type="label" as="p">Use an API key instead</Text>
              {keyField('vertex')}
            </VStack>
          )}
          {catalog && shownProviders.map((provider) => {
            const entry = catalog.providers?.find((item) => item.provider === provider);
            const text = providerStatusText(catalog, provider, isKeyedProvider(provider) ? keySets[provider] : undefined, googleStatus?.signedIn);
            return (
              <Text as="p" key={provider}>
                {LLM_PROVIDER_NAMES[provider]}: {text}
                {provider === 'vertex' && entry?.error === 'api_not_enabled' && entry.projectId && (
                  <>
                    {' · '}
                    <Link hasUnderline href={vertexEnableApiUrl(entry.projectId)} target="_blank" rel="noopener noreferrer">
                      Enable Vertex AI API
                    </Link>
                  </>
                )}
              </Text>
            );
          })}
          {catalog?.providers?.find(({ provider, error }) => provider === 'ollama' && error === 'provider_unreachable') && (
            <Text type="supporting">Start Ollama on this computer, install a local model, then refresh providers.</Text>
          )}
          {!catalog && !catalogError && <Text role="status">Checking model providers…</Text>}
          {catalogError && <Text role="alert">{catalogError}</Text>}
          {needsUpdate && <Text role="status">{needsVertexUpdate ? VERTEX_UPDATE_COPY : COMPANION_UPDATE_COPY}</Text>}
          {(Object.keys(keySets).length > 0 || catalog) && otherKeyProviders.map((provider) => (
            <VStack key={provider} gap={1} hAlign="start" as="section" aria-label={`${LLM_PROVIDER_NAMES[provider]} settings`}>
              <Heading level={3}>{LLM_PROVIDER_NAMES[provider]}</Heading>
              <Text type="supporting" as="p">{KEY_PROVIDER_COPY[provider].privacy}</Text>
              {provider === 'anthropic' && <Text type="supporting" as="p">{ANTHROPIC_SIGN_IN_COPY}</Text>}
              {provider === 'gemini' && <GoogleCreditTip />}
              {keyField(provider)}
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
