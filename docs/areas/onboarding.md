# Onboarding tours

`packages/extension/src/onboarding/`: one short react-joyride tour per page (side panel, Expeditions, Expedition, Concepts, Thread), shown the first time the page opens. `react-joyride` is pinned to 3.2.0.

- `tours.ts` holds the copy and each step's `data-tour` target. Introduce the relevant `GLOSSARY.md` terms in one or two short sentences addressed directly to the reader. Use the page names Visits, Expeditions and Concepts.
- `useTour(id, { ready, empty })` is the one hook a page calls. It starts the tour once, keeps the steps whose target is visible, and returns `element` (render once) and `examples` (true while an `empty` page's tour runs). Steps are drawn by `TourTooltip` (Astryx), not joyride's own box.
- Progress is `trailmap.tours` in `chrome.storage.local` (`progress.ts`): seen tours plus `skipAll`. The "?" button (`TourHelpButton`, in both headers) restarts the page's tour through `registry.ts`; Settings → Tours resets everything.
- **Example content** (`examples.ts`, `ExampleExpeditions`, `ExampleConcepts`) is in memory only, labelled Example, and uses `example:` ids. Examples have no navigation, actions or drag; the Concepts example uses the real Sigma renderer in static mode, with a list for screen readers. Never give examples database types, `db/` imports or write paths.
- New page with a tour: add its id to `TOUR_IDS`, its steps to `tourSteps`, `data-tour` attributes on the elements, and call `useTour`.
- E2E: `e2e/fixtures.ts` marks every tour seen unless a spec says `test.use({ toursEnabled: true })`. `html[data-tour-decision]` says the tour decided whether to show (use it instead of a timer). Details: `docs/notes/notes-65.md`.
