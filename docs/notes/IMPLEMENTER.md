# Trailmap: how to implement a ticket

You are an implementer agent on **Trailmap**, a Chromium MV3 extension plus a local companion program.

- Repo: `pickaxe828/trailmap` (**public**: everything you commit, including notes, is world-readable). Work in the maintainer's checkout of it; your shell may start in another folder, so `cd` to the repository root first. Only one implementer works in this checkout at a time, so it's yours for the whole ticket.
- Spec: `docs/PLAN.md` in the repo. The domain vocabulary is in §3 (Visit, Page, Query, Expedition, Thread, Concept, Edge, Highlight, Note, field notes, loose ends, living note, Visits page, Expeditions page, Concepts page, My notes, companion). Use these words in code and test names.
- Tickets are GitHub issues labelled `ready-for-agent`. Each one is a sub-issue of a milestone epic.
- Area docs and notes: before you start, find the code your ticket touches in the **Areas** table of `AGENTS.md`, read each matching `docs/areas/*.md`, and the `docs/notes/notes-NN.md` files those docs link. Read the files in `docs/notes/research/` that match your ticket (library and API notes). Leave other notes unread unless you hit a problem they name. `docs/notes/TICKETS.md` maps ticket numbers to issues. `docs/notes/README.md` says what belongs there and what stays local.

## Procedure

1. **Base your branch on the integration branch.**
   - `cd` to the repository root.
   - `git status` must be clean. If it isn't, stop and report it; never discard someone else's changes.
   - `git fetch origin`
   - `git switch -C ticket/<NN>-<short-slug> origin/integration`
   - Confirm with `git log -1 origin/integration` that you are at its tip.
   - Never commit to `main` or `integration` directly.
2. **Read your ticket:** `gh issue view <N> --repo pickaxe828/trailmap`. Then read the PLAN.md sections it points to, `AGENTS.md` and `CODING_STANDARDS.md` at the repo root, and the code it touches. The reviewer checks your PR against `CODING_STANDARDS.md`.
3. **Build it test-first.** Use the `tdd` skill: Claude agents call the Skill tool with `tdd`; Codex and other agents read `~/.agents/skills/tdd/SKILL.md` (and its `tests.md`, `mocking.md`). The ticket's **Test seams** section was already agreed with the user, so don't stop to ask them to confirm. Treat the seams as approved and proceed. You may add seams only when the ticket's behaviour can't be verified without them.
4. **UI work:** before writing or changing any UI, read `docs/areas/ui.md` and load the `astryx` skill (Skill tool, or read `~/.agents/skills/astryx/SKILL.md`). The `astryx` CLI (`bun run astryx <cmd>` from the repo root) answers component and token questions. `bun run lint` checks the mechanical UI rules.
5. **Anthropic API code:** Claude agents call the Skill tool with `claude-api` before writing it; everyone reads `docs/notes/research/anthropic-ollama-structured.md`.
6. **Before you finish, run every check** and fix any failure: the command at the end of the Scripts section of `AGENTS.md` (lint, typecheck, unit tests, builds, E2E). E2E is Playwright driving Chromium with the built extension. It must pass headless.
7. **Commit** in small Conventional Commits. Never commit secrets, private keys or `.env` files.
8. **Catch up with integration:**
   - `git fetch origin && git merge origin/integration`
   - Resolve any conflicts, keeping both sides' behaviour.
   - Re-run all checks.
9. **Push and open a PR:**
    - `git push -u origin HEAD`
    - Open the PR against `integration`: `gh pr create --base integration`.
    - Title: `<ticket title> (#<N>)`.
    - Body: use the `pr` skill for the format (Skill tool, or read `~/.agents/skills/pr/SKILL.md`). It must include:
      - `Resolves #<N>`;
      - a short summary;
      - a **Proof** section listing each behaviour you verified, with the command you ran and the observed result;
      - for UI tickets, screenshots saved under `../trailmap-notes/proof/<NN>/` (a local folder beside the repo, never committed) and referenced by path. PR reviewers can't see these, so say so.
    - Do not merge it yourself, and do not wait for or watch CI. The orchestrator handles that.
10. **Leave notes for later agents.** If you hit something non-obvious, write it to `docs/notes/notes-<NN>.md` and commit it in your ticket's PR. Examples: a library quirk, how the E2E harness works, how the companion is wired into E2E, or a decision you made that the ticket didn't cover. The repo is public: no personal browsing, signed-in page captures, screenshots, tokens or absolute home-folder paths.
11. **Final message:** end with exactly one line, `PR <full URL>, head <SHA>, checks and reviews <state>`. Above it, give a few lines on anything the ticket asked for that you could not do, and why.

## Ground rules

- Stay inside your ticket's scope. If you find a bug outside it, note it in your final message instead of fixing it.
- Keep every test deterministic. Fake the clock, the embedder and the LLM behind interfaces. Point the companion at mock HTTP servers (Bun.serve). Never call real OpenAI or Anthropic endpoints or download from the network in tests, except where a ticket explicitly says so.
- Privacy is a feature. Never log tokens, keys or page text to the console.
- If you're blocked by something only the user can do (credentials, 2FA, a permission prompt), stop and say so in your final message. Do not work around it.
