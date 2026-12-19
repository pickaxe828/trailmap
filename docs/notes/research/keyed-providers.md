# OpenRouter, Gemini API (OpenAI-compatible) and OpenCode: endpoints, structured output, catalogs, errors, privacy

Checked **2026-12-19** against vendor docs (page-by-page dates in §7). Research for ticket 68 / epic #155; tickets #158–#160 follow this note where it disagrees with the spec.

Verification level: everything below comes from the vendors' own published docs, plus a few **unauthenticated** calls: OpenRouter's public `GET /api/v1/models` (+ per-model `/endpoints`, `/endpoints/zdr`), OpenCode's public `GET /inference/v1/models` and `/inference/go/v1/models`, and one bad-credential `POST` per vendor. **No real key was used and no completion was run**, so real model behaviour, the `response_format` rejection bodies and the models-list shape for Gemini are unverified. Those gaps are listed in §8.

## 0. Where the spec is wrong or incomplete (read this first)

| # | Spec assumption (#155) | What the vendors say | Consequence for the implementer |
|---|---|---|---|
| 1 | OpenRouter "no allowed upstream" surfaces as a rejection to map to `provider_rejected`. | It is **HTTP 404** `{"error":{"code":404,"message":"No allowed providers are available for the selected model. …"}}` (documented under router metadata). The generic error list also has **503** "no available model provider that meets your routing requirements". | The spec's "404 → `model_not_found`" rule would swallow it. Check the message prefix `No allowed providers are available` (and 503) **before** the generic 404 rule, then return `provider_rejected` with "pick another model". An unknown model id on OpenRouter was **not** confirmed (see §8). |
| 2 | 402 / out-of-credit → `provider_quota_exceeded`. | 402 is credits, but OpenRouter has three kinds: `metadata.limit_source` = `openrouter_credits` (balance), `openrouter_key_limit` (key cap), or **`openrouter_in_flight_budget`** (transient, carries `Retry-After`). Also **budget caps are 403**, not 402 (`limit_source` `openrouter_guardrail_budget` / `openrouter_workspace_budget` / `openrouter_key_limit`), and 403 is also used for guardrail and moderation blocks. | 402 with `limit_source: openrouter_in_flight_budget` or a `Retry-After` header → `provider_rate_limited` with `retryAfterMs`. Other 402 → `provider_quota_exceeded`. A 403 whose `metadata.limit_source` is set → `provider_quota_exceeded`, **not** `invalid_api_key`; a 403 without budget metadata → `provider_rejected` (guardrail/moderation block). Only 401 → `invalid_api_key`. |
| 3 | OpenRouter errors are HTTP errors. | Errors that happen **during generation return HTTP 200** with the error in the body: top-level `error`, or `choices[0].error` next to partial content. | Always check `body.error ?? body.choices?.[0]?.error` on a 200 before reading content, and map `error.code` as if it were the status. |
| 4 | Gemini bad key → 401/403 → `invalid_api_key`. | Live probe of the OpenAI-compatible endpoint with a bad key returns **HTTP 400** `{"error":{"code":400,"message":"Please pass a valid API key","status":"INVALID_ARGUMENT"}}`. `/chat/completions` wraps it in an **array**: `[{"error":{…}}]`; `/models` does not. | Gemini needs an error override: 400 whose message mentions `valid API key` → `invalid_api_key`. The body parser must accept both `{error}` and `[{error}]`. |
| 5 | Gemini defaults = "newest Flash-Lite for extraction, newest Flash for notes", detected like ChatGPT's slug regex. | The newest generation has **no Flash/Flash-Lite names**: Gemini 4 is `gemini-4-carbon`, `gemini-4-neon`, `gemini-helium`, `gemini-4-hydrogen` (codenames). Flash-named ids are the older line: `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-3.8-flash`, `gemini-3.6-flash`. `gemini-helium` is Google's "default general-purpose" model at $1.50/$7.50 per 1M. | A pure slug regex still works for the Flash-named line but quietly skips the models Google now recommends. See §2.5 for a recommendation; the choice of whether Helium is a "notes default" is the user's to make. |
| 6 | OpenCode is one provider with one endpoint and one key. | OpenCode has **two catalogs and two Chat Completions base URLs**: OpenCode Models (Zen) `https://opencode.ai/inference/openai/v1` and Go `https://opencode.ai/inference/go/openai/v1`. Zen is pay-as-you-go credits; Go is a subscription ($10/month Go, $40 Go Plus). Each model is served by **one API family**; Chat Completions is only for open models (23 of 85 chat models on Zen, 18 of 30 on Go). GPT models are Responses-only; Claude and Qwen-Max are Messages-only. | The catalog filter must keep only models whose `api` object has a `chat-completions` entry. One provider can cover Zen **or** Go, not both, unless the profile carries both bases (§4.1). |
| 7 | "Some free OpenCode models may use the data while they're free", so warn. | **Free-tier chat models are only available from within OpenCode; other clients receive HTTP 403 even with an API key.** The public catalog still lists them (8 of 23 on Zen). | Filter out every `cost.text.input.price == 0` model (and Go's `*-contributor*`) or Trailmap lists models that always 403. The warning still applies to paid models whose provider keeps data (§6.3), but not to free models, which Trailmap can't call. |
| 8 | Go works like any API key. | Go "is designed for OpenCode and other coding agents": traffic is monitored for abuse, clients should send their own `User-Agent` and a stable **`x-opencode-session`** header. A bare Go chat call without it returns **400 `MissingSessionID`**. | Go calls must send `x-opencode-session` (a per-job id is enough) and a Trailmap `User-Agent`. Trailmap's traffic (page summaries) is not "typical coding agent traffic", so Go may be throttled or blocked. Treat Go as best-effort and say so in Settings. |
| 9 | OpenRouter's catalog filter keeps `response_format`/`structured_outputs`. | Live catalog (475 models): **423** list `response_format`, **411** list `structured_outputs`, and the default list already contains only models with a text output (but includes text+image and text+audio output models). `response_format` alone means `json_object` at best. | Require `structured_outputs` to offer `json_schema`; a model with only `response_format` can be offered as "JSON mode only" (§1.3 fallback). Keep models whose `architecture.output_modalities` includes `text`. |
| 10 | Google AI Pro includes $10/month of Google Cloud credit (spec Problem Statement). | **Not confirmed.** Google's billing docs describe Prepay credit and tiers, and say nothing of the Google AI Pro credit. | Do not state the $10 figure in Settings or the privacy policy until a primary source is found. |
| 11 | Gemini terms: "free-tier key's prompts may be used by Google". | Confirmed, with more: Unpaid Services data may be **read by human reviewers**. Paid tier content is not used to improve products. | Settings copy can be stronger (§6.2). |

## 1. OpenRouter

Docs: openrouter.ai/docs (`api-reference/errors`, `api-reference/limits`, `api-reference/list-available-models`, `features/structured-outputs`, `features/provider-routing`, `api-reference/overview`), checked 2026-12-19.

### 1.1 Request
- Base URL `https://openrouter.ai/api/v1`. Chat Completions `POST /chat/completions`. Auth `Authorization: Bearer <key>`. Keys look like `sk-or-v1-…`.
- Body is OpenAI-shaped. Provider routing goes in a top-level `provider` object:
  `provider: { data_collection: "deny", require_parameters: true }`. Both fields exist (`data_collection`: `"allow"` default or `"deny"`; `require_parameters`: boolean, default `false`). `zdr: true` also exists and is **stricter** (see §6.1).
- Structured output:
  ```json
  { "response_format": { "type": "json_schema",
      "json_schema": { "name": "<task>", "strict": true, "schema": { … } } } }
  ```
  Chat Completions nests under `json_schema`; the Responses API uses `text.format` instead. `name` is required.
- `require_parameters: true` is what makes `response_format` a hard requirement: without it, a provider that does not support it **ignores it** and the request still succeeds with unconstrained text. With it, only endpoints supporting every sent parameter are used.
- Support is **per endpoint (upstream), not per model**, so a model can list `structured_outputs` while only some of its upstreams honour it. With `require_parameters: true` plus `data_collection: deny`, the surviving set can be empty (the 404 in §0 row 1).
- OpenRouter's docs say `strict: true` is only a hint on some endpoints ("others translate your schema… or treat it as a strong hint"). Always re-validate (the spec already does).
- Reasoning models: a reasoning model that spends all of `max_tokens` on thinking returns **200 with `finish_reason: "length"` and empty `content`**. Retrying does not help; the reply is invalid output. Catalog entries have `reasoning: { mandatory, supported_efforts, default_effort }`. For `mandatory` models, leave `max_tokens` unset or generous.
- Optional `HTTP-Referer` / `X-Title` attribution headers exist in OpenRouter's docs but were not re-verified here; Trailmap should not send them (privacy: they identify the app, not the user, but there is no need).

### 1.2 Schema keyword support
OpenRouter forwards to the upstream, so **keyword support depends on the model's upstream**: OpenAI-family endpoints are strict-mode (every property required, `additionalProperties: false`, no `minLength`-style keywords), Gemini upstreams use the Gemini subset (§2.2), Anthropic upstreams use Anthropic's (see `anthropic-ollama-structured.md` §1). The docs do not publish a single OpenRouter list. Recommendation: send the **most relaxed** schema (the existing Anthropic relaxation: all properties required, `additionalProperties:false`, no numeric/length/pattern constraints, no `oneOf`/`not`), then validate with the original schema.

### 1.3 `response_format` rejection
**Not confirmed** (needs a key to provoke). OpenRouter's documented behaviour is "ignore unless `require_parameters`", and with `require_parameters: true` an unsupported parameter yields the 404 "No allowed providers…" rather than a 400 naming `response_format`. So the spec's "400 that names `response_format`" fallback may never fire on OpenRouter; the realistic fallback trigger is that 404/503. Implement the fallback trigger as "status 400, or the no-allowed-providers 404, and the body mentions `response_format`, `json_schema` or `structured`", and in the fallback drop `require_parameters` for the **plain-instruction** request only if the user accepts it (it does not weaken `data_collection`). Flag for the test author: mock both shapes.

### 1.4 Models endpoint
- `GET /api/v1/models` is **public** (key optional), 200, ~1 MB (475 models on 2026-12-19). Shape: `{ data: [ { id, canonical_slug, name, created, context_length, architecture: { modality, input_modalities, output_modalities, tokenizer, instruct_type }, pricing: { prompt, completion, … } (decimal strings, USD per token), top_provider: { context_length, max_completion_tokens, is_moderated }, supported_parameters: string[], default_parameters, reasoning?, endpoints?: string[] (e.g. "/api/v1/chat/completions"), expiration_date, … } ] }`.
- Query filters: `output_modalities` (default text-output; `all` for everything), `supported_parameters=structured_outputs`, `endpoints`, `q`, `limit`, `sort`. Server-side `?supported_parameters=structured_outputs` shrinks the download.
- Counts today: 423 with `response_format`, 411 with `structured_outputs`. Only **13** models are `:free`, and only 4 of those list `structured_outputs`.
- `GET /api/v1/models/user` (key required) returns the catalog filtered to models **the key's account may use under its privacy settings**. Prefer it when a key is saved; the public list can include models the account's privacy settings will refuse.
- `GET /api/v1/models/{author}/{slug}/endpoints` lists upstreams with `supported_parameters`, quantization, uptime, `status`. It carries **no data-policy field**. `GET /api/v1/endpoints/zdr` (public) lists endpoints with Zero Data Retention. So a picker cannot tell which models survive `data_collection: deny` from the catalog alone; an optional "ZDR available" badge could come from `/endpoints/zdr` (unverified usefulness).
- Alias ids start with `~` (e.g. `~google/gemini-…-latest`, with `alias_target`) and free variants end in `:free`. Keep ids verbatim.

### 1.5 Errors
Body: `{ "error": { "code": number, "message": string, "metadata"?: {…} } }`; HTTP status equals `error.code`. Confirmed live: no key → 401 `{"error":{"message":"No cookie auth credentials found","code":401}}`; bad key → 401 `{"error":{"message":"User not found.","code":401}}`.

| Status | Meaning (docs) | Map to |
|---|---|---|
| 400 | invalid/missing params (also bad model id, **unconfirmed**) | `provider_rejected` |
| 401 | invalid or disabled key | `invalid_api_key` |
| 402 | insufficient credits, or key limit, or in-flight budget (§0 row 2) | `provider_quota_exceeded`, or `provider_rate_limited` when `Retry-After`/`in_flight_budget` |
| 403 | budget cap (`metadata.limit_source` set), guardrail block, moderation flag | `provider_quota_exceeded` for budget; `provider_rejected` otherwise |
| 404 | **no allowed providers** (routing) | `provider_rejected` (check message first) |
| 408 | request timed out | `provider_unreachable` |
| 429 | rate limited | `provider_rate_limited` |
| 502 | model down / invalid response from it | `usage_unavailable` |
| 503 | no provider meets routing requirements | `provider_rejected` (it is the same condition as the 404; both can occur) |
| 5xx other | server | `usage_unavailable` |

`Retry-After` (seconds, may be absent) is documented on **429, 503 and some 402**. Free-model caps: **20 requests/min and 50/day** if less than ~9 credits were ever bought, **1000/day** otherwise (the key endpoint `GET /api/v1/key` reports `free_model_daily_requests {used, limit, remaining}`). Daily windows are UTC. Whether a daily-cap 429 carries `Retry-After` was **not confirmed**; if absent, wait until the next 00:00 UTC. New accounts also have a temporary per-model RPM limit (429 message starts `Rate limit reached: new accounts are limited to`). Per-model upstream errors add `metadata.error_type` / `metadata.provider_code`; `error_type` is the stable field. 500s are masked.

### 1.6 `finish_reason`
`choices[0].finish_reason` is OpenAI-style (`stop`, `length`, …) plus `native_finish_reason` (the upstream's own string, e.g. `completed`). The documented example shows `stop`. The full OpenRouter value list was not found in the pages fetched; the spec's rule "anything but `stop` is invalid output" is safe, but make `tool_calls`/`function_call` count as invalid too.

## 2. Gemini API, OpenAI-compatible endpoint (Google AI Studio key)

Docs: ai.google.dev/gemini-api/docs (`openai`, `structured-output`, `models`, `latest-model`, `api-errors`, `billing`, `pricing`, `rate-limits`) and ai.google.dev/gemini-api/terms, checked 2026-12-19.

### 2.1 Request
- Base URL `https://generativelanguage.googleapis.com/v1beta/openai/` (trailing slash in docs; build URLs by joining without a double slash). Chat Completions `POST …/chat/completions`. Auth `Authorization: Bearer <GEMINI_API_KEY>` (confirmed in the REST examples). Models `GET …/models` with the same header.
- Structured output (docs, REST via the OpenAI SDK): `response_format` as `zodResponseFormat` output, i.e. `{type:"json_schema", json_schema:{name, strict?, schema}}`. The page has no standalone description of `json_object`; **unconfirmed**.
- Thinking: `reasoning_effort` maps to `thinking_level`/budget; values: `minimal|low|medium|high|xhigh` depending on model. `minimal` is only valid on `gemini-helium` among Gemini 4 models and returns 400 `INVALID_ARGUMENT` on the rest. **Send no `reasoning_effort`** (the spec says no extra sampling parameters) and let the model default apply; note that default thinking uses output tokens (priced as output).
- Unknown parameters on the compatibility layer are "silently ignored" (stated for the images endpoint; assume the same).

### 2.2 Schema keywords (native Gemini structured-output page)
Supported: `type`, `enum`, `format` (`date-time`, `date`, `time`), `properties`, `required`, `additionalProperties`, `items`, `prefixItems`, `minItems`, `maxItems`, `minimum`, `maximum`, `anyOf`, `$ref`/`$defs`. **Stripped without error** (so they cannot cause a 400, but are not enforced): `minLength`, `maxLength`, `minProperties`, `maxProperties`, `uniqueItems`, `contains`, `minContains`, `maxContains`. **Ignored**: `allOf`; `oneOf` behaves as `anyOf`; `anyOf`/`oneOf` next to a sibling `type` is ignored. Very large or deeply nested schemas may be rejected. This is the most permissive of the three; the shared relaxed schema is fine, but keep `anyOf` branches self-contained and without a sibling `type`.

### 2.3 Models endpoint
`GET {base}/models`, header `Authorization: Bearer <key>`. Docs show only `for model in client.models.list(): print(model.id)` and `models.retrieve("gemini-helium")`; the response shape (OpenAI list: `{object:"list", data:[{id, object:"model", owned_by,…}]}`) and whether ids carry the `models/` prefix are **not documented in the fetched page and not confirmed** (no key to call it). Implement defensively: strip a leading `models/`, accept `data` or `models`. The OpenAI-shaped list has **no capability fields**, so "text-generation models only" must be done by **id**, not by metadata: keep ids matching `^gemini-` and drop those containing `embedding`, `tts`, `image`, `live`, `transcribe`, `omni`, `robotics`, `decision`, `nano-banana`, `veo`, `lyria`, `genie`, `native-audio`, `computer-use`. The native endpoint `GET /v1beta/models` returns `supportedGenerationMethods` (contains `generateContent`) and would allow a proper filter, but that is a second fixed URL and a different response shape; only add it if the id filter proves too brittle.

### 2.4 Errors
Google's error table (api-errors): `invalid_request` 400, `failed_precondition` 400 (e.g. billing not enabled), `authentication` 401, **`payment_required` 402 ("Prepay credit balance is depleted"; don't retry)**, `permission_denied` 403, `not_found` 404, **`model_not_found` 404**, `rate_limit_exceeded` / `quota_exceeded` / `too_many_requests` 429, 5xx. Native error body: `{error:{code, message, status}}` with `status` like `INVALID_ARGUMENT`, `RESOURCE_EXHAUSTED`, `UNAVAILABLE`. Confirmed live (bad key): **400 `INVALID_ARGUMENT` "Please pass a valid API key"** (§0 row 4). Troubleshooting page: retry `429 RESOURCE_EXHAUSTED` and `503 UNAVAILABLE` with exponential backoff; spend-based 429s on paid tiers use a rolling 10-minute window. `Retry-After` for Gemini 429 was **not documented** in what was fetched; use backoff (a fixed floor such as 60 s) when absent.

| Status | Map to |
|---|---|
| 400 + "valid API key" | `invalid_api_key` (override) |
| 400 `failed_precondition` | `provider_quota_exceeded` ("Check billing", billing disabled) |
| 400 other | `provider_rejected` |
| 401, 403 | `invalid_api_key` (403 may also mean a restricted project) |
| 402 | `provider_quota_exceeded` |
| 404 (`model_not_found`, or message names the model) | `model_not_found` |
| 429 | `provider_rate_limited` (daily `quota_exceeded` on free tier also lands here) |
| 5xx | `usage_unavailable` |

### 2.5 Default model resolution
Current ids (docs, 2026-12-19): Flash-Lite line `gemini-3.1-flash-lite`, `gemini-3.5-flash-lite` ("Stable", "fastest, most cost-effective"; $0.30/$2.50 per 1M); Flash line `gemini-3.6-flash`, `gemini-3.8-flash` (called "previous-generation"); Gemini 4 line `gemini-helium` ($1.50/$7.50, "default general-purpose"), `gemini-4-hydrogen`, `gemini-4-neon` ($3/$15), `gemini-4-carbon` ($4/$20); alias `gemini-flash-latest`; deprecated `gemini-4-argon` (reroutes from 2026-12-15). Also `-preview` suffix ids and many non-text ids (TTS, image, live, transcribe, robotics, decision).

Recommendation for a resolver matching the ChatGPT one's shape (pure function over the catalog, no network): parse `^gemini-(\d+(?:\.\d+)*)-(flash-lite|flash)$` (no `-preview`, no suffix). **Extraction** = highest-versioned `flash-lite`; **notes** = highest-versioned `flash`; if none, step to the other tier, then `undefined` (Settings then asks the user to choose). That yields `gemini-3.5-flash-lite` and `gemini-3.8-flash` today, both stable. It deliberately **ignores the codename models**, including `gemini-helium`, because the codename line has no tier in its name to parse; whether to prefer Helium for notes is a product decision (more capable, ~5× the Flash-Lite price). Do not rely on the `gemini-flash-latest` alias (moves silently, no version to show).

### 2.6 `finish_reason`
Not documented in the OpenAI-compat page fetched. Native values include `STOP`, `MAX_TOKENS`, `SAFETY`, `RECITATION`; the compat layer maps to OpenAI's (`stop`, `length`, `content_filter`) by convention. **Unconfirmed**; implement "anything but `stop` is invalid output" and compare case-insensitively.

## 3. OpenCode (Zen pay-as-you-go and Go)

Docs: opencode.ai/docs/console/models, /docs/console/api, /docs/console/api/inference, /docs/console/api/models, /docs/console/go, plus public catalogs `GET /inference/v1/models` and `/inference/go/v1/models`, checked 2026-12-19. Naming: the docs now call Zen "OpenCode Models / Console"; keep "Zen" only as a nickname in copy if at all.

### 3.1 Base URLs and auth
- Chat Completions: **Zen** `POST https://opencode.ai/inference/openai/v1/chat/completions`; **Go** `POST https://opencode.ai/inference/go/openai/v1/chat/completions`. Auth `Authorization: Bearer oc_sk_…` (a personal or service-account key created in the Console, one per workspace; shown once). A key works in one workspace; Go models appear only if that workspace has a Go subscription (and Go keys use the same keys).
- Bad key (live): 401 `{"error":{"type":"authentication_error","message":"Invalid credential"}}`; no key: 401 `{"type":"error","error":{"type":"AuthError","message":"Missing API key."}}`. Go without a session header: 400 `MissingSessionID` (also tells you to send `x-opencode-session`).
- Go: send `x-opencode-session: <stable id>` and a Trailmap `User-Agent`. A Go key without an active subscription: 403 `{"type":"error","error":{"type":"EntitlementError","message":"OpenCode Go subscription required."}}`. Go limits are rolling 5-hour (20% of monthly), weekly (50%, Monday 00:00 UTC) and monthly; `GET /inference/go/v1/usage` reports them.
- Free-tier chat models: 403 for any client but OpenCode, even with a key (§0 row 7).

### 3.2 Structured output
Each catalog entry has `capabilities.structured_output` (boolean; **absent on some models** rather than false). On Zen, of 23 Chat Completions chat models, 13 list `structured_output: true`; the rest omit the field (e.g. `minimax-m2.5`, `minimax-m3`, `qwen3.8-max`). The docs do not publish a `response_format` page or which JSON Schema keywords are rejected; the upstream is whichever open-model host serves the model, so keyword support **varies by model and is unconfirmed**. Treat models without `structured_output: true` as "JSON mode / plain instructions only": offer them but mark them, and go straight to the plain-instruction mode. Rejection body for `response_format`: **unconfirmed**. `json_object` support: **unconfirmed**.

### 3.3 Catalog
- `GET /inference/v1/models` (Zen) and `/inference/go/v1/models` (Go) are **public** (key optional; with a key, the list is the models that workspace can use). OpenAI list shape plus extras: `{ object:"list", data:[ { id, object:"model", owned_by:"opencode", name, canonical_id, type: "chat"|"embedding"|"image"|"video"|"transcription"|"speech"|"decision"|"realtime", description, family, open_weights, modalities:{input[],output[]}, capabilities:{ tools, reasoning:{supported,effort?}, structured_output?, temperature, … }, limit:{context,input?,output}, cost:{ text:{ input:{price,cache}, output:{price} }, multipliers? }, api:{ "chat-completions"?:{ base_url, … }, "responses"?, "messages"?, … }, recommended_api } ] }`. Prices are USD per 1M tokens. Go entries add a `go` object.
- Filter: `type === "chat"` **and** `api["chat-completions"]` exists **and** `modalities.output` includes `text` **and** `cost.text.input.price > 0` (drops free models). Today that leaves 15 of 23 on Zen and 16 of 18 on Go. Entries have `cost.multipliers` (time-of-day price factors, e.g. 2× on weekday UTC windows); not needed for the picker.
- Use each model's `api["chat-completions"].base_url` as the source of truth for Zen vs Go (the two catalogs differ in that field).
- Models in the catalog churn quickly (release dates in the last days of the check); do not hard-code ids.

### 3.4 Errors (inference API)
Documented for the audio endpoints, stated as the general convention: 400 invalid option, 401 missing or expired key, **402 insufficient balance**, **403 model access or content policy**, 404 unknown provider resource, 410 deprecated model, 413, **429 rate limit (passes the provider's `Retry-After`)**, 502/503/504 provider failure, outage or timeout. Chat Completions error envelope is OpenAI-shaped from some upstreams and OpenCode-shaped (`{"type":"error","error":{"type","message"}}`) from the gateway; accept both. No documented code for "unknown model" on chat; 404 and 410 are the likely ones (**unconfirmed**; map both to `model_not_found`).

| Status | Map to |
|---|---|
| 401 | `invalid_api_key` |
| 402 | `provider_quota_exceeded` ("Check billing", Zen balance) |
| 403 | `provider_rejected` with a hint (Go: `EntitlementError` → `provider_quota_exceeded`-style "Go subscription required"; free model → "choose a paid model"), **not** `invalid_api_key` unless the type says so |
| 404, 410 | `model_not_found` |
| 429 | `provider_rate_limited` (+ `Retry-After`) |
| 5xx | `usage_unavailable` |

### 3.5 `finish_reason`
Not documented for OpenCode Chat Completions. Models with `compatibility.reasoning_field: "reasoning_content"` return thinking in `message.reasoning_content` (ignore it; only read `content`). Use "anything but `stop`" as invalid.

## 4. What the implementer of #158 needs (derived)

### 4.1 Profile fields that earn their keep
- `baseUrl` + env override (`TRAILMAP_OPENROUTER_BASE_URL`, `TRAILMAP_GEMINI_BASE_URL`, `TRAILMAP_OPENCODE_BASE_URL`). OpenCode needs **two** bases (Zen, Go). Either two profiles/provider ids, or one profile whose base is chosen from the catalog entry (but Settings then needs to know which subscription the user has). Simplest: one `opencode` provider that **tries Zen**, with Go as a follow-up. Needs a decision before #160.
- Extra request fields: OpenRouter `provider: {data_collection:"deny", require_parameters:true}`; OpenCode Go headers `x-opencode-session`, `User-Agent`.
- Error-mapping overrides: OpenRouter (404/503 routing before generic 404; 402 `limit_source`/`Retry-After`; 403 with `limit_source`; **errors inside a 200 body**), Gemini (400 "valid API key"; `[{error}]` array body; 400 `failed_precondition`), OpenCode (403 meanings, `{type:"error"}` envelope).
- Catalog mapper: OpenRouter (`supported_parameters ⊇ structured_outputs`; output modalities include text; `GET /models/user` when keyed), Gemini (id filter), OpenCode (`api["chat-completions"]`, paid, text output; mark `structured_output` presence).
- `retryAfterMs`: parse `Retry-After` as seconds (or HTTP-date); cap to something sane. Fall back to the next UTC midnight only for OpenRouter's free daily cap and only if the 429 message says daily (unconfirmed wording).
- `complete` must treat `finish_reason !== "stop"` as invalid output; and also content that is empty (reasoning models, §1.1).

### 4.2 Message shape
`messages: [{role:"system", content: instructions}, {role:"user", content: input}]` is accepted by all three. Do not send `temperature`, `top_p`, `max_tokens` unless a provider requires one (OpenCode's Chat Completions has none documented; OpenRouter reasoning models need generous or unset `max_tokens`).

### 4.3 Test seams
Mock servers must reproduce: OpenRouter 200-with-error body, 404 "No allowed providers…", 402 with and without `Retry-After`/`limit_source`, 403 with `limit_source`; Gemini 400 "Please pass a valid API key" in `[{…}]` form; OpenCode 403 for a free model and 403 `EntitlementError`, `{type:"error"}` bodies. The spec's single "HTTP error table" test will not catch any of these.

## 5. Vendor terms on subscription sign-ins (why Settings never offers "Sign in with Google/Claude")
- **Anthropic** (code.claude.com/docs/en/legal-and-compliance, "Authentication and credential use"): OAuth is "intended exclusively for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise" for Claude Code and native Anthropic apps. "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users"; developers "may not collect, store, or intermediate Claude.ai credentials or session tokens". Developers should use API keys via Claude Console. The same page says a customer may configure their own API key; the page reserves the right to enforce without notice.
- **Google** (Gemini CLI terms, github.com/google-gemini/gemini-cli `docs/resources/tos-privacy.md`): "Directly accessing the services powering Gemini CLI … using third-party software, tools, or services (for example, using OpenClaw with Gemini CLI OAuth) is a violation of applicable terms and policies. Such actions may be grounds for suspension or termination of your account." The Gemini API key (AI Studio) is the supported route for third-party apps (ai.google.dev/gemini-api/terms).
- OpenCode's own sign-in is intended for OpenCode; the inference docs say free models only work from within OpenCode and Go is for coding agents (§3.1).

## 6. Privacy and data-use terms (what Settings may say)

### 6.1 OpenRouter
- `provider.data_collection: "deny"`: "use only providers which do not collect user data"; default `allow` "allow providers which store user data non-transiently and may train on it". OpenRouter itself notes the **Data Policy tag on model pages is "not a definitive source of third party data policies, but represents our best knowledge"**: Settings copy should say "asks OpenRouter to route only to upstreams it lists as not storing or training on prompts", not "guarantees".
- `zdr: true` is a separate, stricter flag (ZDR endpoints; "Safety Retention" endpoints that may retain only to prevent abuse are also eligible unless the account is set to ZDR-only). The spec does not use it; mention in the privacy policy that `deny` is not `zdr`.
- OpenRouter's own account-wide privacy settings and guardrails also filter models and can change what a key may use.
- Likely effect (inference, not documented): `:free` models mostly fail `data_collection: deny`, so they would hit the 404 "No allowed providers" in §0. Not verified without a key.

### 6.2 Gemini API
- Terms (ai.google.dev/gemini-api/terms, "Unpaid Services"): for unpaid quota, Google "uses the content you submit … and any generated responses to provide, improve, and develop Google products and services and machine learning technologies", and "human reviewers may read, annotate, and process your API input and output" (disconnected from the Google Account, key and project). "Do not submit sensitive, confidential, or personal information to the Unpaid Services." The pricing page lists "Used to improve our products": free tier yes, paid tier **no**.
- A key is "paid" when its project has billing set up; Google's billing page describes a Free Tier and Prepay-based paid tiers. The "Google AI Pro $10 monthly credit" is unconfirmed (§0 row 10). Trailmap cannot tell tiers apart (spec out of scope), so copy must tell the user to check the key's project.

### 6.3 OpenCode
From the Zen privacy table (opencode.ai/docs/console/models): "Our providers follow a zero-retention policy and do not use your data for model training, with the following exceptions", then per-model exceptions: free models (Big Pickle, Muse Ember, Tidepool Alpha, Iceman, Flint, SubQ Savant, Nemotron free endpoints) and by provider family: OpenAI 30 days, Anthropic 30 days, Mistral per its policy, **Google up to 55 days**, xAI 30 days. Models hosted in the US and EU. Go: "By default, paid endpoints that train on request data are blocked" and allowed regions default to EU and US; some models require the workspace owner to allow `Global` (China) or "paid endpoints that train on request data". Per-model "trains on your data" tables are on the Go and Models pages. Since Trailmap can only call Chat Completions open models, the relevant exceptions are the **non-free open-model entries** with a non-zero retention or the "Beam Contributor" model on Go (which trains and needs the opt-in).

## 7. Sources and dates checked (all 2026-12-19)
- OpenRouter: openrouter.ai/docs/api-reference/{errors, limits, list-available-models, overview}, /features/{structured-outputs, provider-routing, zdr via /guides/features/zdr}, router-metadata (search result), and live `GET /api/v1/models` (475 models), `/models/{id}/endpoints`, `/endpoints/zdr`, one bad-credential POST.
- Gemini: ai.google.dev/gemini-api/docs/{openai, structured-output, models, latest-model, api-errors, billing, pricing, rate-limits, troubleshooting}, ai.google.dev/gemini-api/terms, one bad-credential `GET /models` and `POST /chat/completions`.
- OpenCode: opencode.ai/docs/console/{models, api, api/inference, api/models, go} and `llms.txt`; live `GET /inference/v1/models` (133 entries) and `/inference/go/v1/models` (38 entries); bad-credential and no-credential POSTs to Zen and Go.
- Terms: code.claude.com/docs/en/legal-and-compliance; raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/resources/tos-privacy.md.

## 8. Not confirmed (needs a key or a vendor reply)
1. OpenRouter: the exact status/body when `response_format` is unsupported, for an unknown model id, and for a **free-model daily cap** 429 (does it carry `Retry-After`?). Whether `:free` models survive `data_collection: deny`. The full `finish_reason` list.
2. Gemini: OpenAI-compat `/models` response shape and id prefix; `json_object` support; `finish_reason` strings; a 429 `Retry-After`; the Google AI Pro $10 credit.
3. OpenCode: structured-output request/rejection format and keyword limits per model; `json_object` support; the 404/410 body for an unknown model; whether Go tolerates a non-coding-agent workload; the `x-opencode-session` header's precise requirements for Zen (not needed in the one Zen probe: auth failed first, so not tested).
4. Whether Zen requires a `User-Agent` or session header like Go (the Zen docs do not say so).

Items 1–3 should be answered in #158/#159's first mock-vs-real smoke (opt-in, like `TRAILMAP_REAL_MINILM`), never in the default test suite.
