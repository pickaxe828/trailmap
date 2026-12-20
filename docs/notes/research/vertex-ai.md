# Gemini platform (Vertex AI) and Sign in with Google Cloud: OAuth, endpoints, structured output, catalog, errors, credits, data terms

Checked **2026-12-21** against vendor docs, Google's live REST discovery documents (`aiplatform` v1/v1beta1, `cloudresourcemanager` v3, `accounts.google.com/.well-known/openid-configuration`), and unauthenticated live probes. Research for spec #164 (epic #155).

Verification level: endpoint paths, OAuth scopes, `GenerationConfig` / `Candidate` schemas and `openid-configuration` URLs come directly from Google's live discovery documents; error envelopes and API-key acceptance were checked with unauthenticated/bad-credential probes against `aiplatform.googleapis.com`, `cloudresourcemanager.googleapis.com` and `oauth2.googleapis.com`. **No real Google Cloud credentials or paid project were used**, so live successful completions, live `SERVICE_DISABLED` / `BILLING_DISABLED` payloads and live `ListPublisherModels` pages remain unverified against production (listed in §9).

## 0. Key findings that shape the implementation

1. **Native `:generateContent` handles both credentials; OpenAI-compat does not.**
   - Vertex AI's OpenAI-compatible endpoint (`POST /v1/projects/{project}/locations/global/endpoints/openapi/chat/completions`) requires a project ID in the path, wraps errors in an array (`[{error}]`), and has **no `/models` endpoint** (live probe returned HTTP 404).
   - Native `generateContent` uses one wire format (`systemInstruction`, `contents`, `generationConfig`, `candidates`) for **both** credentials:
     - **OAuth (Sign in with Google Cloud):** `POST https://aiplatform.googleapis.com/v1/projects/{projectId}/locations/global/publishers/google/models/{model}:generateContent` with `Authorization: Bearer <access_token>`.
     - **API key (Vertex AI Express Mode / Vertex API key `AQ.…`):** `POST https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:generateContent` with `x-goog-api-key: <key>` (header preferred over `?key=` so the key never enters URLs).
   - **Decision:** Add a small native Vertex adapter (`packages/companion/src/llm/vertex.ts`) implementing `LlmProvider` and reusing `decoderSchema`, `outputValidator`, `runDispatch`, `requestJson`, `retryAfterMs`, `resolveGeminiDefault`, and `invalidOutput`.
2. **Model listing works with OAuth only; API keys need a built-in list + lightweight key probe.**
   - `GET https://aiplatform.googleapis.com/v1/publishers/google/models` returns **404** (live probe).
   - `GET https://aiplatform.googleapis.com/v1beta1/publishers/google/models` (`ModelGardenService.ListPublisherModels`) exists and accepts OAuth Bearer tokens (with `x-goog-user-project: <projectId>` so quota and API-enablement checks attribute to the user's project, not Trailmap's OAuth client project), but **rejects API keys** with 401 `API keys are not supported by this API` (live probe).
   - `POST https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:countTokens` accepts `x-goog-api-key` (live probe) at zero generation cost. In API-key mode, `models()` probes `:countTokens` to verify the key/billing/reachability and then returns a fixed built-in list of current stable Vertex Gemini text models.
3. **Least-privilege OAuth scopes from live discovery docs.**
   - `cloudresourcemanager` v3 `v3/projects:search` accepts only `cloud-platform.read-only` or `cloud-platform` (not `cloudplatformprojects.readonly`).
   - `aiplatform` v1 `:generateContent` and v1beta1 `ListPublisherModels` both accept `https://www.googleapis.com/auth/aiplatform` (plus `cloud-platform`).
   - **Decision:** Request `openid email https://www.googleapis.com/auth/cloud-platform.read-only https://www.googleapis.com/auth/aiplatform`. Trailmap can list projects and call Vertex AI, and cannot modify project settings, IAM, or billing.
4. **Gemini API region-refusal order of checks.**
   - The Gemini API returns HTTP 400 `FAILED_PRECONDITION` with `"User location is not supported for the API use."`.
   - The existing `gemini` profile maps `400 FAILED_PRECONDITION` to `provider_quota_exceeded`. Check for the region-refusal message **before** the generic `FAILED_PRECONDITION` billing rule and map it to `region_not_supported`.
5. **Google AI Pro / Ultra monthly Cloud credit.**
   - Confirmed via Google Developer Program / AI Studio docs: Google AI Pro and Ultra plans include monthly promotional Google Cloud credits that apply to **both** Vertex AI and the Gemini API. The tip names both and links to `https://developers.google.com/program` (accessible even where AI Studio is geo-restricted), with no dollar amount.

## 1. Google OAuth (Desktop app), scopes, review rules and Testing mode

Checked 2026-12-21 via `https://accounts.google.com/.well-known/openid-configuration` and Google Identity OAuth 2.0 for Mobile & Desktop Apps docs.

- **Client type:** Google Cloud Console OAuth 2.0 Client ID of type **Desktop app** (installed application). Uses loopback IP redirect `http://127.0.0.1:<ephemeral-port>/auth/callback` with PKCE (`code_challenge` + `code_challenge_method=S256`, `state`, `nonce`) plus `access_type=offline` and `prompt=consent` (or `select_account consent` on re-auth) so Google issues a `refresh_token`.
- **Client secret quirk:** Even with PKCE, Google's token endpoint requires `client_secret` for Desktop app clients (omitting it fails with `400 invalid_request`). As noted in #164, a desktop client's secret is not confidential once shipped; CI injects it only into release companion binaries (gated by a CI switch), and local/fork builds use `TRAILMAP_GOOGLE_OAUTH_CLIENT_ID` and `TRAILMAP_GOOGLE_OAUTH_CLIENT_SECRET`.
- **Endpoints** (from `accounts.google.com/.well-known/openid-configuration`, verified 2026-12-21):
  - Issuer: `https://accounts.google.com`
  - Authorization: `https://accounts.google.com/o/oauth2/v2/auth`
  - Token: `https://oauth2.googleapis.com/token`
  - Revocation: `https://oauth2.googleapis.com/revoke`
  - JWKS: `https://www.googleapis.com/oauth2/v3/certs`
  - Userinfo: `https://openidconnect.googleapis.com/v1/userinfo`
  - Note: unlike OpenAI's single-origin auth server, Google's endpoints span three origins. In tests, `TRAILMAP_GOOGLE_AUTH_BASE_URL` overrides the OIDC/OAuth endpoints to one mock server origin.
- **Scopes:** `openid email https://www.googleapis.com/auth/cloud-platform.read-only https://www.googleapis.com/auth/aiplatform`.
  - Both `cloud-platform.read-only` and `aiplatform` are sensitive/restricted Google Cloud scopes (not basic profile scopes).
- **Consent-screen review rules and Testing-mode limits:**
  - In **Testing** publishing status (External user type), only explicitly listed test users (up to 100) can sign in, and refresh tokens for sensitive/restricted scopes expire after **7 days** (requiring re-sign-in).
  - Moving to **In Production** removes the 7-day refresh-token limit. Public distribution to arbitrary users requires Google OAuth verification (privacy policy, homepage, demo video, and potentially a CASA security assessment for restricted scopes). Until approved, the CI release switch stays off so release builds ship API-key-only while local builds use the runtime env overrides.
- **Refresh tokens:** Unlike OpenAI (which rotates refresh tokens on every refresh), Google's `grant_type=refresh_token` reply typically returns a new `access_token` (and optional `id_token`) **without** a new `refresh_token`; keep the existing `refresh_token` unless Google returns a replacement.

## 2. Project listing and token revocation

Checked 2026-12-21 via `cloudresourcemanager` v3 discovery doc and live probes.

- **Project listing:**
  - `GET https://cloudresourcemanager.googleapis.com/v3/projects:search` (overridable via `TRAILMAP_GOOGLE_CRM_BASE_URL` in tests).
  - Auth: `Authorization: Bearer <access_token>`.
  - Query: optional `query=state:ACTIVE` and `pageSize=100`, paginated with `pageToken`.
  - Response shape: `{ projects?: [{ projectId: string, displayName?: string, state?: string, name?: string }], nextPageToken?: string }`.
  - Keep active projects (`state === 'ACTIVE'` or omitted); map to `{ projectId, displayName: displayName || projectId }`.
  - A user whose project list fails (e.g. missing `resourcemanager.projects.get` or network failure) can still supply a project ID manually (`google.setProject`); validate format (`^[a-z][a-z0-9-]{4,28}[a-z0-9]$`) so the companion never interpolates arbitrary path segments into Vertex URLs.
- **Token revocation:**
  - `POST https://oauth2.googleapis.com/revoke` with `Content-Type: application/x-www-form-urlencoded` body `token=<refresh_token_or_access_token>`.
  - Revoking a refresh token also revokes associated access tokens.
  - HTTP `200` confirms revocation; HTTP `400` `{"error":"invalid_token"}` (verified live) means the token was already invalid/revoked or rejected. Return `revocationConfirmed: response.status === 200` (with short retries on 5xx/network errors, matching ChatGPT sign-out).

## 3. Vertex AI endpoints and credential acceptance

Checked 2026-12-21 via `aiplatform` v1 / v1beta1 discovery docs and live probes. Base URL constant: `https://aiplatform.googleapis.com` (overridable only by `TRAILMAP_VERTEX_BASE_URL` for tests). Always uses the `global` location.

| Credential | Inference path | Auth header | Model listing |
|---|---|---|---|
| Google Cloud sign-in (OAuth) | `POST /v1/projects/{projectId}/locations/global/publishers/google/models/{model}:generateContent` | `Authorization: Bearer <access_token>` | `GET /v1beta1/publishers/google/models` with `Authorization: Bearer <access_token>` and `x-goog-user-project: {projectId}` |
| API key (Vertex AI / Express Mode, `AQ.…`) | `POST /v1/publishers/google/models/{model}:generateContent` | `x-goog-api-key: <key>` | Not supported by `ListPublisherModels` (live 401); validate key via `POST /v1/publishers/google/models/{probeModel}:countTokens` with `x-goog-api-key` and return built-in Gemini list |

- Live probe confirmed Vertex AI API keys (`AQ.…`) are recognized by `aiplatform.googleapis.com` (`401 API key not valid` vs `AIza…` returning `401 API keys are not supported by this API`).
- Credential precedence: while signed in to Google Cloud, OAuth is always used and any saved API key is ignored. A failing signed-in request **never** retries with the API key. When signed out, a saved API key is used.

## 4. Structured output on Vertex AI `generateContent`

Checked 2026-12-21 via `aiplatform` v1 discovery doc (`GoogleCloudAiplatformV1GenerationConfig`, `GoogleCloudAiplatformV1Candidate`).

- Request payload:
  ```json
  {
    "systemInstruction": { "parts": [{ "text": "<instructions>" }] },
    "contents": [{ "role": "user", "parts": [{ "text": "<input>" }] }],
    "generationConfig": {
      "responseMimeType": "application/json",
      "responseJsonSchema": { "...": "decoderSchema(request.schema)" }
    }
  }
  ```
- `responseJsonSchema` accepts standard JSON Schema (unlike `responseSchema`, which expects OpenAPI-3 uppercase type names like `OBJECT`/`STRING`). The discovery doc marks `responseJsonSchema` as requiring `responseMimeType: "application/json"` and mutually exclusive with `responseSchema`.
- Always pass the shared `decoderSchema(request.schema)` and validate the returned JSON against the **original** `request.schema` via `outputValidator`.
- **Fallback:** if the endpoint returns HTTP 400 mentioning `responseJsonSchema`, `response_json_schema`, `responseSchema`, `response_schema`, `responseMimeType`, `response_mime_type` or `schema`, retry in plain-instruction mode: embed the schema in `systemInstruction` and send `generationConfig: { responseMimeType: "application/json" }` without `responseJsonSchema`.
- **Response parsing & truncation:** Read `candidates[0]`. Require `finishReason === 'STOP'` (any other value such as `MAX_TOKENS`, `SAFETY`, `RECITATION`, `BLOCKLIST`, `PROHIBITED_CONTENT`, `MALFORMED_RESPONSE`, or missing counts as `invalid_output`). Concatenate text from `content.parts` where `part.thought !== true` and `typeof part.text === 'string'`. Empty text or text over `MAX_REPLY_CHARS` counts as `invalid_output`.
- **Repair:** On `invalid_output`, make one audited repair attempt with the standard correction note, reusing `runDispatch`.

## 5. Model listing and defaults

- **OAuth (`ListPublisherModels`):** `GET /v1beta1/publishers/google/models?pageSize=100` (follow `nextPageToken` up to a safe cap). Each item has `name: "publishers/google/models/<id>"`. Strip the prefix, keep only `gemini-*` text-generation models (same non-text exclusion regex as `gemini` in `compatible-profiles.ts`), and exclude non-Gemini partner models.
- **API key (built-in list):** Because `ListPublisherModels` rejects API keys (verified live), `models()` validates the key against `:countTokens` (using `gemini-3.5-flash-lite`) and returns a fixed built-in list of current stable Vertex Gemini models:
  - `gemini-3.5-flash-lite`
  - `gemini-3.8-flash`
  - `gemini-helium`
  - `gemini-4-hydrogen`
  - `gemini-4-neon`
  - `gemini-4-carbon`
  - `gemini-2.5-flash-lite`
  - `gemini-2.5-flash`
- **Defaults:** Reuse `resolveGeminiDefault` (extraction: newest stable Flash-Lite, else newest Flash; notes: `gemini-helium`, else newest Flash, else newest Flash-Lite).

## 6. Error bodies and status mapping

Google Cloud REST errors use `{ "error": { "code": number, "message": string, "status": string, "details"?: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", "reason": string, "domain"?: string, "metadata"?: Record<string, string> }] } }` (or single-element array `[{error}]` on some gateways).

| Condition | Code | Extra details / note |
|---|---|---|
| 403 `ErrorInfo.reason === "SERVICE_DISABLED"` (or message indicates `aiplatform.googleapis.com` is not enabled / disabled) | `api_not_enabled` | `projectId` from `metadata.consumer` (`projects/<id>`) or the signed-in project ID, so Settings links to `https://console.cloud.google.com/apis/api/aiplatform.googleapis.com/overview?project=<projectId>` |
| 403 `ErrorInfo.reason === "BILLING_DISABLED"` or 402 or 400 `FAILED_PRECONDITION` mentioning billing | `provider_quota_exceeded` | "Check billing…" |
| 401 `UNAUTHENTICATED` (API key) or 400 mentioning `valid API key` | `invalid_api_key` | API-key mode |
| 401 `UNAUTHENTICATED` (OAuth, after refresh fails or token rejected) | `not_signed_in` | OAuth mode |
| 403 `PERMISSION_DENIED` (other than `SERVICE_DISABLED` / `BILLING_DISABLED`) | `invalid_api_key` (API key) / `provider_rejected` (OAuth) | IAM permission / restricted key |
| 404 `NOT_FOUND` | `model_not_found` | Unknown or unavailable model |
| 429 `RESOURCE_EXHAUSTED` | `provider_rate_limited` | `retryAfterMs` from `Retry-After` or 60 s floor |
| 5xx | `usage_unavailable` | Transient server error |
| Network failure / deadline | `provider_unreachable` | Local network or timeout |
| Other 4xx | `provider_rejected` | Fixed safe message; never echo upstream text |

## 7. Gemini API region-refusal response

Checked 2026-12-21 against Gemini API troubleshooting/community reports:

- Status: **HTTP 400**, `error.status: "FAILED_PRECONDITION"`, `error.message: "User location is not supported for the API use."` (may arrive as `[{error}]` from `/chat/completions` or `{error}` from `/models`).
- Map to new stable code `region_not_supported` **before** the generic `400 FAILED_PRECONDITION -> provider_quota_exceeded` check in `compatible-profiles.ts`.
- Settings shows on the Gemini API row: `"Not available in your region. Use Gemini platform (Vertex AI) instead."`

## 8. Google AI Pro / Ultra monthly Google Cloud credit

Checked 2026-12-21 against Google Developer Program and Google AI Studio billing docs:

- Paid **Google AI Pro** and **Google AI Ultra** plans include monthly promotional Google Cloud / GenAI credits through the **Google Developer Program** (accumulating, valid 12 months per grant).
- Confirmed coverage: the credits apply to **both** the **Gemini API** (paid tier in AI Studio) and **Google Cloud services including Vertex AI**.
- Claim URL: `https://developers.google.com/program` (also claimable in `https://aistudio.google.com` where AI Studio is available; linking to `developers.google.com/program` works in regions where AI Studio is geo-restricted).
- Settings and onboarding copy (no dollar amount, per #164): `"Google AI Pro and Ultra plans include monthly Google Cloud credit. Claim it and it pays for Gemini platform (Vertex AI) or the Gemini API."`

## 9. Google Cloud / Vertex AI data terms

Checked 2026-12-21 against Google Cloud Service Specific Terms and Vertex AI data governance docs:

- Under Google Cloud's terms (and the Cloud Data Processing Addendum), Google does **not** use prompts or outputs sent to Vertex AI to train or fine-tune its foundation models without customer permission.
- Short-term operational caching (up to 24 hours, disableable per Cloud project) and abuse-monitoring logging may still apply under Google Cloud's terms.
- Requests to the `global` endpoint are routed globally across Google's serving locations and are not pinned to a single region.

## 10. Unverified against live paid credentials

- A live successful `generateContent` call with `responseJsonSchema` on Vertex AI's global endpoint (both OAuth and Express Mode `AQ.` key).
- A live `ListPublisherModels` JSON page with `x-goog-user-project` (pagination and exact model IDs returned on the global host).
- A live `SERVICE_DISABLED` / `BILLING_DISABLED` response body from `aiplatform.googleapis.com` (verified from Google RPC `ErrorInfo` docs; mocked in integration tests).
- A live Gemini API region-refusal response from a blocked region (verified from docs/reports; mocked in integration tests).
