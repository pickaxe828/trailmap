# Notes from ticket 39 (PDFs with pdf.js)

## How the bytes are read (the decision the ticket asked to document)

- **Neither viewer's document is readable.** Chromium's built-in viewer is a cross-origin extension frame inside an `application/pdf` wrapper; Gecko's is the privileged `resource://pdf.js` page. So the ticket's "re-fetch the same URL with the user's cookies" is the only path, and it is always taken. Never a companion verb (AGENTS.md forbids "fetch a URL").
- **Who fetches.** Chromium: the offscreen document (the same one the embedder uses; `platform/pdf.ts` asks it by message, retrying `Receiving end does not exist` because the document registers its listener just after `createDocument`). Gecko: the background page itself, with `pdf-runtime` loaded lazily. A Chromium service worker can't start pdf.js's worker, hence the offscreen document.
- **Gates.** The read only starts from a Visit the recorder admitted (pause/skip/deny already stop admission) and `isIncognitoTab` (`chrome.tabs.get(...).incognito`) is false. The result is committed back through the recorder queue only if the same Visit/document is still current, still recordable, not password-blocked and not forgotten (`commitPdf`); a read that finishes after pause/skip/navigation/Forget is thrown away. The fetch itself is `credentials: 'include'`, `referrerPolicy: 'no-referrer'`, 30 s timeout, over `PDF_MAX_BYTES` (25 MB) is refused from `Content-Length` and again while streaming, the final URL must be same-origin, and the body must start `%PDF-`.
- **Verified:** Chromium E2E (cookie-gated `private.pdf` is read: `cookie: true` on the extension's request, so default SameSite=Lax cookies are sent from the offscreen document with host permissions). Gecko 161 smoke (`bun e2e/firefox-smoke.ts`, real Firefox with `FIREFOX_BINARY=/Applications/Firefox.app/Contents/MacOS/firefox`): `.pdf` Visit admitted, read, text stored. Not verified: a PDF behind a login in Gecko, Zen, or an `application/pdf` URL without `.pdf` in Gecko (not detectable without webRequest; only Chromium's wrapper reports a content type).

## Detection differs per browser

- Chromium: **the content script does run in the PDF wrapper** (despite "content scripts don't run in the viewer": only the inner viewer frame is closed to them). It screens the document like any page, and `document.contentType === 'application/pdf'` makes its probe carry `pdf: true`. Chromium therefore keeps the normal "admit only after screening" rule.
- Gecko: no content script runs in the viewer, so nothing would ever screen/admit the Visit. The recorder option `admitPdfUrls` (on in Firefox builds) admits a `.pdf` path at commit instead. There is no document of ours there and no password field to find. Probing was done with the smoke test: before the option, no Visit was created for the PDF.
- A `.pdf` URL whose body is not a PDF (an HTML login page) fails the `%PDF-` check and stores nothing.

## Result shapes

- Text: whitespace collapsed, pages read in order until `PAGE_TEXT_BYTE_LIMIT` (12 KB) or `PDF_MAX_PAGES` (60), then `capPageText`. Hash is the usual text hash.
- Scan / no text layer: an empty Page with `sourceUrl`/`sourceVisitId` (no `enrichedAt`, no job: `enqueuePageEnrichment` needs text), so a revisit doesn't fetch again. The Visit keeps the viewer's tab title (Chromium shows the PDF's Title metadata, Gecko "Title - file.pdf").
- Unreadable (offline, too large, corrupt, not a PDF): no Page; the next probe (Chromium) / visit (Gecko) tries again. One read per Visit (`pdfReads`).
- A PDF changed in place at the same URL is not re-read once a Page with a source exists. `Page.sourceHash` is the wrapper's DOM hash (Chromium) or a hash of the URL (Gecko), neither of which says anything about the file.
- Engagement is `scorePdfEngagement(activeMs)`: 10 s skimmed, 45 s read. No viewer exposes scroll/page progress, and no selection or copy reaches us, so a PDF is never `read` by interaction. The model decides `paper` vs `reference` (handler instructions, `contentKind: 'pdf'`).

## Gotchas

- **pdf.js takes ownership of the bytes** it is given (it transfers the ArrayBuffer): never reuse a `Uint8Array` after `getDocument({ data })`. Tests build a fresh PDF per use. Also: use `getDocument(...)`'s loading task `.destroy()`, not the document's.
- **E2E offscreen is replaced** by `fake-embedder.ts` in the default fixtures. It now also serves the real PDF reader (bundled by `bun build` with `--define PDF_WORKER_URL=<the built worker asset>` and `--define import.meta.env.FIREFOX=false`, since Vite-only constants don't exist under Bun). Rebuild the extension before E2E.
- **The fixture server may be a leftover process** from an earlier run on port 4173 (`reuseExistingServer`); a stale one lacks `/__pdf-requests`. `pkill -f "bun fixture-server.ts"`.
- The fixture server logs PDF requests (`/__pdf-requests`) with the `Accept` header: the browser's own navigation sends `text/html,…`, the extension's `fetch()` sends `*/*`; `Origin` and `Sec-Fetch-*` are absent on http fixtures. The server is shared by every test in a run, so count from a baseline.
- Controlled capture clock (`controlledCaptureClock`) is how the enrichment E2E gets a minute of reading: advance `captureTestTime`, then open another tab so the recorder settles the time onto the PDF's Visit.
- `web-ext lint` warns about `import()` inside `pdf.worker.min.mjs` (same class of warning as MiniLM's). Warnings only.
- `bun add` pinned `pdfjs-dist@6.5.438` exactly (published 2026-11-01). The unit tests use the `legacy` build under Bun (the modern build warns outside browsers); the extension bundles the modern one.
