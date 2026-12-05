# transformers.js (feature-extraction) in an MV3 offscreen document

Applies to: `@huggingface/transformers` **3.8.1** (ORT `onnxruntime-web 1.22.0-dev…`), Vite 7, Chrome for Testing 156 (Playwright chromium-1248), Bun 1.4.2.
All code below was run in a real extension loaded in headless Chrome via Playwright (scratch, not in the Trailmap checkout), except where marked *untested*.
**Heads-up:** npm `latest` is now **4.3.2** (ORT 1.31 dev). The task said v3; v4 differences are in the last section. Pin the version you pick.

## 1. Offscreen document

```ts
// background (service worker); manifest: "permissions": ["offscreen"]
let creating: Promise<void> | null = null;
async function ensureOffscreen() {
  const url = chrome.runtime.getURL("offscreen.html");
  if ((await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [url] })).length) return;
  creating ??= chrome.offscreen.createDocument({ url: "offscreen.html", reasons: ["WORKERS"],
    justification: "Run local embedding model (transformers.js / ONNX Runtime Web)" }).finally(() => (creating = null));
  await creating;
}
```
- Reasons: there is no "ML/WASM" reason. Use **`WORKERS`** (ORT spawns workers when multithreaded). Only `AUDIO_PLAYBACK` has a lifetime limit (30 s idle); all others live until `closeDocument()` or browser exit. One offscreen doc per profile; only `chrome.runtime` APIs are available inside it.
- `createDocument` rejects if one already exists, so keep the `getContexts` guard + shared `creating` promise (concurrent first messages race otherwise).
- Messages sent from an offscreen document reset the SW idle timer (Chrome 109+), so a long embedding batch started from the SW can keep it alive by reporting progress.

## 2. CSP: `wasm-unsafe-eval` is REQUIRED

Without it ORT dies with `Aborted(CompileError: WebAssembly.instantiate(): … violates … Content Security policy directive … "script-src 'self'")` (reproduced). Manifest:
```json
"content_security_policy": { "extension_pages": "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" }
```
(WXT: `manifest: { content_security_policy: { extension_pages: "…" } }` in `wxt.config.ts`.) No `unsafe-eval`, no `host_permissions` needed: `fetch` to huggingface.co from an extension page worked (HF sends CORS headers).

## 3. Where the ONNX Runtime wasm comes from (bundle locally)

- Default in 3.8.1 (`src/backends/onnx.js`): unless in a service worker or `wasmPaths` already set, `env.backends.onnx.wasm.wasmPaths = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@<ver>/dist/"`. A remote `.mjs` import is blocked by the MV3 CSP, and a remote runtime also violates Chrome Web Store "no remote code". **Always override.**
- The web build (`transformers.web.js`) imports `onnxruntime-web` → `ort.bundle.min.mjs` (JSEP build, WebGPU+WASM): the `.mjs` loader is **embedded** in the bundle; only `ort-wasm-simd-threaded.jsep.wasm` (20.6 MB) is a separate file.
- Working recipe (Vite emits the wasm as a hashed asset; no copy step):
```ts
import { pipeline, env } from "@huggingface/transformers";
import wasmUrl from "../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm?url"; // relative path bypasses the package "exports" map
const ort = env.backends.onnx.wasm!;
ort.wasmPaths = { wasm: wasmUrl };   // already an absolute chrome-extension:// URL; do NOT wrap in chrome.runtime.getURL (tried: fetch fails)
ort.numThreads = 1;                  // extension pages are not cross-origin isolated → no SharedArrayBuffer threads anyway
```
  Build output: `offscreen.js` 868 KB + `assets/ort-wasm-simd-threaded.jsep-<hash>.wasm` 21.6 MB. Vite warns "chunk > 500 kB" (ignore).
- Alternative with explicit files: copy `node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.{mjs,wasm}` into `public/ort/` and set `wasmPaths = { mjs: getURL("ort/…mjs"), wasm: getURL("ort/…wasm") }` (object form, absolute URLs; supported by onnxruntime-common ≥1.19). Costs a duplicate wasm if Vite also emits its own.
- **Vite library mode inlines the wasm as base64 (offscreen.js became 59 MB)** — build the offscreen page as a normal app/HTML entry (WXT does this for unlisted pages). *WXT specifically untested*; check the output has the `.wasm` under `assets/`.
- Cross-origin isolation (multi-thread) is possible via manifest `cross_origin_embedder_policy`/`cross_origin_opener_policy` (*untested*); not needed: 2 short texts embed in ~15–25 ms warm on one thread.

## 4. Model + caching

```ts
env.allowLocalModels = false;   // browser default
env.useBrowserCache = true;     // default: Cache API bucket "transformers-cache"
const extractor = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2",
  { dtype: "q8", device: "wasm", progress_callback: (p) => port.postMessage(p) });
```
- `dtype: "q8"` → `onnx/model_quantized.onnx` (22.97 MB), plus tokenizer.json (0.7 MB), config.json, tokenizer_config.json. Verified in-browser: after load, `caches.open("transformers-cache")` holds those 4 entries (keys `main/config.json`, … `onnx/model_quantized.onnx`). Cache lives in the extension origin → survives offscreen/SW restarts; cleared if the extension is uninstalled.
- Cold start measured: ~5.7 s (download + compile, wasm q8), ~12 s for WebGPU fp32 (≈90 MB download); warm calls ~15 ms.
- Fully offline/private alternative: ship the model in `public/models/Xenova/all-MiniLM-L6-v2/…` and set `env.allowRemoteModels=false; env.allowLocalModels=true; env.localModelPath=chrome.runtime.getURL("models/")` (+23 MB package size; *untested in-browser*, tested in Bun).
- Keep one pipeline per document (`extractor ??= pipeline(...)`); the load is expensive, calls are serialized by transformers (`webInferenceChain`).

## 5. WebGPU vs WASM

- `device: "webgpu"` worked in headless Chrome 156 on macOS (Metal) inside the offscreen doc; `navigator.gpu` is available there. Use `dtype: "fp32"` (or `fp16`) for WebGPU; `q8` is for WASM.
- **Pitfall: vectors from different device/dtype are not identical** (fp32 vs q8 differ ~1e-2 per component: `[-0.0171, 0.1042, …]` vs `[-0.0208, 0.1144, …]`). Cosine thresholds in PLAN §4.5 are tuned for one configuration → choose one dtype and store `{model, dtype}` with every vector; do not "auto" switch between WebGPU/WASM. For stability prefer `q8` on WASM everywhere (fast enough).
- WebGPU init can fail on low-end/Linux/VMs → catch and retry with `device: "wasm"` **and** `dtype: "q8"`, but then re-embed or tag vectors as such.

## 6. Pooling / normalisation

```ts
const out = await extractor(texts, { pooling: "mean", normalize: true }); // Tensor dims [n, 384], Float32Array
out.tolist()  // number[][]   |   out.data // flat Float32Array
```
With `normalize: true` vectors are unit length (checked: norm 1.0000) so cosine = dot product. Expected sanity: related sentences cos ≈ 0.5+, unrelated ≈ 0 (checked: self 1.0, unrelated −0.004). MiniLM truncates at 256 word-pieces; embed `name + gloss`, titles, queries, not full pages. Batch several texts per call.

## 7. Message passing SW ⇄ offscreen

```ts
// SW
const r = await chrome.runtime.sendMessage({ target: "offscreen", type: "embed", texts });
// offscreen
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== "offscreen") return;           // ignore others
  (async () => { sendResponse({ ok: true, vectors: (await run(msg.texts)).tolist() }); })()
    .catch((e) => sendResponse({ ok: false, error: String(e) }));
  return true;                                        // keep channel open for async sendResponse
});
```
Messages are JSON-serialised: send `number[][]`/base64 of the Float32Array, not typed arrays. Quantise to int8 before storing in Dexie (PLAN §6). The job queue must tolerate the offscreen doc being closed/reloaded mid-job.

## 8. Under Bun (integration test)

Works: `@huggingface/transformers` 3.8.1 *and* 4.3.2 run in Bun 1.4.2 via `onnxruntime-node` (resolved through the `node` export), same API, `[2,384] float32`, load 125 ms after files are local.
```ts
env.allowRemoteModels = false; env.allowLocalModels = true;
env.localModelPath = new URL("./models/", import.meta.url).pathname;   // models/Xenova/all-MiniLM-L6-v2/{config,tokenizer,tokenizer_config,special_tokens_map}.json + onnx/model_quantized.onnx
const ex = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", { dtype: "q8" });
```
Pitfalls: (1) in this sandbox **Bun's `fetch` failed with `UNKNOWN_CERTIFICATE_VERIFICATION_ERROR`** on the HF CDN redirect (curl was fine) → pre-download the model with curl/`huggingface-cli` into a fixtures dir (gitignored) and use local paths in tests; don't download inside `bun test`. (2) `bun add` blocks `onnxruntime-node`/`sharp` postinstalls; not needed for the CPU path here. (3) Bun and browser q8 outputs match to float tolerance, not bit-exact: assert on cosine (>0.99), not equality.

## 9. If you use v4.3.2 instead
- ORT 1.31-dev; default CDN is `onnxruntime-web@<ver>/dist/ort-wasm-simd-threaded.asyncify.{mjs,wasm}` (suffix `.asyncify`, `""` for old Safari) → file names differ from v3's `.jsep`; re-check `node_modules/onnxruntime-web/dist/` names for the `?url` import. `dist/` ships only `ort-wasm-simd-threaded.jsep.mjs`.
- Same `pipeline()` API worked in Bun. Not tested in-browser.

## Sources
- Chrome offscreen API: https://developer.chrome.com/docs/extensions/reference/api/offscreen
- Chrome SW lifecycle: https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
- transformers.js 3.8.1 source (`src/backends/onnx.js`, `src/env.js`) and 4.3.2 `dist/transformers.web.js` as installed from npm; repo https://github.com/huggingface/transformers.js
- onnxruntime-common `env.d.ts` (`wasmPaths: string | {mjs, wasm}`); ONNX Runtime web env flags: https://onnxruntime.ai/docs/api/js/interfaces/Env.WebAssemblyFlags.html
- Model: https://huggingface.co/Xenova/all-MiniLM-L6-v2
