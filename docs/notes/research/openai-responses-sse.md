# OpenAI Responses streaming + "Sign in with ChatGPT" plan usage (checked against PLAN §7.1)

Applies to: OpenAI docs as served on **2026-11-25** (developers.openai.com `/api/…` and `/siwc/…`), Bun 1.4.2. SIWC = Sign in with ChatGPT, "preview" per OpenAI's own page. Nothing here was run against the live OpenAI API (no account); the SSE parser was tested against a local mock server.
Primary SIWC pages (append `.md` for raw markdown): `/siwc/token-sharing-open-source` → `/sign-in`, `/profiles-and-sessions`, `/models-and-inference`, `/token-reference`, `/errors-and-recovery`, `/preview-limitations`.

## 1. Stream events you need (`POST /v1/responses`, `stream:true`)
SSE frames are `event: <type>\ndata: <json>\n\n`; the JSON also carries `type` and `sequence_number`.
| type | payload (relevant) |
|---|---|
| `response.created` | `{response:{id, status, …}}` |
| `response.output_text.delta` | `{item_id, output_index, content_index, delta:string}` |
| `response.output_text.done` | `{…, text}` full text of that content part |
| `response.completed` | `{response:{id, usage:{input_tokens, output_tokens,…}, output:[…]}}` — **the only success signal** |
| `response.failed` | `{response:{error:{code,message}}}` (can arrive mid-stream; SIWC usage-limit errors do) |
| `response.incomplete` | `{response:{incomplete_details:{reason}}}` (e.g. max tokens/content filter) |
| `response.refusal.delta/.done` | refusal text instead of JSON for structured output |
| `error` | `{code:string\|null, message, param:string\|null, sequence_number}` |
Others exist (`response.in_progress`, `output_item.added/done`, `content_part.*`, reasoning summary events…): ignore unknown types, never throw on them. The guide lists the "common" four: created, output_text.delta, completed, error.

## 2. Structured output request shape (Responses API, not Chat Completions' `response_format`)
```json
{ "model": "<slug>", "instructions": "…", "input": [{"role":"user","content":"…"}], "store": false, "stream": true,
  "text": { "format": { "type": "json_schema", "name": "page_enrichment", "strict": true, "schema": { "type":"object",
     "properties": { "summary": {"type":"string"}, "page_kind": {"type":"string","enum":["article","docs","paper","video","forum","reference","tool","other"]} },
     "required": ["summary","page_kind"], "additionalProperties": false } } } }
```
Strict-mode rules: every property in `required` (model optionals as `type:["string","null"]`), `additionalProperties:false` on every object, root must be an object (not `anyOf`), ≤5000 properties, ≤10 nesting levels, ≤1000 enum values. Supported keywords: `pattern`, string `format` (date-time, date, time, duration, email, hostname, ipv4, ipv6, uuid), number `minimum/maximum/exclusiveMin/Max/multipleOf`, array `minItems/maxItems`, `anyOf`, enums. Documented as unsupported: `allOf`, `not`, `dependentRequired`, `dependentSchemas`, `if/then/else` (an unsupported schema with `strict:true` returns an error); `minLength/maxLength` are not in the supported list (don't rely on them). Output keys follow the schema's key order. → generate the JSON Schema from Zod and post-validate with the same Zod. Output text arrives as JSON string in `output_text` deltas; accumulate, `JSON.parse` at `response.completed`; handle refusal and `incomplete` before parsing.

## 3. Robust SSE parsing in Bun (tested: 6 `bun test` cases pass)
Bun has no `EventSource` for POST; use `fetch` + a spec-compliant parser: UTF-8 `TextDecoder({stream:true})`, split on `\r\n|\n|\r` (a trailing `\r` may be half of `\r\n` → wait), `data:` lines joined with `\n`, ignore `:` comments, strip one leading space, strip BOM, **discard an unterminated final event** (spec), reset `event`/`data` per event, keep `id`. Full code (`sse.ts` 40 lines, `responses.ts`) lives in the scratch folder; core of the consumer:
```ts
for await (const m of parseSse(res.body, signal)) {
  let ev; try { ev = JSON.parse(m.data) } catch { continue }          // keep-alive / garbage frames
  switch (ev.type ?? m.event) {
    case "response.output_text.delta": text += ev.delta; break;
    case "response.completed": completed = true; usage = ev.response.usage; break;
    case "response.failed":  throw new ApiError(ev.response?.error?.code ?? "unknown_error", ev.response?.error?.message);
    case "response.incomplete": throw new ApiError("incomplete:" + ev.response?.incomplete_details?.reason);
    case "error": throw new ApiError(ev.code ?? "error", ev.message, ev.param);
  }
}
if (!completed) throw new ApiError("stream_ended_without_completed");  // required by SIWC docs
```
Tested edge cases: 1-byte chunks (LF and CRLF, multibyte `é ✓` split mid-char), comment frames, failure after `created`, truncated stream, last event missing its blank line, abort mid-stream, non-SSE failure bodies. Pitfalls:
- Pre-stream failures are plain JSON with HTTP status, shaped either `{error:{code,message,param}}` **or `{detail:"…"}`** (SIWC direct admission 401/403/503: message is diagnostic only). Check `res.ok` before parsing SSE.
- `response.failed` HTTP status is still 200; the error is in the event. Map `error.code`, not HTTP status.
- Add an idle watchdog (abort if no bytes for e.g. 60 s) plus the caller's `AbortSignal`; don't assume Bun's fetch times out for you. Set `maxRetries: 0` equivalent and do your own backoff (SIWC docs' SDK example uses `maxRetries: 0`).
- Using the official `openai` SDK works too (`apiKey: accessToken`, `baseURL: "https://api.openai.com/v1"`, `maxRetries: 0`) but hides `{detail}` bodies; raw fetch is fine and dependency-free.

## 4. SIWC plan usage: what the docs say (flow, endpoints, scopes)
- Authorize: `GET https://auth.openai.com/api/accounts/authorize`; token + refresh: `POST https://auth.openai.com/api/accounts/oauth/token` (**form-encoded**); revoke: `revocation_endpoint` from `https://auth.openai.com/.well-known/openid-configuration`.
- Authorize params: `client_id`, `response_type=code`, `redirect_uri=http://127.0.0.1:<port>/auth/callback` (never `localhost`; only the port may vary; same URI in exchange), `scope=openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`, `resource=https://api.openai.com/v1`, `state`, `nonce`, `code_challenge`+`S256`, `ext_agent_host_id` (always), `agent_name_hint` (**first registration only**), `id_token_hint`/`login_hint` (reauth).
- First registration `client_id=dynamic_agent_client`; callback returns `code, state, scope, client_id=oaiapp_…` → save the issued id (never save `dynamic_agent_client`).
- Exchange: `grant_type=authorization_code`, issued `client_id`, `code`, `code_verifier`, same `redirect_uri`, same `resource`; no secret. Response: `access_token, refresh_token, id_token, token_type, expires_in (3600), scope, earliest_refresh_at`.
- Refresh: `grant_type=refresh_token`, issued `client_id`, `refresh_token`, `resource`; omit `scope`. Refresh token 30 days, rotated each refresh; store all replaced tokens together; serialise refreshes.
- Inference: `POST https://api.openai.com/v1/responses`, `Authorization: Bearer <access_token>` (not ChatGPT `backend-api`); models from `GET /v1/models` → `{models:[{slug, display_name, visibility}]}`, keep `visibility=="list"`.
- Request constraints: `store:false`, `stream:true`, `input` an **array**, use `instructions`/developer messages (**`role:"system"` items are rejected**). **Unsupported fields (omit): `background, conversation, max_output_tokens, max_tool_calls, metadata, moderation, multi_agent, prompt, prompt_cache_retention, safety_identifier, temperature, top_logprobs, top_p, truncation, user, previous_response_id`**. Unsupported tools: image gen, file search, code interpreter, computer use, hosted MCP, `tool_search`. `text.format` is **not** on the unsupported list and not explicitly documented as supported either.
- Usage: Plus has a **five-hour limit shared across all apps** (Pro: none) plus the per-app weekly cap (users set 10–100 % in ChatGPT Settings → Usage; they can also let the app spend credits after the plan limit). No usage-reporting API is documented; link to `https://chatgpt.com/settings/usage`.
- Open-source/local apps: no approval, no secret (dynamic registration). Paid/hosted apps: interest form. `/siwc/request-client-id` (waitlist for "select commercial partners") concerns pre-issued client IDs, not the OSS flow.

## 5. Error codes (from `/errors-and-recovery`)
| code | HTTP | action |
|---|---|---|
| `subscription_sharing_user_not_eligible` | 403 | explain; don't retry; don't loop OAuth |
| `subscription_sharing_usage_limit_exceeded` | 429 | pause plan requests, link to Usage; **don't assume plan is empty or infer a reset time**; may be app-specific limit (can also arrive as `response.failed` mid-stream) |
| `subscription_sharing_usage_unavailable` | 503 | bounded backoff (also mid-stream) |
| `subscription_sharing_unsupported_capability` | 400 | read `error.param`, remove that input/tool/field; don't retry same body |
| `subscription_sharing_route_not_supported` | 403 | wrong method/endpoint |
| `subscription_sharing_invalid_user` | 401 | diagnose; re-sign-in only after confirmed revocation / terminal refresh error |
| `chatpass_v2_scope_not_authorized`, `chatpass_v2_invalid_authorization_context` | 403 | client/grant config problem; don't retry |
| `subscription_sharing_user_unavailable` | 503 | backoff |
| pre-stream `{detail}` 401 / 403 / 503 | | 401 check account+scopes; 403 policy/region; 503 backoff |
Refresh errors: unusable token = `invalid_grant`, `invalid_refresh_token`, `token_expired`, `refresh_token_expired`, `refresh_token_invalidated`, `refresh_token_reused` → clear tokens, redo OAuth with saved client id; `invalid_client` → fix config. Don't erase credentials on network errors. OpenAI does not notify on user-side disconnect: detect on failure.

## 6. Differences / gaps in PLAN §7.1 (flagged)
1. **`ext_agent_host_id` format**: PLAN says "random UUID"; docs require `urn:uuid:<uuidv4>` (or RFC 9278 `urn:ietf:params:oauth:jwk-thumbprint:…`, recommended; or `did:key`). Send it on **every** authorize request, not only first sign-in.
2. **Reauth** should send `id_token_hint` (retain the ID token) + `login_hint` and omit `agent_name_hint`; PLAN doesn't retain the ID token.
3. **Token exchange** must include `resource` and the identical `redirect_uri`, form-encoded; refresh includes `resource`, omits `scope`.
4. **ID-token validation**: also verify the signature against OpenAI's JWKS; `aud` = issued client_id. PLAN lists iss/aud/exp/nonce only.
5. **Redirect port**: docs say "from initial registration onward" use `127.0.0.1:1455/auth/callback` and that *later* sign-ins may use another port; behaviour when 1455 is busy at **first** registration is unspecified (Codex CLI uses 1455) → test; fail with a clear message rather than silently picking a port for registration.
6. **Request body**: PLAN §7 plans `max_output_tokens`-style budgeting and "low effort"; `max_output_tokens`/`temperature`/etc. are rejected on this route (`unsupported_capability`); cap input size instead. `system` role items are rejected.
7. **Errors table incomplete**: add `unsupported_capability` (use `error.param`), `route_not_supported`, `invalid_user`, `chatpass_v2_*`, `user_unavailable`, pre-stream `{detail}`; usage errors can come mid-stream via `response.failed`; handle `response.incomplete`.
8. **Plus five-hour shared limit**: 429s can occur although the weekly cap has room; PLAN's "weekly cap" budgeting alone is not enough → also exponential backoff on 429 and don't claim "weekly cap used up" in UI copy.
9. **Sign-out** should revoke the refresh token at `revocation_endpoint` (PLAN's `auth.signOut` doesn't say so); keep client-id/host-id mapping after sign-out.
10. Structured output: PLAN's "not documented, try then fall back" is accurate; docs list no `text` restriction. Fallback trigger = `subscription_sharing_unsupported_capability` with `error.param` starting `text`.
11. Consistent with PLAN: scopes, `resource`, endpoints, 1 h / 30 d lifetimes with rotation + serialised refresh, `store:false`+`stream:true`, success only on `response.completed`, `visibility=="list"`, DevDay date 2026-09-29 (third-party coverage; docs undated), 403 not-eligible handling, no usage API.
12. Unconfirmed community reports (GitHub): 429 `usage_limit_exceeded` despite allowance, fixed by re-saving app limits in ChatGPT settings — openai/codex#59915, #61984.

## Sources
- https://developers.openai.com/siwc/token-sharing-open-source (+ `/sign-in`, `/profiles-and-sessions`, `/models-and-inference`, `/token-reference`, `/errors-and-recovery`, `/preview-limitations`)
- https://developers.openai.com/api/docs/guides/streaming-responses ; events reference https://developers.openai.com/api/reference/resources/responses/streaming-events ; https://developers.openai.com/api/docs/guides/structured-outputs
- SSE spec: https://html.spec.whatwg.org/multipage/server-sent-events.html#parsing-an-event-stream
- Secondary (DevDay date/limits): https://dev.to/hassann/sign-in-with-chatgpt-for-developers-the-oauth-flow-plan-usage-and-what-it-means-for-your-api-bill-48f7 ; https://github.com/openai/codex/issues/59915
