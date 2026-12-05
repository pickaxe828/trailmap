# Notes from ticket 35 (deflake the E2E suite)

## What was found (and what was not)

Method: `bun run e2e` alone passes (88 passed, ~4 min). `workers: 1` means "parallel" flakes come from machine
contention (other agents' runs, other Chromiums), not from Playwright workers. To reproduce I ran 3-4 full suites at once
(`bunx playwright test --config e2e/playwright.config.ts --output <own dir>`, so the output folders don't clash; the fixture
server is shared and fine) with up to 16 `yes` CPU hogs. Over ~200 runs of the three named tests under that load (Atlas
focus, ineligible ChatGPT, segmentation restart) none failed, so **the originally reported failures were not reproduced** and I
did not "fix" them blind. What reproduced, and what changed:

- **google-ai-mode "first typed AI Mode question"** (failed in 2 of 4 concurrent full runs). The test typed the question
  right after `goto('/aimode')`. The content script drops a typed question until the recorder has *screened* the document
  (`isPublic()` is false before). Passive AI Mode pages create no Visit, so nothing in IndexedDB says "ready". Readiness signal:
  `aiModeScreened()` fixture, which polls `chrome.storage.session['trailmap.recorderState'].aiEntries[*].screened`.
  It reads through the **install tab**, not a new tab: a new extension tab steals focus and `pressSequentially` on the Google
  page then hangs (this made my first version fail every repeat).
- **Atlas focus**: `click({ timeout: 5000 })` on "Open Atlas" was a private 5 s limit (removed), and `seedCapture` could write
  before the extension had created its stores. `seedCapture` now polls until every store it writes exists.
- **Fixture onboarding wait**: the 15 s / 10 s inner limits were guesses at cold-Chromium start time. They are now
  `timeout: 0`, i.e. bounded only by the test's own timeout. The wait itself is the right readiness signal: `onInstalled`
  fires only after every listener is registered (notes-02).
- **Segmentation restart**: the idle-close step used `serviceWorker()`, a handle that may be stale or stopped after the
  restart. It now runs `chrome.storage.session.set` / `chrome.alarms.create` from the side panel, whose `chrome.*` calls wake
  the worker.
- **Ineligible ChatGPT**: now waits for the Visit to be `read` before waiting for the enrichment banner, like its sibling
  tests do.
- **Not fixed, seen once**: `corrections.e2e.ts` "ignoring a site" timed out waiting for the `Ignore learn.test` menu item
  after clicking the row's Actions button (one failure in ~150 runs, only with 3 concurrent suites). My guess is a live-trail
  re-render closing the menu; unconfirmed. If it recurs, take a trace (`--trace retain-on-failure`).
- Under extreme load (3 suites + 16 hogs) `first typed AI Mode` still failed 1 in 36 at its 5 s `expect.poll` for the
  captured turn. That is oversubscription far beyond a normal run.

## Patterns for later tests

1. After `goto`, wait for a **state signal**, never for time: a Visit/Query row (`readCapture`), engagement `read`,
   `aiModeScreened()`, a banner, a stored model attempt.
2. Don't call `openExtensionPage` between navigating a page under test and typing into it: the new tab takes focus.
   Read state through the install tab (`readCapture`, `aiModeScreened`).
3. Don't hold a Worker handle across a service-worker stop. Use an extension page for `chrome.*` calls.
4. Never `{ timeout: N }` on a single action just to be fast; let the test timeout bound it.
5. To hunt a flake: run N full suites concurrently with distinct `--output` dirs and `--trace retain-on-failure`.

See [ticket 48](notes-48.md) for the controlled Today → Expedition menu regression and the follow-up stress runs.
