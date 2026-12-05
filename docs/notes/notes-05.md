# Notes from ticket 05 (companion: Native Messaging handshake and installer)

Code: `packages/companion/src/`, `packages/shared/src/{messages,chunking}.ts`, `packages/extension/src/companion/`, E2E in `e2e/companion.e2e.ts` + `e2e/fixtures.ts`. Conventions are in `AGENTS.md` ("Companion", "E2E").

## How to use the companion in a later ticket

- **New verb (06 auth.*, 07 llm.complete, 11 providers, 15 vault.write):** add request/response schemas to `shared/src/messages.ts` (extend the `CompanionRequest`/`CompanionResponse` unions), then add the handler to `defaultHandlers` in `companion/src/handle.ts`. `Handlers` is a mapped type over the request union, so the compiler forces it. Handlers take `(request, ctx)`; `ctx = { env, secrets, log, handlers? }`. Add things handlers need (a `fetch`, base URLs, a clock) to `CompanionContext` and build them in `main.ts`; tests pass fakes. Throwing inside a handler yields `{type:'error', code:'internal'}` with a fixed message (error text is dropped on purpose, it may contain secrets). Return typed errors from §7.1 by adding `ErrorCode` values or by putting your own `code` into your response schema.
- **From the extension (background only):** `getCompanionClient().request('companion.hello', {})`. It rejects with `CompanionRequestError` (`code`: `not_connected` | `timeout` | the companion's `ErrorCode`). While status is `connecting` a request waits for the handshake; otherwise a request when not connected fails at once. `client.onEvent(fn)` receives pushed events (`companion.ready`, `companion.fatal`; add more to `CompanionEvent`). UI pages (side panel, onboarding) cannot call the client: it lives in the service worker. If a UI needs to trigger a request, add a `chrome.runtime.onMessage` relay in `companion/background.ts` (not built yet, no verb needed one). Status for UIs: `useCompanionStatus()`.
- **Big results:** responses are cut to 1 MiB frames automatically (`chunkMessage` in `host.ts` `send`), as base64 `chunk` frames; the client reassembles them. Handlers don't need to do anything, but the whole result is built in memory first.
- Requests run **concurrently** in the host (responses carry the id), so a slow `llm.complete` doesn't block `hello`.

## Protocol facts

- Frame = uint32 little-endian length + UTF-8 JSON. Host→browser max 1 MiB (Chrome closes the port otherwise, `encodeFrame` throws `FrameTooLargeError`), browser→host max 64 MiB (a larger prefix ends the host with a `companion.fatal` event, since the stream can't be resynchronised).
- Handshake: companion pushes `{type:'event',name:'companion.ready'}` on start; extension sends `companion.hello`, status becomes `connected` when the reply arrives (no reply within 5 s: drop and retry). Backoff on failure 1 s, 2 s, 4 s ... capped at 30 s, reset by a good handshake.
- Status values: `connecting | connected{version} | not-installed | disconnected{reason}`. `not-installed` = the browser said "host not found" or "forbidden" (manifest missing / wrong origin / binary path gone). The UI shows both "not" states as **Companion not connected**.
- Retry while the service worker sleeps: a 30 s `chrome.alarms` alarm calls `reconnectNow()`. The side panel also sends `trailmap.companion.reconnect` on mount, which wakes the worker and retries immediately.
- Error codes: `invalid_json`, `unknown_message`, `invalid_message`, `internal`. Unknown verb → `unknown_message` (keeps the `id` if the message had a string one).
- Defence in depth: host mode refuses (exit 2) if Chrome's origin argument isn't the pinned extension ID. The ID is imported by the companion from `packages/extension/extension-key.ts` by relative path (it bundles into the binary).

## Installer

- `trailmap-companion install` writes `com.trailmap.companion.json` into `<user-data-dir>/NativeMessagingHosts/` for each of Chrome/Beta/Canary, Chromium, Brave, Edge, Arc (`Arc/User Data`, mac), Vivaldi **whose data dir already exists** (it never creates a browser's folder). Linux uses `$XDG_CONFIG_HOME` or `~/.config`. Edge Beta/Dev/Canary and Chrome for Testing are not covered.
- `--user-data-dir <dir>` writes only there (creates it). `--binary <abs path>` overrides the binary path (default `process.execPath`; running from source, where that is `bun`, is refused).
- Firefox (`allowed_extensions`) is not done; the ticket scopes it to Chromium browsers.
- Exit codes: install exits 1 with "No Chromium-based browser found" if nothing was written.

## Secret store

- `SecretStore { get, set, delete }`. Keychain via `security`: reads/deletes use plain args; **writes go through `security -i` with the command on stdin** so the secret is never in `ps` output; the value is base64'd so it needs no quoting (and `find -w` never returns hex). Service `com.trailmap.companion`, account names must match `[A-Za-z0-9._-]+`. File store: `<data dir>/secrets.json` mode 0600 (dir 0700), written via temp file + rename.
- Default is Keychain on macOS, file elsewhere; `TRAILMAP_SECRET_STORE=file|keychain` forces one. A unit test hits the real macOS Keychain with a throwaway service name (skipped off macOS) and cleans up.
- Nothing in the protocol returns a secret.

## E2E pattern for the real companion (reuse this)

1. `bun run build` **and** `bun run build:companion` first (CI does both).
2. `test.use({ companionInstalled: true })` (per describe or file) → the `context` fixture runs the real `trailmap-companion install --user-data-dir <userDataDir>` before launching Chromium. Without it the profile has no manifest (the "not connected" case). `installCompanion()` installs mid-test (the extension finds it at the next retry).
3. Why that works: Chromium resolves user-level host manifests under its `--user-data-dir` (`DIR_USER_NATIVE_MESSAGING`), and Playwright passes the persistent context's folder as `--user-data-dir`. Verified: with no manifest the extension reports not connected even though this machine has real Chromium manifests elsewhere.
4. **Env/config for the companion:** Chromium passes its environment to Native Messaging hosts, and Playwright's `launchPersistentContext({ env })` sets Chromium's. The `companionEnv` fixture feeds that. It always contains `TRAILMAP_COMPANION_DATA_DIR` (per-test temp dir for secrets file and `companion.log`) and `TRAILMAP_SECRET_STORE=file`. To point the companion at a Bun.serve mock: start the mock in a fixture (in the Playwright/Node process: **no `Bun.serve` there**, so run the mock as a separate process like `fixture-server.ts`, or write it with `node:http`), then override the fixture:
   `export const test = base.extend({ companionEnv: async ({ companionDataDir, mockLlm }, use) => use({ TRAILMAP_COMPANION_DATA_DIR: companionDataDir, TRAILMAP_SECRET_STORE: 'file', TRAILMAP_OPENAI_BASE_URL: mockLlm.url }) })`. The companion reads such variables from `ctx.env`. Use `*.test`-style or `127.0.0.1` URLs, never real endpoints.
5. Read what the extension sees via `context.serviceWorkers()[0].evaluate(...)` (e.g. `chrome.storage.session.get('trailmap.companionStatus')`), and the companion's own view from `<companionDataDir>/companion.log` (only non-sensitive lines: "host started", failure notices).
6. Each test has its own profile, so the browser (and its companion process) is separate per test; Chrome closes the host's stdin on `context.close()` and the host exits.

## Gotchas

- `connectNative` for a missing host doesn't throw: the port disconnects immediately with `Specified native messaging host not found.` Always read `chrome.runtime.lastError` in `onDisconnect` (the transport adapter does).
- The compiled binary is 59 MB (Bun runtime); `bun build --compile` builds in well under a second.
- A promise-based handshake flipped status a microtask late and made synchronous unit assertions fail; the hello is handled with a callback on purpose (`CompanionClient.sendWith`).
- `bun test` inside `packages/companion` spawns `bun src/main.ts` for host/CLI integration tests, so they don't need the compiled binary.
- Chrome starts the host with cwd = the binary's folder, with stderr inherited from the browser (usually lost): use the log file.
- Side-panel link: points at `chrome-extension://<id>/onboarding.html#companion`, whose "Set up the companion" section has the install steps (written for a locally-built binary; update when distribution exists).
