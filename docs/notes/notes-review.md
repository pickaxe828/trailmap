# notes-review: final code-review fixes (branch review-fixes)

- Model-dispatch audit rows (`sentToModel`) now carry every contributing Visit and URL via `privacy/sources.ts` (`modelSources`, `allowsSources`). Pages store `enrichmentSources`, Expeditions store `wrapUpSource`/`notesSource`, and concept evidence stores `enrichmentSources`. Forget treats any of these naming a forgotten Visit or URL as removed. Any new model call must build its provenance with `modelSources`.
- `Visit.url` is canonicalised on write by a Dexie `creating`/`updating` hook, so history import and every other writer drop session tokens. v8 migrates old rows.
- Never edit an old `version(n)`: v7 was the one exception, to make it list the full store set (S9). Dexie treats it identically.
- Token refresh is serialised across browser hosts with `companion/src/file-lock.ts`; `SecretStore.lockChatGptAccount` wraps the whole refresh, and sign-in re-reads the account before saving.
- Late password fields: sub-frame password messages are resolved to the top frame via `webNavigation.getAllFrames` in `chrome-events.ts`; the recorder then hard-deletes earlier Visits for that document via `forgetCascade({quiet:true})`.
- `unreadStops` on Expedition is structured and local-only; never put it into Markdown that a model reads.
- MiniLM download and React Flow/Sigma exceptions are documented in AGENTS.md; `vault.remove` is in PLAN §6.1.
- E2E fixture URLs: Visit.url is now stripped of `fbclid`/`sid`, so specs must compare against the stripped URL.
