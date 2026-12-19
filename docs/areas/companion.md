# Companion

- **Adding a verb:** add its request/response schemas to `messages.ts`, then add a handler to `defaultHandlers` in `packages/companion/src/handle.ts` (typecheck fails until you do). From the extension call `getCompanionClient().request('<verb>', payload)` (`src/companion/background.ts`, background only). Handlers get `ctx` (`env`, `secrets`, `log`); never log secrets or page text, and never return a secret in a message.
- stdout of the companion is **frames only**; diagnostics go through `ctx.log` (stderr plus `~/.trailmap/companion.log`).
- Environment knobs: `TRAILMAP_COMPANION_DATA_DIR` (default `~/.trailmap`), `TRAILMAP_SECRET_STORE=file|keychain` (default keychain on macOS). Later tickets read mock-server URLs from `TRAILMAP_*` variables via `ctx.env`.
- The status the side panel shows is mirrored by the background into `chrome.storage.session` (`src/companion/status.ts`).
- Details and gotchas: `docs/notes/notes-05.md`.
