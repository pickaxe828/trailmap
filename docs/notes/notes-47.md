# Ticket 47: Finish setup is a primary button

- AGENTS.md "Action affordances": a flow's main call to action (Finish setup, Continue, a banner's single action like Fix connection) is a `Button` even when it loads another page; links are for moving between places.
- Onboarding uses `Button` primary/secondary at `sm`; Finish setup calls `window.location.assign(JOURNAL_PATH)`. Open Settings is a Link in the TrailmapShell `actions` slot.
- Astryx `Button` with `href` renders role `link` with `data-variant`; E2E asserts the variant via `data-variant`.
- Sweep restored Fix connection (CompanionStatus) and Choose another provider (AiNotesStatus) to secondary sm Buttons.
- Run `PROOF_DIR=... bun run e2e` dumps every proof image; keep only the relevant ones.
