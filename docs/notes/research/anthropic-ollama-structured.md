# Anthropic Messages structured output + Ollama `/api/chat` structured output

Applies to: Claude API docs and `claude-api` skill as of **2026-11-25** (API version header `2026-10-21`; models `claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5`); Ollama docs (docs.ollama.com, OpenAPI v0.1.0) same date; Bun 1.4.2.
Verification level: request/response shapes come from the official docs/skill; the two fetch clients below passed a `bun test` against **local mock servers only**. No live Anthropic call was made (no key, no spend) and **Ollama is not installed** here, so real model behaviour is unverified.

## 1. Anthropic: request shape (raw `fetch` from the companion)
```ts
const res = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal,
  headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2026-10-21" },
  body: JSON.stringify({
    model: "claude-haiku-5-5", max_tokens: 4096, system, messages: [{ role: "user", content: userText }],
    output_config: { effort: "low", format: { type: "json_schema", schema } },   // schema = plain JSON Schema object (no name/strict wrapper)
  }) });
const msg = await res.json();
if (msg.stop_reason === "refusal" || msg.stop_reason === "max_tokens") /* schema NOT guaranteed */ ;
const json = JSON.parse(msg.content.find((b) => b.type === "text").text);   // skip leading `thinking` blocks
```
- Param is **`output_config.format`** (`{type:"json_schema", schema}`); the old top-level `output_format` is deprecated. `effort` lives in the same `output_config` (`low|medium|high|xhigh|max`). PLAN §7 wording matches.
- **Do not send `temperature`/`top_p`/`top_k`**: on `anthropic-version: 2026-10-21` they 400 on every model (also inside batch `params`). Older version `2023-06-01` still accepts them on older models; Haiku 5.5 / Opus 5.5 / Sonnet 5.5 reject non-default values anyway.
- Model rules relevant to extraction: **Opus 5.5** thinking is always on (`thinking:{type:"disabled"}` and `budget_tokens` → 400); omit `thinking`, lower `effort` (its default is **`medium`**, so set `low` explicitly for extraction). **Sonnet 5.5**: `disabled` → 400; use `{type:"between_tools"}` (only at effort ≤ high) or leave thinking on at low effort. **Haiku 5.5**: default effort `medium`, `budget_tokens` 400, `disabled` only at effort ≤ high. Forced `tool_choice` any/tool 400s on Opus 5.5/Sonnet 5.5 (irrelevant when using `output_config.format`). No assistant prefill on any of them (incompatible with JSON outputs anyway).
- Haiku 5.5 price is for prompts ≤100K tokens ($0.50/$2.50 above), no server-side `fallbacks` (400). PLAN §7 prices match the skill's table ($0.10/$0.50, $2/$10, $4/$20).
- Non-browser caller: the companion (Bun) sends no `Origin`; the API returns 401 "CORS requests are not allowed for this Organization" only when an `Origin` header is present for orgs with restricted browser access. Another reason calls belong in the companion, not the extension.
- Use non-streaming for ≤~16K `max_tokens` outputs (SDK guidance: stream or batch for long outputs; networks drop idle connections). Field notes (2K tokens) are fine non-streaming; if `max_tokens` grows, switch to SSE.
- Constrained decoding applies only to the final text, not to thinking, so thinking + schema coexist.

### Schema limits (stricter than a normal Zod export; same pipeline as `strict: true` tools)
Supported: object/array/string/integer/number/boolean/null, `enum`/`const`, `anyOf`, `allOf` (simple), `$ref/$defs`, `default`, string formats (`date-time,time,date,duration,email,hostname,uri,ipv4,ipv6,uuid`), `minItems` 0 or 1 only, simple `pattern`. **`additionalProperties: false` required on every object.** Not supported (400): recursive schemas, `oneOf`, `not`, `minimum/maximum/multipleOf`, `minLength/maxLength`, `maxItems`/`minItems`>1, external `$ref`, `anyOf` next to `type`/`properties` in the same node, lookaheads/`\b` in patterns. Limits per request: **24 optional properties total, 16 union-typed properties (`anyOf` or `["string","null"]`) total**, ≤20 strict tools, plus an internal grammar-size cap. First use of a schema pays a compile cost (cached 24 h).
=> Shared-schema recipe for PLAN §4.4 across Anthropic/OpenAI/Ollama: every property in `required`, `additionalProperties:false`, enums for kinds, **no numeric/length constraints** (validate those with Zod after), avoid nullable unions. Convert Zod → JSON Schema, then post-validate with the same Zod.
Pitfalls: (a) enum/const **capitalisation is not guaranteed** (e.g. `"Conversation Topic 3"` may come back with a capital) → compare case-insensitively/normalise `page_kind`, `role`, relation `type`. (b) A schema property asking for step-by-step reasoning can trigger a `reasoning_extraction` refusal; ask for a short explanation. (c) Records/maps become `{}`; use `[{key,value}]` arrays. (d) Incompatible with citations (400) and prefill. (e) Org with customer-managed keys: no structured outputs on Fable/Mythos models. (f) ZDR-eligible; only the schema is cached 24 h, so don't put page text in schemas.

## 2. Anthropic error handling
Body: `{"type":"error","error":{"type":"…","message":"…","details?":{"error_code":"…"}},"request_id":"req_…"}`; log `request_id`.
| HTTP | `error.type` | retry? |
|---|---|---|
| 400 | `invalid_request_error` (also schema/model-rule violations, ZDR-org on Fable/Mythos, and org/workspace **spend limit**) | no |
| 401 | `authentication_error` | no (bad/revoked key) |
| 402 | `billing_error` | no |
| 403 | `permission_error` | no |
| 404 | `not_found_error` (unknown model **or model not available to org**) | no |
| 413 | `request_too_large` (128 MB Messages, 256 MB batch) | no |
| 429 | `rate_limit_error` (honour `retry-after`); `details.error_code == "enforced_spend_limit_reached"` = monthly cap | yes, **except spend cap** |
| 500 | `api_error` | yes |
| 503/529 | `overloaded_error` | yes, backoff |
Over-long input is 400 `prompt is too long` (not 413). Errors mid-stream arrive as an SSE `event: error` after a 200. HTTP 200 can also carry `stop_reason: "refusal"` (`stop_details.category` open set, e.g. `cyber`, `bio`, `reasoning_extraction`) → typed `refusal` error in the shared validator, no retry on same input. `max_tokens` stop → output incomplete, JSON invalid. Map to PLAN's typed errors: 401/403/402 → `auth`, 429(cap)/400-spend → `quota`, 429/5xx/529 → `retryable`, refusal/max_tokens → `model_output`.

## 3. Message Batches with structured output (PLAN §7 "50% off")
`POST /v1/messages/batches` with `{ requests: [{ custom_id, params: <same body as /v1/messages incl. output_config> }] }`; same headers. Poll `GET /v1/messages/batches/{id}` until `processing_status == "ended"` (`request_counts.{processing,succeeded,errored,canceled,expired}`); then `GET /v1/messages/batches/{id}/results` streams **JSONL**, one `{custom_id, result:{type: succeeded|errored|canceled|expired, message|error}}` per line, **in any order → key by `custom_id`**. Limits: 100,000 requests or 256 MB, most done <1 h, expire after 24 h, results kept 29 days, `max_tokens ≥ 1`; a batch request cannot set `stream`, `speed`, `fallbacks`, `max_tokens: 0`; `output_config.format` works inside batches. Errored requests are not billed; `expired` → resubmit. Persist `batch id` + `custom_id → job id` in the job queue (SW/companion may restart). Priority/cap: batches can slightly exceed workspace spend limits.

## 4. Ollama `/api/chat` with a JSON schema
```ts
const res = await fetch("http://127.0.0.1:11434/api/chat", { method: "POST", signal, headers: { "content-type": "application/json" },
  body: JSON.stringify({ model, stream: false, think: false, keep_alive: "10m",
    format: schema,                                  // JSON Schema object (or the string "json")
    options: { temperature: 0, num_ctx: 8192 },
    messages: [{ role: "system", content: sys }, { role: "user", content: user }] }) });
const body = await res.json();                       // { message:{role,content,thinking?}, done, done_reason, prompt_eval_count, eval_count, … }
const json = JSON.parse(body.message.content);
```
- `format` = `"json"` or a JSON Schema object; docs recommend **also putting the schema text in the prompt** to ground the model; Ollama schemas don't require `additionalProperties:false`, but keep the shared strict schema anyway. Validate with Zod and retry once (PLAN: small models follow schemas less reliably).
- `stream: false` is advised for structured output (default is NDJSON streaming). Streaming errors arrive as a final `{"error":"…"}` line with status 200; non-stream errors are `{"error":"…"}` with 400 (bad JSON/params), **404 (model not pulled)**, 429, 500, 502 (cloud model unreachable).
- **Context pitfall**: default `num_ctx` depends on VRAM (**<24 GiB → 4k**, 24–48 → 32k, ≥48 → 256k). A 3k-token page + prompt + schema can be silently truncated at 4k. Set `options.num_ctx` per request (≥8192 for §4.4) and compare `prompt_eval_count` with your estimate; larger ctx needs more memory and a reload (keep it constant to avoid model reloads). Docs suggest ≥64k for agents/web tools.
- `think`: `false` to suppress thinking on thinking-capable models (some models use string levels; check `/api/show`); with structured output a thinking trace appears in `message.thinking`, not `content`. `done_reason: "length"` → truncated JSON (`num_predict` or ctx hit).
- **Ollama cloud models don't support structured outputs** (docs note); the PLAN's Ollama provider is local-only, so reject `*-cloud` models for structured calls.
- `keep_alive`: string (`"10m"`) or seconds; `-1` = keep loaded, `0` = unload after the call.
- Binds `127.0.0.1:11434` by default (`OLLAMA_HOST` changes it); the companion talks to it directly, the extension never does. No auth.

### `GET /api/tags` (model picker)
```ts
const { models } = await (await fetch("http://127.0.0.1:11434/api/tags")).json();
// models[]: { name:"gemma4:latest", model, modified_at, size, digest, details:{format,family,families,parameter_size:"8.0B",quantization_level:"Q4_K_M"}, remote_model?, remote_host? }
```
Use `name` as the `model` value. `remote_model`/`remote_host` set ⇒ cloud/remote entry → hide for structured work. A connection refusal (`ECONNREFUSED`) means Ollama isn't running: surface "Ollama not reachable" rather than a model error. `/api/show` gives capabilities (e.g., thinking levels) per model.

## 5. Test notes
Bun mock-server tests (`bun test`, 3 pass) assert: Anthropic headers (`x-api-key`, `anthropic-version: 2026-10-21`), body (`output_config:{effort,format:{type,schema}}`, no `temperature`), thinking-block-before-text parsing, spend-cap 429 non-retryable vs 529 retryable, refusal mapping; Ollama request body (`format` = schema, `stream:false`) and 404 `model_not_found`. Integration tests against real services should be opt-in (`ANTHROPIC_API_KEY`, running Ollama) and never part of default `bun test`.

## Sources
- Structured outputs: https://platform.claude.com/docs/en/build-with-claude/structured-outputs (+ `.md`) ; errors: https://platform.claude.com/docs/en/api/errors ; batches: https://platform.claude.com/docs/en/build-with-claude/batch-processing
- `claude-api` skill reference files (`curl/examples.md`, `shared/tool-use-concepts.md`, `shared/error-codes.md`, `shared/api-version-migration.md`, model table cached 2026-11-03)
- Ollama: https://docs.ollama.com/api/chat , https://docs.ollama.com/capabilities/structured-outputs , https://docs.ollama.com/api/tags , https://docs.ollama.com/api/errors , https://docs.ollama.com/api/streaming , https://docs.ollama.com/context-length , https://docs.ollama.com/faq
