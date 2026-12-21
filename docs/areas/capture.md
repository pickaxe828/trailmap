# Capture

## Capture (navigation lineage)

`packages/extension/src/capture/` turns browser events into Visits (PLAN §4.1).

- `recorder.ts` (`VisitRecorder`) is the one place that decides parents, transitions and active time. It never touches `chrome.*`: it takes a `BrowserEventSource` (`events.ts`), a `RecorderStateStore` (`state-store.ts`), a clock and an id generator. `chrome-events.ts` is the only file with `chrome.*` calls; `testing.ts` has `FakeBrowser` and `FakeClock` for unit tests.
- Later tickets extend the recorder rather than adding their own navigation listeners: `recorder.subscribe(listener)` reports every Visit created or updated, `recorder.getCurrentVisit(tabId)` says what a tab is showing, and the `shouldRecord(url)` option is where privacy filters plug in.
- `source-kind.ts` owns extractor, scoring and enrichment dispatch for articles, YouTube, PDFs and forum threads. Chat and Google AI Mode keep their own capture flows.
- Saving non-empty My notes from the side panel while a page is open marks that Visit `read` in the same transaction (`editMyNotes` with `edit.visitId`). Route the save through `recorder.saveMyNotes` so subsequent capture cannot overwrite the promotion; deleting the text does not lower engagement. There is no per-page note: My notes belong to the Expedition.
- Anything that must survive a service-worker restart goes in `RecorderState` (saved after every event).

## Google AI Mode

`capture/google-ai-mode.ts` owns the reply boundaries and suggested follow-up selectors verified against a saved signed-in page (`e2e/site/google/ai-mode-saved.html`, scrubbed). A turn starts from an admitted composer submission, a trusted suggestion click, or a trusted Google Search → AI Mode click followed by a same-tab navigation for the recorded Query. The latter waits for the destination screen before creating the child Visit. Passive AI Mode and ordinary Search never supply replies. Unknown layouts leave questions only. `Page.aiTurns` drives both the Expedition transcript and the side panel’s live follow-up summary; all content still joins the Page queue and Forget cascade. Settings keeps two lifetime, content-free Google AI Mode counters (`aiModeStats`), not a per-turn log. Details and live re-check: `docs/notes/notes-36.md`.

## YouTube

`packages/extension/src/capture/youtube.ts` reads only the title and description from a matching inline `ytInitialPlayerResponse`, after the recorder admits the watch Visit. A normal load makes no capture request. After a same-document video change, if no matching inline response exists, the content script fetches the new watch URL's HTML once, same-origin and without cookies. Unknown shapes yield no Page text; watch pages never use Readability. Engagement is `Visit.watchMs` (video playing while the tab is visible, `watch-video.ts`), scored by `scoreVideoEngagement`, not scroll depth. Enrichment still uses `contentKind: 'video'`.

Transcripts are deferred: reliable retrieval needs an official captions API or a specialised extractor, and long transcripts need chunking or summarisation to fit the model context. Fixture shapes are unverified against live YouTube (`e2e/site/youtube/README.md`); the SPA decision is in `docs/notes/notes-50.md`.

## PDFs

`packages/extension/src/capture/pdf.ts` re-fetches a PDF the browser's viewer is showing and reads its text layer with the bundled pdf.js. Neither viewer's document can be read (Chromium's is a cross-origin frame, Gecko's runs no content scripts), so the background fetches the same URL once, `credentials: 'include'`, and only for a Visit the recorder admitted: never paused, skipped, denied, password-protected or incognito (`isIncognitoTab`). It runs in the offscreen document on Chromium (`platform/pdf.ts`, `pdf-runtime.ts`) and in the Gecko background page. Never from a companion verb. Redirects to another origin, non-`%PDF-` bodies and files over `PDF_MAX_BYTES` (25 MB) are dropped. pdf.js and its worker are bundled (`pdf-worker-url.ts`); `isEvalSupported: false` keeps the CSP as it is.

- **Detection.** Chromium: the content script's top-level document is the `application/pdf` wrapper (`isPdfDocument`), and it says `pdf: true` in its probe, so a PDF with no `.pdf` URL works. Gecko: a `.pdf` path (`isPdfUrl`) is admitted at commit (`admitPdfUrls`) with no screening. `Visit.pdf` marks it; the recorder reads the file itself (`startPdfRead`/`commitPdf`) and the content script sends no text.
- **Result.** Text is capped as for pages. A scan (no text layer) stores an empty Page with its source (so it is not fetched again) and the title only: no enrichment job. Enrichment input has `contentKind: 'pdf'`; the model sets `paper` or `reference`.
- **Engagement** uses active time (`scorePdfEngagement`): no viewer exposes page progress. Saving My notes on the Visit also marks it `read`.
- Page text joins the usual Page source gates and Sent-to-model log and the Forget cascade; tests: `recorder-pdf.test.ts`, `input.test.ts`, `handler.test.ts`, `e2e/pdf.e2e.ts`. Fixtures (`e2e/site/pdf/`) are rebuilt with `bun e2e/site/pdf/make-fixtures.ts`. Details: `docs/notes/notes-39.md`.

## Forum threads

`packages/extension/src/capture/forum.ts` holds every selector and URL rule for old Reddit, new Reddit (shreddit) and Hacker News items (new Reddit and Hacker News checked against live signed-out pages on 2026-11-28, old Reddit not; fixtures in `e2e/site/forum/`). Live shreddit nests a comment's `[slot=comment]` inside `details`, so slots are found by nearest host, not as direct children; buttons are stripped from all text. On a thread URL the content script uses `extractForumThread` instead of Readability: the post, then the first `FORUM_MAX_COMMENTS` comments in page order, indented by reply depth. Every user name is dropped (authors, user links inside comments, plain `u/name`); an unknown layout, a stale single-page DOM or an ambiguous page gives no capture. `capture/source-kind.ts` sets `contentKind: 'forum'` and tells the model that comments are opinions, not sources.

- **Reddit stays on the deny-list.** `RecordingSettings.redditThreads` (off unless `true`, Privacy settings, `ForumCaptureSettings.tsx`) lets `isDefaultDenied(url, settings)` skip only the `reddit.com` rule, and only for `/r/<sub>/comments/<id>/…` (not `u_` profile spaces). Feeds, profiles, inbox and settings stay denied. Pass `settings` wherever a Reddit URL's recordability matters; `isDefaultDenied(url)` alone is the fail-closed answer.
- **Opt-out purges** captured Reddit threads like chat capture does (the `reddit-opt-out` Forget intent); open Reddit tabs are rescreened with `RESCREEN_CHAT_MESSAGE`; a thread loaded before the opt-in is read only after it is loaded again. Hacker News needs no opt-in. Details: `docs/notes/notes-40.md`.
