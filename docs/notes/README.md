# Implementation notes

Notes written while building Trailmap. They record why the code is the way it is: library quirks, harness details, live-site checks and decisions a ticket did not cover. The area docs in `docs/areas/` link to the ones that matter for each area.

| Path | What it is |
|---|---|
| `notes-NN.md` | What the agent implementing ticket NN learned. `TICKETS.md` maps ticket numbers to GitHub issues. |
| `research/` | Library and API notes gathered before implementation (Native Messaging, OpenAI Responses SSE, React Flow + ELK, Sigma, transformers.js, structured output). |
| `review/` | Architecture, spec and standards reviews. Findings describe the code at the reviewed commit; most were fixed afterwards. |
| `IMPLEMENTER.md` | The procedure an implementer agent follows for one ticket. |
| `REVIEWER.md` | The procedure a reviewer agent follows for one ticket PR. |

## Ticket flow

An implementer (`IMPLEMENTER.md`) opens the ticket PR. Once CI is green, the orchestrator starts a reviewer (`REVIEWER.md`) and merges only after the hard violations and spec gaps are fixed, by the implementer or, if small, by the orchestrator. Judgement calls are the orchestrator's decision.

## Adding a note

Write `notes-<NN>.md` for the ticket and commit it in that ticket's PR. Keep it to what a later reader could not get from the code or the PR.

**The repository is public.** Never put any of these in a note:

- personal browsing, signed-in page captures, or screenshots;
- tokens, keys, or account details;
- absolute home-folder paths.

## What is not here

Screenshots and other proof (`proof/NN/`), raw signed-in page captures, and user reports stay in a local `../trailmap-notes/` folder beside the repository. When a note mentions `proof/NN/`, it means that local folder.
