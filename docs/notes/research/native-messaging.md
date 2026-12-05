# Chrome Native Messaging: host install, framing, keep-alive, crashes

Applies to: Chromium `main` as read 2026-11-25 (≈ Chrome 146+), MV3 service worker, Bun 1.4.2 (tested here).
Spec context: Trailmap PLAN.md §6.1.

## 1. User-level manifest locations

Manifest file name = `<host name>.json` (`com.trailmap.companion.json`). Host name: lowercase `[a-z0-9_.]`, no leading/trailing dot, no `..`.
The user-level folder is always `<browser user-data-dir>/NativeMessagingHosts/`.

| Browser | macOS (`~/Library/Application Support/…`) | Linux (`~/.config/…`) |
|---|---|---|
| Chrome | `Google/Chrome` | `google-chrome` |
| Chrome Beta | `Google/Chrome Beta` | `google-chrome-beta` |
| Chrome Canary (mac) / Dev (linux) | `Google/Chrome Canary` | `google-chrome-unstable` |
| Chrome for Testing (≥146) | `Google/ChromeForTesting` (older: same as Chrome) | `google-chrome-for-testing` |
| Chromium | `Chromium` | `chromium` |
| Brave | `BraveSoftware/Brave-Browser` | `BraveSoftware/Brave-Browser` |
| Edge | `Microsoft Edge` (+ ` Beta`/` Dev`/` Canary`) | `microsoft-edge` |
| Vivaldi | `Vivaldi` | `vivaldi` |
| Arc (mac only) | `Arc/User Data` | n/a |

Each row + `/NativeMessagingHosts/`. Linux honours `$CHROME_CONFIG_HOME` / `$XDG_CONFIG_HOME` instead of `~/.config`.
Sources: Chrome, Chromium and Edge rows are in official docs/source (links below). Brave, Vivaldi, Arc, Beta and Canary follow from "user-data-dir/NativeMessagingHosts" plus each browser's data dir; their existence was confirmed on this Mac (`ls` shows `Arc/User Data`, `BraveSoftware/Brave-Browser`, `Vivaldi`, `Chromium`, `Microsoft Edge`), but no official doc lists them (Arc: only third-party corroboration).
Only create folders for browsers whose parent data dir already exists (don't create `Vivaldi/` for someone without Vivaldi).

System-wide (not needed): mac `/Library/Google/Chrome/NativeMessagingHosts`, `/Library/Application Support/Chromium/NativeMessagingHosts`; Linux `/etc/opt/chrome/native-messaging-hosts`, `/etc/chromium/native-messaging-hosts`.
Windows would use the registry (HKCU\Software\Google\Chrome\NativeMessagingHosts\<name>); out of scope.

Manifest:
```json
{ "name": "com.trailmap.companion", "description": "Trailmap companion",
  "path": "/abs/path/trailmap-companion", "type": "stdio",
  "allowed_origins": ["chrome-extension://<32-char-id>/"] }
```
`path` must be absolute on mac/Linux (relative → `Specified native messaging host not found.`). Trailing `/` on origin is required. `allowed_origins` takes exact IDs (no wildcards).

## 2. Does `--user-data-dir` change the lookup? YES (Playwright E2E)

Chromium source (`chrome/common/chrome_paths.cc`):
```cpp
case chrome::DIR_USER_NATIVE_MESSAGING:
  PathService::Get(chrome::DIR_USER_DATA, &cur);
  cur = cur.Append("NativeMessagingHosts");
```
and `chrome_main_delegate.cc` does `PathService::OverrideAndCreateIfNeeded(chrome::DIR_USER_DATA, <--user-data-dir value>)`. Lookup (`LaunchContext::FindManifest`, `launch_context_posix.cc`): user dir first (if allowed), then system dir.
=> For a temp profile `/tmp/pw-profile`, write the manifest to `/tmp/pw-profile/NativeMessagingHosts/com.trailmap.companion.json` before launch. No global install needed.
Playwright: `chromium.launchPersistentContext(userDataDir, { channel: "chromium", args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] })` — `userDataDir` is passed as `--user-data-dir`. Extensions need the new headless (`channel: "chromium"`) or headed, not `chromium-headless-shell` (Playwright docs, not re-verified here).
Pitfalls:
- `allowed_origins` needs the extension ID. Pin it with `"key"` in the extension manifest (PLAN.md §6.1) so the ID is deterministic in tests.
- Enterprise policy `NativeMessagingUserLevelHosts=false` disables the user dir (`ALLOW_SYSTEM_ONLY`); not relevant on dev machines.
- If the profile dir does not exist yet Chrome creates it; write the manifest first (mkdir -p).

## 3. Framing and limits

- Frame = `uint32` length in **native byte order** (little-endian on every supported target) + UTF-8 JSON, both directions.
- Host → Chrome: **max 1 MiB** per message (`kMaximumNativeMessageSize = 1024*1024`). Larger → Chrome logs "tried sending a message that is N bytes long" and closes the port with `Error when communicating with the native messaging host.` Chrome → host: max **64 MiB** (official docs).
- Chrome reads in 4 KiB chunks and reassembles; the host must do the same (a frame can be split anywhere, several frames can arrive in one `data` event).
- stdout must carry **only** frames. Any `console.log` corrupts the stream. Use `console.error`.
- First argv of the host = caller origin (`chrome-extension://<id>/`). cwd = the binary's directory.

## 4. Keep-alive of the MV3 service worker

Chrome ≥105: an open `runtime.connectNative()` port keeps the service worker alive (Chrome SW lifecycle doc). The host process lives until the port is closed (`sendNativeMessage` spawns a process per message; do not use it for the companion).
If the host crashes or exits the port closes and the SW dies after its normal ~30 s idle timer. Reconnect in `onDisconnect` (with backoff) and also at SW startup:
```ts
let port: chrome.runtime.Port | null = null;
export function connect() {
  port = chrome.runtime.connectNative("com.trailmap.companion");
  port.onMessage.addListener(onHostMessage);
  port.onDisconnect.addListener(() => {
    const err = chrome.runtime.lastError?.message; // read it, or Chrome logs "Unchecked runtime.lastError"
    port = null; failPendingRequests(err); setTimeout(connect, backoff());
  });
}
```
Pitfall: `connectNative` for a missing host does not throw; it returns a port that immediately disconnects with `Specified native messaging host not found.` Treat that as "companion not installed", not as a crash.

## 5. Crash / stderr / exit code

- Chrome remaps only stdin and stdout (`launch_context_posix.cc`: `fds_to_remap` = pipes → `STDOUT_FILENO`/`STDIN_FILENO`). **stderr is inherited from the browser process**: visible only if Chrome was started from a terminal; otherwise lost. The companion should log to a file (e.g. `~/Library/Logs/Trailmap/companion.log`) itself.
- The **exit code is never exposed** to the extension. The port just disconnects; `chrome.runtime.lastError.message` is one of:
  - `Native host has exited.` (pipe closed / EOF / crash)
  - `Error when communicating with the native messaging host.` (bad frame, >1 MiB, write error)
  - `Specified native messaging host not found.` (no manifest, or binary path missing/relative)
  - `Access to the specified native messaging host is forbidden.` (origin not in `allowed_origins`)
  - `Failed to start native messaging host.` (not executable, bad arch, Gatekeeper)
  - `Invalid native messaging host name specified.`
  Design the protocol so the host sends a final `{type:"fatal", ...}` frame before exiting if it can.
- Debug: `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --enable-logging=stderr --log-level=1 2>&1 | grep -E "native_messag|launch_context"`.
- Chrome closes the host's stdin when the port closes → read `end`/EOF and exit, otherwise orphaned hosts pile up.
- macOS launches the host with `disclaim_responsibility`: TCC prompts attribute to the binary, not Chrome. An unsigned/quarantined downloaded binary may fail with "Failed to start"; locally built binaries are fine.

## 6. Minimal Bun host (tested: split at 2/4/5/mid-frame/3 cuts + 2 frames per chunk, also after `bun build --compile`)

```ts
const MAX_OUT = 1024 * 1024;
function send(msg: unknown) {
  const body = Buffer.from(JSON.stringify(msg), "utf8");
  if (body.length > MAX_OUT) throw new Error(`message too large: ${body.length}`);
  const head = Buffer.alloc(4); head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body])); // single write per frame
}
let buf = Buffer.alloc(0);
process.stdin.on("data", (chunk: Buffer) => {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= 4) {
    const len = buf.readUInt32LE(0);
    if (buf.length < 4 + len) break;
    const msg = JSON.parse(buf.subarray(4, 4 + len).toString("utf8"));
    buf = buf.subarray(4 + len);
    handle(msg);
  }
});
process.stdin.on("end", () => process.exit(0));
```
Test harness idea: `Bun.spawn([bin], {stdin:"pipe", stdout:"pipe"})`, write frames in arbitrary slices with `await Bun.sleep(20)` between, decode stdout the same way. Keep `send` free of `await` between head and body (interleaving). For >1 MiB payloads, page them (PLAN.md §6.1).
Pitfall: `JSON.parse` errors must not kill the loop silently; reply with an error frame carrying the request id.

## Sources
- Chrome docs, Native messaging: https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging
- Chrome SW lifecycle (Chrome 105 note): https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
- Edge docs (mac/Linux paths): https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/native-messaging
- Chromium: `chrome/common/chrome_paths.cc` (DIR_USER_NATIVE_MESSAGING), `chrome/common/chrome_paths_linux.cc` (data-dir names), `chrome/app/chrome_main_delegate.cc` (user-data-dir override), `chrome/browser/extensions/api/messaging/{launch_context_posix.cc,launch_context.cc,native_message_process_host.cc}`, `extensions/browser/api/messaging/native_message_host.cc` (error strings) — all under https://chromium.googlesource.com/chromium/src/+/refs/heads/main/
- Brave path (community): https://community.brave.app/t/extensions-proper-location-for-native-messaging-manifest-json-file/164487
