# Ticket 44: Journal suggestion rows and even card grid

- `SuggestionRows.tsx` replaces the Token chips: a `role="group"` row per suggestion (icon, text clamped to 2 lines, secondary `sm` Button with aria-label `Verb: Question subject?`, ghost IconButton `Dismiss: ...`). Astryx has no link/merge glyphs, so small inline SVGs are used (same approach as TrailmapNavigation).
- `OrganiseCard` now wraps `ClickableCard` (variant `transparent`) and the suggestion rows in one Astryx `Card` (padding 0) that fills the grid cell, so every card in a row ends on the same line and the rows live inside the card (buttons can't sit inside the link card).
- Truncated Astryx `Text` duplicates its text into a tooltip node; in E2E use `.first()` with `getByText`.
- The thread page session list is a timeline, not a card grid, so no change there. "Other browsing" uses the same `OrganiseCard`.
- Proof: `proof/44/suggestion-rows-{1280,360}-{light,dark}.png` (from `PROOF_DIR=... bun run e2e journal.e2e.ts`).
