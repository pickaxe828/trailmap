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
| `scripts/lint/` | `bun run lint`: the mechanical repo rules (UI, versions, Bun only, frozen Dexie versions). Each rule's message says what to do; `rules.ts` documents the `lint-allow` escape. |
| `docs/areas/` | What to know before changing one area of the code. The table under **Areas** says which file. |
| `docs/notes/` | Per-ticket implementation notes (`notes-NN.md`), library research, architecture reviews and the implementer procedure. Read the notes an area doc points to; add your own in the ticket's PR. See its `README.md`. |

## Scripts (run from the repo root)

| Command | What it does |
|---|---|
| `bun install` | Install everything (one lockfile, Bun workspaces). |
| `bun run lint` | The mechanical repo rules (`scripts/lint/`). After adding a Dexie `version(n + 1)`, run `bun run lint --record-db-versions`. |
| `bun run typecheck` | `tsc --noEmit` in every package, `e2e/` and `scripts/`. |
| `bun run test` | Runs `bun test` in every package (unit tests; `fake-indexeddb` for the database). |
| `bun run build` | Builds the unpacked extension to `packages/extension/.output/chrome-mv3`. |
| `bun run build:companion` | Compiles the companion to `packages/companion/dist/trailmap-companion`. |
| `bun run e2e` | Playwright E2E, headless. **Needs `bun run build` first**: it loads the built extension. |
| `bun run dev` | WXT dev server with hot reload (opens a browser; tests do not use it). |
| `bun run astryx <cmd>` | The Astryx CLI at the project's pinned version. Astryx is a dependency of `packages/extension`, so the CLI must run from there; this script does the `cd`. |

Before you finish a ticket run all of: `bun run lint && bun run typecheck && bun run test && bun run build && bun run build:companion && bun run e2e`.

## Conventions

- **Bun only.** `bun`, `bunx`, `bun test`; dependency versions pinned exactly. `bun run lint` rejects other package managers and version ranges.
- **UI:** read [docs/areas/ui.md](docs/areas/ui.md) before writing or changing a page. Astryx components first, Tailwind v4 utilities (mapped to Astryx tokens) for the rest; start new pages with `bun run astryx build "<what the page is for>"`.
- **No remote requests from extension pages.** The theme's Google Fonts import is stubbed out in `wxt.config.ts`; do not add CDNs, remote fonts or analytics. **Exception:** the offscreen Embedder can fetch MiniLM model assets on a cold cache. Input text stays local. `TRAILMAP_REAL_MINILM=1 bun run e2e --grep MiniLM` opts into the real-model smoke test, which skips offline and is disabled in CI; the default E2E suite uses the fake Embedder.
- **Domain vocabulary** comes from PLAN.md §3: Visit, Page, Query, Expedition, Thread, Concept, Edge, Highlight, Note; plus field notes, loose ends, living note, Visits page, Expeditions page, Concepts page, My notes, Page summary, companion. Use these words in code, test names and UI copy.
- **Native Messaging schemas live in `@trailmap/shared`.** Anything that crosses the extension/companion boundary is a Zod schema there, validated on receipt. The companion has a short fixed command set; never add "fetch a URL" or "read a file" messages.
- **Database:** `packages/extension/src/db/db.ts`. Add a schema change as `version(n + 1)`, then record it with `bun run lint --record-db-versions`. Unit tests get `fake-indexeddb` from the test preload in `packages/extension/bunfig.toml` and use a unique database name per test.
- **New derived data joins Forget:** anything stored from a Page, Visit or note is deleted or re-derived when its source is forgotten. See [docs/areas/forget.md](docs/areas/forget.md).
- **Model inputs go through the privacy source reads** in `packages/extension/src/privacy/`. See [docs/areas/model-sources.md](docs/areas/model-sources.md).
- **Tests:** build test-first (red, then green). Keep tests deterministic: fake the clock, the embedder and the LLM behind interfaces; point the companion at `Bun.serve` mocks; never call real OpenAI or Anthropic endpoints, or download anything, in tests.
- **Privacy is a feature.** Never log tokens, keys or page text. Never commit secrets, private keys or `.env` files.
- **Commits:** small Conventional Commits.

## Areas

Before changing an area, read its doc. Each one links the `docs/notes/` files that hold the history. Code paths are under `packages/extension/src/` unless shown otherwise.

| Changing | Code | Read first |
|---|---|---|
| Any page UI | `entrypoints/`, `ui/` | [ui.md](docs/areas/ui.md) |
| A request from an extension page to the background | `page-messages/` | [page-messages.md](docs/areas/page-messages.md) |
| Capture: Visits, Google AI Mode, YouTube, PDFs, forum threads | `capture/` | [capture.md](docs/areas/capture.md) |
| Corrections, Forget, Expeditions undo | `corrections/`, `expeditions/recent.ts` | [forget.md](docs/areas/forget.md) |
| My notes and the side panel editor | `notes/`, `entrypoints/sidepanel/ThisPage.tsx` | [notes.md](docs/areas/notes.md) |
| Model inputs and provenance | `privacy/`, `llm/guarded-model-call.ts` | [model-sources.md](docs/areas/model-sources.md) |
| Wrap-up, field notes, organising preferences, Thread matching | `wrapup/`, `learning-preferences/`, `threads/` | [expeditions.md](docs/areas/expeditions.md) |
| Concepts and Concept review | `concepts/`, `review/` | [concepts.md](docs/areas/concepts.md) |
| Ask and the weekly digest | `ask/`, `digest/` | [ask-and-digest.md](docs/areas/ask-and-digest.md) |
| Onboarding tours | `onboarding/` | [onboarding.md](docs/areas/onboarding.md) |
| E2E tests | `e2e/` | [e2e.md](docs/areas/e2e.md) |
| The companion | `packages/companion/` | [companion.md](docs/areas/companion.md) |
| CI, releases, Mozilla | `.github/` | [release.md](docs/areas/release.md) |

## Extension identity

The manifest `key` pins the extension ID, so it is the same on every machine and every build:

```
boahmdajmiicaicaopfgkcdaahidmalm
```

Only the **public** key is committed (`packages/extension/extension-key.ts`). The private key was generated once and kept **outside the repo** at `~/.trailmap/extension-key.pem` on the maintainer's machine. It is only needed to pack a `.crx`, never to load the extension unpacked. A unit test re-derives the ID from the public key. The companion's Native Messaging manifest uses `chrome-extension://boahmdajmiicaicaopfgkcdaahidmalm/` as its `allowed_origins`.
