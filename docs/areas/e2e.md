# E2E

`bun run e2e` runs Playwright (`e2e/*.e2e.ts`, config in `e2e/playwright.config.ts`).

- Import `test` and `expect` from `e2e/fixtures.ts`, not from `@playwright/test`. Its `context` fixture launches Playwright's Chromium (`channel: 'chromium'`, headless) in a **persistent context** with `packages/extension/.output/chrome-mv3` loaded.
- Fixtures: `extensionId` (read from the service worker URL), `openExtensionPage('sidepanel.html')` (opens `chrome-extension://<id>/<path>` in a tab) and `fixtureUrl('learn.test', '/article.html')`.
- **Fake hostnames.** Chromium runs with `--host-resolver-rules=MAP *.test 127.0.0.1`, and a Bun process (`e2e/fixture-server.ts`, started by Playwright's `webServer`) serves `e2e/site/` on port 4173. So fixture pages live at `http://learn.test:4173/...`, never on `localhost`, because the privacy deny-list will hide localhost. Add pages by dropping HTML into `e2e/site/`.
- **Companion in E2E.** `test.use({ companionInstalled: true })` installs the real compiled companion (`bun run build:companion` first) into the test's profile folder; `installCompanion()` does it mid-test; override the `companionEnv` fixture to point the companion at mock servers. Every test already gets its own profile (`userDataDir`) and companion data dir, and the real Keychain is never touched. See `e2e/companion.e2e.ts`.
- You cannot open the real side panel UI headless; test it by opening `sidepanel.html` as a normal tab.
- Playwright runs under Node (via `bunx playwright`); only the fixture server runs under Bun. Test files must not use Bun-only APIs.
- **Wait on state, not time.** Use readiness signals (`readCapture`, `aiModeScreened()`, `seedCapture` waits for stores); no sleeps, private short timeouts, or worker handles held across a restart. Details and how to hunt a flake: `docs/notes/notes-35.md`.
- **Real MiniLM.** The default suite uses the fake Embedder. `TRAILMAP_REAL_MINILM=1 bun run e2e --grep MiniLM` opts into the real-model smoke test, which downloads the model, skips offline and is disabled in CI.
