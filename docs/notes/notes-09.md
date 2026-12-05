# Notes from ticket 09 (local embeddings and live expeditions)

## Hooks for later tickets

- **10 corrections.** Membership is `Visit.expeditionId`, with `Query.expeditionId` set alongside it for a search Visit. Update both in one Dexie transaction. Call `refreshExpeditionCentroid(db, expeditionId)` for each affected Expedition inside that transaction. It rebuilds from the indexed Visit membership and each Visit's optional `expeditionEmbedding`. An Expedition ID is namespaced separately from its root Visit ID.
- **12 enrichment.** `Expedition.title` stores the provisional Query text or root Visit title. Capture may wait up to two seconds for Chromium to report a first title. A missing title falls back to the hostname. A title that arrives later can update the provisional title and centroid while keeping the Visit's membership.
- **13 wrap-up.** `ExpeditionRecorder.close(at)` commits `endedAt` in Dexie and calls the optional `onClosed(expeditions)` callback after commit. The callback itself is in memory. When ticket 13 introduces durable jobs, enqueue those jobs within the closure transaction or reconcile closed Expeditions with the job table on startup to cover termination after the commit.
- **19 threads.** Background code can call `getEmbedder().embed(texts)` from `packages/extension/src/embeddings/background.ts`. It returns normalized Float32Array vectors in order and rejects when unavailable. Quantization and cosine helpers live in `embeddings/embedder.ts`.

## Recovery and model choices

- Dexie v3 indexes pending Visits. Capture writes the pending marker together with each new Visit. The segmentation transaction sets membership, links the Query, refreshes the centroid, and clears the marker. Startup and the capture alarm revisit pending rows. Existing Visits stay eligible for the later history import workflow.
- The idle deadline is stored in `chrome.storage.session` before closure begins. A one-shot alarm closes open Expeditions, and the periodic capture alarm rechecks system idle and restores a missing alarm. Links to Visits in closed Expeditions use the root matching rules.
- The production Embedder uses transformers.js 3.8.1 with MiniLM q8 on WASM so all profiles use the same configuration. WXT emits the bundled JSEP WASM asset separately from the offscreen script. The only model download is on first use or after the browser cache is cleared.
- Headless E2E builds a copy of the extension with a fake Embedder behind the real offscreen message handler. The single real-model test uses the original extension build and skips on a model download failure. The idle E2E seeds a deadline and exercises the real Chrome alarm. The unit tests simulate elapsed idle time.
