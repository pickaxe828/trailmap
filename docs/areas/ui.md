# UI

Read this before writing or changing any extension page. `bun run lint` enforces the mechanical rules (no inline `style`, raw `<div>`/`<span>`, hex colours, pixel values, extra stylesheets, remote assets, or ghost navigation); the rules below need judgement and are checked in review.

- **UI:** Astryx components first. Use Tailwind v4 utilities (mapped to Astryx tokens by `tailwind-theme.css`) for anything the components' props do not cover. **No hand-written CSS files, no inline `style`, no hard-coded colours or pixel values.** The one CSS file, `src/ui/globals.css`, only declares the layer order and imports; its `@layer` line must stay above the Tailwind imports. Start new pages with `bun run astryx build "<what the page is for>"`.
- **App shell:** Use `src/ui/TrailmapShell.tsx` on every full-tab page. Supply the page title, description and actions to the shell; it owns the top bar and page background. The side panel uses the compact `TrailmapNavigation` header.
- **Action affordances:** Use the `astryx` CLI to pick components. Use text-styled commands only in a visibly bounded toolbar or button group, or as labeled icon buttons; never set them inline beside prose or alone among plain items. Navigation uses visibly distinct Astryx links (accent colour and/or underline), never `ghost`. Links are for moving between places. The main call to action of a flow, form, dialog or banner (Finish setup, Continue, Save and go back, Fix connection) is a `primary` (or, for a banner's single action, `secondary`) `Button` even when it loads another page (`Button href` or `window.location.assign`); never a link. Commands use `secondary` (or `primary`) at size `sm`; destructive commands use `destructive` or a specific labeled icon button (e.g. `aria-label="Remove rawcdn.githack.com"`).
- **Renderer exceptions:** React Flow needs its bundled base stylesheet and numeric SVG/ELK geometry; keep that geometry in named constants at the Trail renderer. Sigma needs its hidden DOM/canvas probe to convert Astryx theme colors to hex. react-joyride positions its backdrop, spotlight and floating box with inline styles and numeric options (z-index, spotlight padding and radius, scroll offset, outline width); keep those numbers in the named constants at the top of `onboarding/useTour.tsx` and pass only Astryx tokens (`var(--color-overlay)`, `var(--color-accent)`) as colours. None of these exceptions applies to ordinary UI.

## Astryx

The block below was written by `astryx init`, run from `packages/extension` (where Astryx is installed), and copied here. After an Astryx upgrade, run `bun run astryx init --agent codex`, copy the refreshed block from the `packages/extension/AGENTS.md` it writes into this file, and delete that file. Where the generic block disagrees with this repo, the repo wins: run its commands as `bun run astryx <cmd>` from the repo root, and this repo does use Tailwind v4 utilities (mapped to Astryx tokens), despite the block's StyleX/Tailwind line.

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
