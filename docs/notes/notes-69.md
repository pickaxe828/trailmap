# Ticket 69: keyed provider plumbing

- `LlmProviderId` gained `openrouter`, `gemini`, `opencode`; `KeyedProviderId` (shared `llm.ts`) is the subset that takes an API key and is what `keys.*` accept.
- Key removal is a separate verb, `keys.delete` (the secret store already has `delete`). It answers `keySet: false`.
- Secret accounts: `keyAccount(provider)` in `companion/src/llm/providers.ts`. Anthropic keeps `anthropic.api-key`; the others use `<provider>.api-key`.
- `companion.hello` carries `keyedProviders: true`. The extension does not read it yet (the Settings ticket does).
- Until the shared OpenAI-compatible provider lands, the three new providers are placeholders in `providers.ts`: `api_key_missing` with no key, otherwise `provider_rejected` ("not available in this companion version yet"). Replace `notImplementedProvider` there.
- The extension relay (`companion/relay.ts` `pageVerbs`) does not yet list `keys.delete`; the Settings ticket adds it with its sender policy.
