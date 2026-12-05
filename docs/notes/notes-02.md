# Notes from ticket 02 (navigation lineage)

Code: `packages/extension/src/capture/`. Conventions are in `AGENTS.md` ("Capture"). This is the why and the gotchas.

## Design

- **`VisitRecorder` takes a `BrowserEventSource`** (normalised events, no `chrome` types) plus a `RecorderStateStore`, a clock (`now`) and `newId`. Tests drive it with `FakeBrowser`/`FakeClock` from `capture/testing.ts` and a real Dexie DB on fake-indexeddb. `chrome-events.ts` is the only `chrome.*` file.
- **Hooks for later tickets:** `recorder.subscribe(fn)` gets `{type:'created'|'updated', visit}` (copies); `recorder.getCurrentVisit(tabId)`; option `shouldRecord(url)` (default: http/https only) is where ticket 08's privacy deny-list goes; option `canonicalize(url)` (default `canonicalizeUrl`: strips fragment and utm_*/fbclid/gclid/mc_*) is where ticket 08's `rel=canonical` handling goes. Ticket 03's content script should look the Visit up via the sender tab's `getCurrentVisit`.
- **Serialised events.** Every handler runs through one promise queue, and after each one the state is saved. Handlers return promises so tests can `await` them; the chrome adapter ignores them.
- **Active time.** Exactly one tab accrues: the active tab of the *focused* window, while idle state is `active` and the page hasn't reported itself hidden. Time is settled lazily at the start of every event (and on a 30 s alarm tick, `chrome.alarms`, so the side panel's numbers stay fresh). It is exact because inputs only change on events, and any event wakes a sleeping service worker; so `lastSettledAt` is persisted and the first event after a restart credits the whole gap to whichever tab was accruing. `onBrowserStartup` resets without settling (the gap is not browsing time).
- **Persistence** is `chrome.storage.session` (`ChromeSessionStateStore`): survives service-worker restarts, is cleared on browser restart, which is exactly how long tab ids stay valid. It is also cleared when the extension is reloaded/updated, so after an update the first link in each tab has no parent. Accepted.
- **Page visibility** comes from `entrypoints/page-visibility.content.ts` (message `trailmap.pageVisibility`). Ticket 03 adds the real content script; either keep this one or fold it in, but keep sending the message. Unknown = visible.

## Decisions the ticket didn't cover

- **`Transition` enum extended** in `@trailmap/shared`: added `form`, `reload`, `bookmark`, `auto` (PLAN §3 only lists link/typed/search/new-tab/back). `back` also covers forward. `search` is **not** assigned here: ticket 03 (queries) should set it.
- Mapping: `forward_back` qualifier → `back`; `typed`/`generated`/`keyword*` → `typed`; `form_submit` → `form`; `auto_bookmark` → `bookmark`; `start_page`/`auto_toplevel` → `auto`; everything else → `link`.
- **Parents:** link, form, back/forward → previous Visit in the tab. **Reload → a sibling** (the reloaded Visit's own parent), so reloads don't deepen the trail. typed/bookmark/auto → no parent (new trail). `new-tab` → the source tab's current Visit *at the time `onCreatedNavigationTarget` fired*, captured then, applied at the new tab's first commit. (The Visit is created at commit, not at `onCreatedNavigationTarget`, because the URL isn't final until then.)
- Navigating a tab to a non-recorded URL (chrome://, extension pages, a `shouldRecord` veto) ends that tab's trail: the next link has no parent.
- New Visits start as `engagement: 'bounced'`, `scrollDepth: 0`, `expeditionId: null`, `title: ''` until later tickets (08 scoring, 03 scroll, 09 segmentation) fill them. Titles come from `tabs.onUpdated` and are ignored if the tab's URL no longer matches the Visit.
- Not handled (noted for later): `onReferenceFragmentUpdated` (hash-only changes; would add noise from in-page anchors), `tabs.onReplaced`, tabs dragged between windows, redirects (a `client_redirect` becomes its own Visit).

## E2E harness changes

- The `context` fixture now waits for the onboarding tab before handing the context to the test. Reason: the background opens it from `onInstalled`, which runs only after the service worker's top level registered all listeners. Without this wait, a test that navigates immediately **races listener registration and the first `webNavigation` events are silently lost** (seen ~50 % of the time).
- `readVisits()` fixture reads the extension's IndexedDB through the onboarding tab (an extension page). Don't read from the service worker: `indexedDB.databases()` is empty there, and don't open a *new* extension tab for it (it would become the active tab and change active-time behaviour). Opening an IDB that doesn't exist yet creates it empty, hence the `databases()` check.
- Headless Chromium *does* fire `tabs.onActivated` and reports window focus, so `page.bringToFront()` drives the active-time E2E. Window-focus loss and idle can't be produced headless; those are covered in unit tests with the fake source.
- Stopping the service worker in E2E: `context.newCDPSession(<extension page>)`, `ServiceWorker.enable`, collect `workerVersionUpdated`, then `ServiceWorker.stopWorker({versionId})`. Verified by mutation (no-op storage makes the test fail).
- Playwright test timeout raised to 60 s: the very first browser launch on a cold profile once exceeded 30 s.
- Fixture pages for lineage are in `e2e/site/trail/`.

## Side panel

- Uses Astryx `TreeList` (nested `children`, connector guides, `isExpanded: true`). Rows are located in E2E with `.astryx-tree-list-item`.
- Reads with Dexie `liveQuery`, which sees writes made by the background (cross-context). Don't replace it with polling.
