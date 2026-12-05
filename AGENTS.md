# AGENTS

Guidance for AI coding agents working on **Trailmap**: a Chromium MV3 extension plus a local companion program.
The spec is [docs/PLAN.md](docs/PLAN.md). Read §3 (domain model) before writing code.

## Layout

| Path | What it is |
|---|---|
| `packages/extension` | WXT + React 19 extension. Pages live in `src/entrypoints/<name>/` (`index.html`, `main.tsx`, `App.tsx`). `src/db/` is the Dexie database. `src/ui/` holds shared UI plumbing (`globals.css`, `Root.tsx`, `mount.tsx`). `extension-key.ts` holds the public key and extension ID. |
| `packages/companion` | Bun program that talks to the extension over Native Messaging (`host.ts` loop, `handle.ts` router, `framing.ts`, `installer.ts`, `secrets.ts`). Compiled with `bun build --compile`. CLI: `install [--user-data-dir <dir>]`, `uninstall`. |
| `packages/shared` | Zod schemas and domain types (`domain.ts`), the Native Messaging message schemas (`messages.ts`) and 1 MB result paging (`chunking.ts`). Imported as `@trailmap/shared` by both of the above. |
| `e2e/` | Playwright end-to-end tests, the harness (`fixtures.ts`) and the fixture site (`site/`, `fixture-server.ts`). |
| `docs/notes/` | Per-ticket implementation notes (`notes-NN.md`), library research, architecture reviews and the implementer procedure. Read the notes a section below points to; add your own in the ticket's PR. See its `README.md`. |

## Scripts (run from the repo root)

| Command | What it does |
|---|---|
| `bun install` | Install everything (one lockfile, Bun workspaces). |
| `bun run typecheck` | `tsc --noEmit` in every package and in `e2e/`. |
| `bun run test` | Runs `bun test` in every package (unit tests; `fake-indexeddb` for the database). |
| `bun run build` | Builds the unpacked extension to `packages/extension/.output/chrome-mv3`. |
| `bun run build:companion` | Compiles the companion to `packages/companion/dist/trailmap-companion`. |
| `bun run e2e` | Playwright E2E, headless. **Needs `bun run build` first**: it loads the built extension. |
| `bun run dev` | WXT dev server with hot reload (opens a browser; tests do not use it). |
| `bun run astryx <cmd>` | The Astryx CLI at the project's pinned version. Astryx is a dependency of `packages/extension`, so the CLI must run from there; this script does the `cd`. |

Before you finish a ticket run all of: `bun run typecheck && bun run test && bun run build && bun run build:companion && bun run e2e`.

## Conventions

- **Bun only.** `bun`, `bunx`, `bun test`. Never npm, pnpm or yarn. Pin dependency versions exactly (no `^` or `~`).
- **UI:** Astryx components first. Use Tailwind v4 utilities (mapped to Astryx tokens by `tailwind-theme.css`) for anything the components' props do not cover. **No hand-written CSS files, no inline `style`, no hard-coded colours or pixel values.** The one CSS file, `src/ui/globals.css`, only declares the layer order and imports; its `@layer` line must stay above the Tailwind imports. Start new pages with `bun run astryx build "<what the page is for>"`.
- **App shell:** Use `src/ui/TrailmapShell.tsx` on every full-tab page. Supply the page title, description and actions to the shell; it owns the top bar and page background. The side panel uses the compact `TrailmapNavigation` header.
- **Action affordances:** Use the `astryx` CLI to pick components. Use text-styled commands only in a visibly bounded toolbar or button group, or as labeled icon buttons; never set them inline beside prose or alone among plain items. Navigation uses visibly distinct Astryx links (accent colour and/or underline), never `ghost`. Links are for moving between places. The main call to action of a flow, form, dialog or banner (Finish setup, Continue, Save and go back, Fix connection) is a `primary` (or, for a banner's single action, `secondary`) `Button` even when it loads another page (`Button href` or `window.location.assign`); never a link. Commands use `secondary` (or `primary`) at size `sm`; destructive commands use `destructive` or a specific labeled icon button (e.g. `aria-label="Remove rawcdn.githack.com"`).
- **No remote requests from extension pages.** The theme's Google Fonts import is stubbed out in `wxt.config.ts`; do not add CDNs, remote fonts or analytics. **Exception (ticket 15):** the offscreen Embedder can fetch MiniLM model assets on a cold cache. Input text stays local. `TRAILMAP_REAL_MINILM=1 bun run e2e --grep MiniLM` opts into the real-model smoke test, which skips offline and is disabled in CI; the default E2E suite uses the fake Embedder.
- **Renderer exceptions:** React Flow needs its bundled base stylesheet and numeric SVG/ELK geometry; keep that geometry in named constants at the Trail renderer. Sigma needs its hidden DOM/canvas probe to convert Astryx theme colors to hex. react-joyride positions its backdrop, spotlight and floating box with inline styles and numeric options (z-index, spotlight padding and radius, scroll offset, outline width); keep those numbers in the named constants at the top of `onboarding/useTour.tsx` and pass only Astryx tokens (`var(--color-overlay)`, `var(--color-accent)`) as colours. None of these exceptions applies to ordinary UI.
- **Domain vocabulary** comes from PLAN.md §3: Visit, Page, Query, Expedition, Thread, Concept, Edge, Highlight, Note; plus field notes, loose ends, living note, Visits page, Expeditions page, Concepts page, My notes, Page summary, companion. Use these words in code, test names and UI copy.
- **Native Messaging schemas live in `@trailmap/shared`.** Anything that crosses the extension/companion boundary is a Zod schema there, validated on receipt. The companion has a short fixed command set; never add "fetch a URL" or "read a file" messages.
- **Database:** `packages/extension/src/db/db.ts`. Never edit an existing `version(n)` block; add `version(n + 1)`. Unit tests get `fake-indexeddb` from the test preload in `packages/extension/bunfig.toml` and use a unique database name per test.
- **Tests:** build test-first (red, then green). Keep tests deterministic: fake the clock, the embedder and the LLM behind interfaces; point the companion at `Bun.serve` mocks; never call real OpenAI or Anthropic endpoints, or download anything, in tests.
- **Privacy is a feature.** Never log tokens, keys or page text. Never commit secrets, private keys or `.env` files.
- **Commits:** small Conventional Commits.

## Extension-page requests

1. Define the request's Zod schema and page-facing types beside the feature. Use `@trailmap/shared` only for the Native Messaging protocol.
2. Add its sender policy to `packages/extension/src/page-messages/routes.ts`. Name the allowed pages and any per-action restrictions. The router requires this extension's ID and frame `0` by default. A page path permits query/fragment suffixes; use `{ exact: ... }` to require a bare URL. Use `allowMissingFrame` only for views that may not report a frame, never to admit a child frame.
3. Call `router.register` in the feature's synchronous background setup. Pass the typed handler, its safe error reply, and a `ready` callback if work must wait. `entrypoints/background.ts` binds the one listener on startup; handlers return a value instead of sending replies themselves.
4. Add a row to `page-messages/router.test.ts` for each distinct sender policy. Keep content-script/tab admission, offscreen worker requests and streaming Ports separate.

## Capture (navigation lineage)

`packages/extension/src/capture/` turns browser events into Visits (PLAN §4.1).

- `recorder.ts` (`VisitRecorder`) is the one place that decides parents, transitions and active time. It never touches `chrome.*`: it takes a `BrowserEventSource` (`events.ts`), a `RecorderStateStore` (`state-store.ts`), a clock and an id generator. `chrome-events.ts` is the only file with `chrome.*` calls; `testing.ts` has `FakeBrowser` and `FakeClock` for unit tests.
- Later tickets extend the recorder rather than adding their own navigation listeners: `recorder.subscribe(listener)` reports every Visit created or updated, `recorder.getCurrentVisit(tabId)` says what a tab is showing, and the `shouldRecord(url)` option is where privacy filters plug in.
- `source-kind.ts` owns extractor, scoring and enrichment dispatch for articles, YouTube, PDFs and forum threads. Chat and Google AI Mode keep their own capture flows.
- Saving non-empty My notes from the side panel while a page is open marks that Visit `read` in the same transaction (`editMyNotes` with `edit.visitId`). Route the save through `recorder.saveMyNotes` so subsequent capture cannot overwrite the promotion; deleting the text does not lower engagement. There is no per-page note: My notes belong to the Expedition.
- Anything that must survive a service-worker restart goes in `RecorderState` (saved after every event).

## Google AI Mode

`capture/google-ai-mode.ts` owns the reply boundaries and suggested follow-up selectors verified against a saved signed-in page (`e2e/site/google/ai-mode-saved.html`, scrubbed). A turn starts from an admitted composer submission, a trusted suggestion click, or a trusted Google Search → AI Mode click followed by a same-tab navigation for the recorded Query. The latter waits for the destination screen before creating the child Visit. Passive AI Mode and ordinary Search never supply replies. Unknown layouts leave questions only. `Page.aiTurns` drives both the Expedition transcript and the side panel’s live follow-up summary; all content still joins the Page queue and Forget cascade. Settings keeps two lifetime, content-free Google AI Mode counters (`aiModeStats`), not a per-turn log. Details and live re-check: `docs/notes/notes-36.md`.

## Corrections and Forget

`packages/extension/src/corrections/` holds the side panel's one-click fixes (star, note, split, move, merge, rename, ignore site, forget).

- `createCorrections` (`corrections.ts`, `forget.ts`) works on Dexie only. Each correction is one transaction that also writes a `corrections` log row with before/after state. `service.ts` handles admitted side panel requests; ignore-site goes through the privacy controller's `setSiteSkipped`, and forgets go through `recorder.forgetVisits` so an open tab can't write the forgotten Visit back.
- **New derived data must join Forget.** Put its rule in the owning feature folder, declare every table the rule reads or writes, and register it in `FORGET_RULES` (`corrections/forget.ts`). Use the shared source impact from `forget-impact.ts`; the coordinator computes it before applying the ordered rules in one transaction. Keep Expedition repair before Thread refresh and clear signatures before re-queuing matches. Test the rule in its feature folder. `corrections/forget.test.ts` checks table coverage and scans every table for forgotten text. Correction-log entries that mention derived data must carry its `targetIds`.

## Side panel notes

`entrypoints/sidepanel/ThisPage.tsx` follows the admitted current Visit and reads its Expedition (with `myNotes`) and Page summary live. There is one My notes editor, the same on every page of the Expedition; key the `NoteEditor` to the Expedition so blur or a switch flushes `notes/autosave.ts` to the original target. Autosaves update one counts-only `my-notes` correction per session (not undoable: the log never holds the text); use the existing notes enrichment and Forget paths. Forgetting a Visit keeps My notes, and its confirmation says so. Dexie v17 (`db/unify-my-notes.ts`) folded the old stop notes into `myNotes` and dropped the `notes` table; never write into My notes again from code. Details: `docs/notes/notes-49.md`.

## Expeditions undo

`packages/extension/src/expeditions/recent.ts` reads Recent changes (latest 20 undoable `expeditions-*` corrections; legacy `note` rows were marked not undoable, so they report `conflict`) and explains refused undos (`forgotten | undone | conflict`). Undo is the log row's `before` payload, so new derived data must keep joining the Forget cascade, which deletes the row. Details: `docs/notes/notes-33.md`.

## Sendable model sources

`packages/extension/src/privacy/` owns model-source reads: `page-source.ts`, `field-notes-source.ts`, `my-notes-source.ts`, and `concept-source.ts`. Use these reads for current text and provenance. For a model task, declare the input reader's `tables` beside `read`, composing the source modules' `*Tables(db)`. `llm/guarded-model-call.ts` owns the snapshots, dispatch guard, and freshness check at commit. Supply the task's fingerprint and keep its stale-result disposition explicit. Read `docs/notes/notes-57.md` for queued versus interactive admission and result handling. `maySendToModel` gates a Page capture, `allowsSources` gates recorded provenance, and `usesMyNotes` is the user setting; keep these rules distinct. `docs/notes/notes-56.md` records the legacy provenance differences this refactor preserves.

## Wrap-up and field notes

`packages/extension/src/wrapup/`: closing an Expedition queues `expedition_wrap_up` (title, driving question, Learning or Non-learning, merge suggestions), which queues `field_notes` for learning Expeditions. `trail.ts` uses the privacy Page source module to build inputs from summaries, takeaways and trail metadata, not Page text; handlers in `handlers.ts` take a `request` seam for tests. `fieldNotesWritten` (`hooks.ts`) is the "notes written" hook for later tickets. Details: `docs/notes/notes-13.md`.

## Organising preferences

`packages/extension/src/learning-preferences/` reads effective Reclassifications and merge feedback from the Expeditions correction log. The shared switch defaults on. The guarded `learning_preferences` summary serves both kinds; `learning_relabels` uses Learning only. Each job has its own rolling 24-hour attempt limit. Read metadata through `privacy/learning-source.ts` and `privacy/merging-source.ts`; retain full batch provenance for Forget, separate from displayed `basedOn` refs. Wrap-up uses Learning advice with facts available at close and Merging advice only for same-day candidates. Accept relabels through `createExpeditionsCorrections` and keep dismissals on the Expedition. Timing and rebuild details: `docs/notes/notes-63.md` and `docs/notes/notes-64.md`.

## My notes

`Expedition.myNotes` is the user's own Markdown, kept beside the generated `fieldNotes` (which never carry user edits). `packages/extension/src/notes/` builds the `notes_enrichment` input (`input.ts`, user text only, setting-aware), debounces and queues it (`enqueue.ts`) and runs it (`handler.ts`). Its concepts are `ConceptEvidence` rows with role `learned` (`concepts/learned.ts`), anchored at the Expedition (`visitId === expeditionId`). Model tasks read sendable notes through `privacy/my-notes-source.ts`; local ranking still honours `usesMyNotes(settings)`. Details: `docs/notes/notes-25.md`.

## Concepts: what I learned

`ConceptEvidence.salience` (from enrichment; `central` for notes) × the Visit's current engagement × highlights and stars give an evidence strength: `learned | studied | seen` (`concepts/strength.ts`, pure; `strength-read.ts` loads the context). `readConceptMap` returns `concepts` (learned or studied), `seen` (shown only on the "Include concepts I only saw" switch) and `dismissed`; `readVisibleConcepts` (search, vault) follows the same rule. "I didn't learn this" is a `dismissedConcepts` row (`concepts/dismiss.ts`) keyed by `evidenceKey`; it joins the Forget cascade. Compose `visibleConceptTables(db)` or `conceptMapTables(db)` when reading these projections in a broader snapshot. My notes on a Visit can raise existing evidence from seen to studied immediately through the Visit's `read` engagement. Read thresholds are `READ_ACTIVE_MS` and `READ_SCROLL_DEPTH` in `capture/engagement.ts`. Details: `docs/notes/notes-46.md`.

## Thread matching

`packages/extension/src/threads/`: `description.ts` builds the text embedded for an Expedition (title, question, My notes, concepts, field-notes summary); `match.ts` holds `THREAD_BANDS`, `scoreMatch` and the `thread_match` handler, which waits for concept resolution and re-embeds a stored `threadSignature` whose `descriptionHash` changed; `runs.ts` is the diagnostics log (`threadMatchRuns`, ids and numbers only, part of the Forget cascade). Band thresholds are calibrated against recorded MiniLM vectors in `threads/fixtures/`: after changing `buildDescription` or the fixtures run `bun scripts/record-thread-fixtures.ts` (needs the network once) in `packages/extension`; `fixtures.test.ts` fails until you do. Details: `docs/notes/notes-28.md`.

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

## Ask

`packages/extension/src/ask/`: the Ask box on the Expeditions page (`entrypoints/expeditions/AskBox.tsx`) and `tm ?<question>` answer a question from the user's own pages with citations. `ask.ts` makes **one** model call per question (task `ask`, schema `AskAnswer`, `notes` route, logged in Sent-to-model). The search index (`search/`) is only a **ranking**: `passages.ts` (`readAskInput`) uses the privacy source reads to build passages from the current database, then the guarded call compares the input at dispatch. Nothing passes, or the model says it can't answer, or none of its `sources` refs belong to the sent passages: "Nothing in your trails answers this." Citations are the sent passages' pages/expeditions only; unknown refs are dropped. Anything new that Ask can retrieve must go through a privacy source read in `readPassage` with its table list included in `askReader`; `SentToModel.expeditionIds` joins the Forget cascade. Details: `docs/notes/notes-42.md`.

## Weekly digest

`packages/extension/src/digest/`: the "Weekly digest" section on the Expeditions page. `week.ts` is pure (local-zone Monday boundaries; the zone is always an argument). `schedule.ts` queues the previous full Monday–Sunday week once (ledger `trailmap.digest.lastWeek` in `chrome.storage.local`, job key = the week, alarm `trailmap.digest` hourly + startup catch-up of the latest week only) and `requestRecentDigest` queues the last 7 days on demand (`recent-YYYY-MM-DD`). The `weekly_digest` job (`handler.ts`, `input.ts`) makes **one** `requestModel` call (task `weekly_digest`, `notes` model group) over the week's closed learning Expeditions' field notes (+ sendable My notes), their threads' living notes and the week's new concepts (name and strength only). `input.ts` uses the privacy source reads, including `readSourceVisits` for living-note dependencies, and the guarded call re-checks the input at dispatch and before saving. No eligible material = no call and no digest. Refs the model returns that were not sent are dropped (`resolveDraft`). Only the model's words and ids are stored (`digests` table); titles, loose ends (`loose-ends.ts`), concept strength and picking-up threads are read live (`read.ts`). **Forget deletes a digest** whose Expeditions or sources are forgotten or re-derived (not regenerated; the user can generate again). The vault exports each digest as `trailmap-digest-<hash>.md` (`vault/notes.ts`). Details: `docs/notes/notes-41.md`.

## Concept review

`packages/extension/src/review/`: opt-in spaced repetition of concepts (Review page `entrypoints/review/`, Settings → Review). **Off by default** (`trailmap.reviewSettings` in `chrome.storage.local`, `settings.ts`): with it off there is no Review entry in the top bar (`TrailmapNavigation`), no star button on the Concepts page, no cards and no model call; nothing runs on a schedule even when on (cards are read when the page opens). `scheduler.ts` wraps FSRS-6 (`ts-fsrs`, exact version; no fuzz, one 10 min learning step) and stores plain numbers. `deck.ts` decides what is due: concepts `readConceptMap` calls **learned** plus ones the user **starred** (`conceptStars`, Concept card button), never a dismissed ("I didn't learn this") one, new cards capped at `NEW_CARDS_PER_DAY` per rolling 24 h. A `reviewCards` row exists only after a grade or a model question; `reviewLogs` is the grade history. The answer is the stored gloss plus one still-visible evidence snippet (`snippet.ts`: notes, highlight, page sentence or summary; never a private page, a Non-learning Expedition, or a forgotten source). Optional model question cards (`questions.ts`, sub-setting `modelQuestions`, task `review_questions`, `notes` route) make **one** `requestModel` call per batch of 10, only for concepts where `privacy/concept-source.ts` (`readConceptSources`) says every evidence row may be sent; sub-setting off means the handler returns before reading anything. **Forget:** `forgetCascade` deletes the card and log of every concept whose evidence changed, and the star of a removed concept; `pruneReview` drops orphans on page open. Anything new derived from concepts joins that cascade. Details: `docs/notes/notes-43.md`.

## Onboarding tours

`packages/extension/src/onboarding/`: one short react-joyride tour per page (side panel, Expeditions, Expedition, Concepts, Thread), shown the first time the page opens. `react-joyride` is pinned to 3.2.0.

- `tours.ts` holds the copy and each step's `data-tour` target. Introduce the relevant `GLOSSARY.md` terms in one or two short sentences addressed directly to the reader. Use the page names Visits, Expeditions and Concepts.
- `useTour(id, { ready, empty })` is the one hook a page calls. It starts the tour once, keeps the steps whose target is visible, and returns `element` (render once) and `examples` (true while an `empty` page's tour runs). Steps are drawn by `TourTooltip` (Astryx), not joyride's own box.
- Progress is `trailmap.tours` in `chrome.storage.local` (`progress.ts`): seen tours plus `skipAll`. The "?" button (`TourHelpButton`, in both headers) restarts the page's tour through `registry.ts`; Settings → Tours resets everything.
- **Example content** (`examples.ts`, `ExampleExpeditions`, `ExampleConcepts`) is in memory only, labelled Example, and uses `example:` ids. Examples have no navigation, actions or drag; the Concepts example uses the real Sigma renderer in static mode, with a list for screen readers. Never give examples database types, `db/` imports or write paths.
- New page with a tour: add its id to `TOUR_IDS`, its steps to `tourSteps`, `data-tour` attributes on the elements, and call `useTour`.
- E2E: `e2e/fixtures.ts` marks every tour seen unless a spec says `test.use({ toursEnabled: true })`. `html[data-tour-decision]` says the tour decided whether to show (use it instead of a timer). Details: `docs/notes/notes-65.md`.

## Extension identity

The manifest `key` pins the extension ID, so it is the same on every machine and every build:

```
boahmdajmiicaicaopfgkcdaahidmalm
```

Only the **public** key is committed (`packages/extension/extension-key.ts`). The private key was generated once and kept **outside the repo** at `~/.trailmap/extension-key.pem` on the maintainer's machine. It is only needed to pack a `.crx`, never to load the extension unpacked. A unit test re-derives the ID from the public key. The companion's Native Messaging manifest will use `chrome-extension://boahmdajmiicaicaopfgkcdaahidmalm/` as its `allowed_origins`.

## E2E

`bun run e2e` runs Playwright (`e2e/*.e2e.ts`, config in `e2e/playwright.config.ts`).

- Import `test` and `expect` from `e2e/fixtures.ts`, not from `@playwright/test`. Its `context` fixture launches Playwright's Chromium (`channel: 'chromium'`, headless) in a **persistent context** with `packages/extension/.output/chrome-mv3` loaded.
- Fixtures: `extensionId` (read from the service worker URL), `openExtensionPage('sidepanel.html')` (opens `chrome-extension://<id>/<path>` in a tab) and `fixtureUrl('learn.test', '/article.html')`.
- **Fake hostnames.** Chromium runs with `--host-resolver-rules=MAP *.test 127.0.0.1`, and a Bun process (`e2e/fixture-server.ts`, started by Playwright's `webServer`) serves `e2e/site/` on port 4173. So fixture pages live at `http://learn.test:4173/...`, never on `localhost`, because the privacy deny-list will hide localhost. Add pages by dropping HTML into `e2e/site/`.
- **Companion in E2E.** `test.use({ companionInstalled: true })` installs the real compiled companion (`bun run build:companion` first) into the test's profile folder; `installCompanion()` does it mid-test; override the `companionEnv` fixture to point the companion at mock servers. Every test already gets its own profile (`userDataDir`) and companion data dir, and the real Keychain is never touched. See `e2e/companion.e2e.ts`.
- You cannot open the real side panel UI headless; test it by opening `sidepanel.html` as a normal tab.
- Playwright runs under Node (via `bunx playwright`); only the fixture server runs under Bun. Test files must not use Bun-only APIs.
- **Wait on state, not time.** Use readiness signals (`readCapture`, `aiModeScreened()`, `seedCapture` waits for stores); no sleeps, private short timeouts, or worker handles held across a restart. Details and how to hunt a flake: `docs/notes/notes-35.md`.

## Companion

- **Adding a verb:** add its request/response schemas to `messages.ts`, then add a handler to `defaultHandlers` in `packages/companion/src/handle.ts` (typecheck fails until you do). From the extension call `getCompanionClient().request('<verb>', payload)` (`src/companion/background.ts`, background only). Handlers get `ctx` (`env`, `secrets`, `log`); never log secrets or page text, and never return a secret in a message.
- stdout of the companion is **frames only**; diagnostics go through `ctx.log` (stderr plus `~/.trailmap/companion.log`).
- Environment knobs: `TRAILMAP_COMPANION_DATA_DIR` (default `~/.trailmap`), `TRAILMAP_SECRET_STORE=file|keychain` (default keychain on macOS). Later tickets read mock-server URLs from `TRAILMAP_*` variables via `ctx.env`.
- The status the side panel shows is mirrored by the background into `chrome.storage.session` (`src/companion/status.ts`).
- Details and gotchas: `docs/notes/notes-05.md`.

## CI

`.github/workflows/ci.yml` (ubuntu): install, typecheck, test, build, build:companion, then install Chromium and run E2E. It runs on pull requests to any branch and on pushes to `main` and `integration`.

`.github/workflows/release.yml` publishes a GitHub Release after every successful CI run on a push to `main`.
- **Version:** the latest `vX.Y.Z` tag with the patch raised by one, or `packages/extension/package.json`'s version if that is higher. Raise that version to start a new minor or major. It is stamped into the manifest only at release time; the repository keeps `0.0.0` until someone raises it.
- **Assets:**
  - `wxt zip` output for Chromium and Firefox.
  - The companion compiled for `darwin-arm64`, `darwin-x64`, `linux-x64` and `linux-arm64`. The macOS builds are ad-hoc signed and not notarized.
  - `SHA256SUMS`.
- **Mozilla (`amo` job):** runs after the GitHub Release exists, using the `MOZILLA_API_JWT_ISSUER` and `MOZILLA_API_JWT_SECRET` secrets.
  - Mozilla accepts each version once across both channels. So it signs an unlisted `X.Y.Z.1` build, attaches it as `trailmap-X.Y.Z-firefox.xpi` and updates `SHA256SUMS`.
  - It sets the store privacy policy from `docs/PRIVACY.md` (`packages/extension/scripts/amo-privacy-policy.ts`).
  - It submits `X.Y.Z` to the public listing for review (`--approval-timeout 0`), with listing fields from `.github/amo/metadata.json`. These overwrite edits made on the AMO site.
  - Reviewers get `.github/amo/source-archive.sh`'s monorepo archive and `BUILD.md`. The job first proves that the archive rebuilds the package byte for byte.
  - A rerun skips the `.xpi` if the release already has it. Keep `docs/PRIVACY.md` true whenever data handling changes.
- **Other runs:** running the workflow by hand creates a draft release and skips Mozilla. A pull request that changes the workflow, `.github/release-notes.md` (the install steps) or `.github/amo/` builds everything, runs the source-archive check, and publishes nothing.

## Astryx

The block below was written by `astryx init`, run from `packages/extension` (where Astryx is installed), and copied here. After an Astryx upgrade, run `bun run astryx init --agent codex`, copy the refreshed block from the `packages/extension/AGENTS.md` it writes into this file, and delete that file. Run its commands as `bun run astryx <cmd>` from the repo root.

<!-- ASTRYX:START -->
Astryx v0.7.7 · 90+ components
CLI: run every command as `bunx astryx <cmd>` (shown below as `astryx ...`).

SETUP (once, in app entry e.g. main.tsx) — without these, components render unstyled:
  import "@astryxdesign/core/reset.css";
  import "@astryxdesign/core/astryx.css";

WORKFLOW — start every page from a template, never from scratch:
1. `astryx build "<idea>"` — names the template to scaffold from and the parts it lacks.
2. `astryx template <name> <path>` — scaffold it; keep its frame, gap and padding; replace the content.
3. `astryx template <Block>` for parts it lacks; `astryx component <Name>` to read props before using one.
Changing an existing page? Keep it: skip step 2 and add blocks/components inside its sections.
Before you deliver a build, run `astryx doctor --built <dir>`; don't deliver it if it fails.

RULES:
- No <div> — components handle all layout and spacing.
- Read `astryx docs layout` before changing a template's frame.
- Dense data = rows (Table, List/Item), not Card-wrapped lists. Badge = counts only.
- Style with component props first, then tokens (var(--color-*|--spacing-*|--radius-*)). No raw hex/px. No StyleX/Tailwind compiler here — don't use xstyle/utility classes directly. Some templates use StyleX and need a compiler plugin; see `astryx docs styling-overview`.
- Palettes and custom colors go through the theme, never :root overrides. Run `astryx theme add <slug>` to import; `theme eject <slug>` only forks source. See `astryx docs theme`.
- SELF-CHECK: re-read the file; replace any raw <div>/<span>, imported .css/@apply, or hardcoded #hex/px with the component or a token.

`astryx help` lists every command. Key ones beyond the workflow:
  search "<query>"   find any component / hook / doc / template
  discover <words>   integrations you could add
  docs <topic>       getting-started, principles, tokens, theme … (`astryx docs` lists all)
  docs cli           commands and API reference
  docs authoring     build an integration package, and every field it holds
  upgrade --from <old version> --apply   run after a dependency bump
<!-- ASTRYX:END -->
