# Coding standards

Read at review time, against a diff, and by implementers before they write. `bun run lint` already enforces the mechanical rules in `scripts/lint/rules.ts` (inline style, raw elements, hex and pixel values, stylesheets, ghost navigation, remote asset URLs in page markup, exact versions, Bun only, frozen Dexie versions), so skip those. Lint does not see a `fetch` or other runtime request to a remote host: check those against the no-remote-requests rule in `AGENTS.md`. A `lint-allow` comment works only in the renderer exception files; its reason must hold.

## Area rules

For every area the diff touches, the rules in its `docs/areas/*.md` apply; the **Areas** table in `AGENTS.md` maps code paths to docs. Cite the area doc and rule in each finding.

## Cross-cutting rules

1. **Action affordances** (UI diffs). Apply `docs/areas/ui.md` as written: the main call to action of a flow, form, dialog or banner is a `primary` Button; links only move between places; text-styled commands sit only in a bounded toolbar or button group. Check every new or changed control.
2. **One voice per control.** A control's label is not repeated by the text beside it, and hover, focus and selected states come from the Astryx component, not from added classes. Both were user-reported defects.
3. **Vocabulary.** Code, test names and UI copy use the terms in `GLOSSARY.md`, which supersedes the older term list in `docs/PLAN.md` §3 (for example, there is no per-page Note: My notes belong to the Expedition). A term a glossary entry lists under _Avoid_ is a finding.
4. **Forget coverage.** Any new table, field or stored value derived from a Visit, Page or note is registered in `FORGET_RULES` with a test in its feature folder (`docs/areas/forget.md`). Missing coverage is a hard violation.
5. **Model inputs.** Text sent to a model is read through the privacy source reads and dispatched through the guarded model call (`docs/areas/model-sources.md`). A model call that reads Dexie directly is a hard violation.
6. **Boundaries.** Messages crossing the companion boundary are Zod schemas in `@trailmap/shared`, validated on receipt; no companion verb fetches a URL or reads a file. Page requests carry a sender policy in `page-messages/routes.ts`. In capture, only `chrome-events.ts` calls `chrome.*`.
7. **Tests prove behaviour.** Each behaviour the ticket adds has a test that fails without it. Tests are deterministic (faked clock, embedder and LLM); E2E waits on state, never on time. A test reported as "flaky, passed on rerun" is a finding for that PR, not a note.
8. **Privacy.** No logging of tokens, keys or page text. The repo is public: committed notes contain no personal browsing, signed-in captures or home-folder paths.
9. **Scope.** Changes the ticket did not ask for are findings, unless the PR body explains why they were needed.
10. **Knowledge lands in the right file.** A non-obvious decision is recorded in `docs/notes/notes-NN.md`; guidance for a whole area goes in its `docs/areas/*.md`. `AGENTS.md` holds only cross-cutting rules and pointers, so a new feature section there is a finding.
