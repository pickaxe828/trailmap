# Ticket map (pickaxe828/trailmap)

Epics: M0 #1 · M0.5 #2 · M1 #3 · M2 #4 · M3 #5 · M4 #6 · Backlog #29

| Ticket | Issue | Title | Blocked by |
|---|---|---|---|
| 01 | #7 | Scaffold the Bun workspace, CI and E2E harness | — |
| 02 | #8 | Record navigation lineage as Visits | 01 |
| 03 | #9 | Capture page text, highlights and search queries | 02 |
| 04 | #10 | Show a day's raw trail as a graph | 03 |
| 05 | #11 | Companion: Native Messaging handshake and installer | 01 |
| 06 | #12 | Sign in with ChatGPT through the companion | 05 |
| 07 | #13 | Structured model calls on the ChatGPT plan | 06 |
| 08 | #14 | Engagement scoring and privacy filters | 03 |
| 09 | #15 | Local embeddings and live segmentation into expeditions | 03 |
| 10 | #16 | Live trail in the side panel, with corrections | 08, 09 |
| 11 | #17 | Model providers: Anthropic key, Ollama, per-task models | 07 |
| 12 | #18 | Durable job queue and per-page enrichment | 07, 08, 09 |
| 13 | #19 | Expedition wrap-up: titles, questions, field notes | 12 |
| 14 | #20 | Expedition page and Journal | 04, 10, 13 |
| 15 | #21 | Obsidian sync and exports | 05, 13 |
| 16 | #22 | Onboarding, settings and attention banners | 08, 11, 15 |
| 17 | #23 | Concept resolution with evidence | 12 |
| 18 | #24 | Atlas: the concept map | 17 |
| 19 | #25 | Threads: research across several sittings | 13, 14, 17 |
| 20 | #26 | Picking up where you left off | 15, 18, 19 |
| 21 | #27 | Search across pages, concepts and notes; `tm` omnibox | 14, 17 |
| 22 | #28 | Import recent browsing history | 09, 16 |

## UAT round 1 (epic #55)

| Ticket | Issue | Title | Blocked by |
|---|---|---|---|
| 23 | #56 | Close expeditions automatically on their own inactivity | — |
| 24 | #57 | Capture Google AI Mode conversations (not AI Overviews) | — |
| 25 | #58 | My notes beside field notes, feeding concepts, Atlas and threads (+ faded look for un-noted items) | 23 |
| 26 | #59 | Journal suggestions: one-click merge and dismiss | — |
| 27 | #62 | Readable titles for symbol topics, and IPA glyph rendering | — |
| 28 | #63 | Thread matching misses clearly related expeditions | 25 (richer description) helps, not required |

Note: #59 was widened on 2026-11-27 to "Journal: organise by selection and drag-and-drop, inline suggestions, Learning / Not learning".
| 29 | #65 | Surface failing model jobs (Diagnostics, log outcomes, banner) | — |
| 30 | #66 | UI polish: distinguishable actions, Settings top-right, long-title overflow | 26 (#59) |
| 31 | #67 | Default to lighter ChatGPT models per task | — |
| 32 | #70 | Companion installer: detect Helium | — |
| 33 | #71 | Journal undo that survives reloads | — |
| 34 | #72 | Opt-in capture of Gemini / ChatGPT / Claude conversations | 24 (#57) |
| 35 | #73 | Deflake the Atlas E2E fixture setup | — |
| 36 | #74 | Validate Google AI Mode capture against the real page | blocked on user's saved page |

| 44 | #85 | Journal suggestion row: readable title, compact actions | — |

| 45 | #87 | One app shell: persistent top bar, one background | — |

| 46 | #88 | Atlas shows what I learned, not every concept I glimpsed | 25 (#58) |

| 47 | #89 | Onboarding: Finish setup is a primary button, not a text link | 45 (#87) |
| 48 | #99 | E2E: intermittent 'ignoring a site' menu failure | 35 (#73) |
| 49 | #108 | Side panel: write notes on the page you're reading | — |
| 50 | #110 | YouTube: defer transcripts, keep title and description | — |
| 51 | #111 | Journal cards: hover looks nested; 'Mark as learning' twice | — |
| 52 | #115 | New Reddit: live threads capture no comments, plus 'Read more' | — |
| 53 | #118 | Publish extension and companion builds in GitHub Releases | — |
| 54 | #121 | Sign with Mozilla and submit each release to addons.mozilla.org | — |
| 55 | #124 | Journal: group Expeditions into date sections | — |
| 56 | #127 | Sendable sources: one privacy module per source kind | — |
| 57 | #128 | Guarded model call | 56 (#127) |
| 58 | #129 | Forget rules per feature | — |
| 59 | #130 | Source kind (+ page notes count as engagement) | — |
| 60 | #131 | Extension-page message admission | — |
| 61 | #134 | Deflake side panel indentation test | — |
| 66 | #145 | Rename pages to Visits · Expeditions · Concepts (UI, code, data) | after 61 (#134); before 62 (#138) and 65 (#144) |
| 67 | #147 | Unify notes: one My notes per Expedition (migrate stop notes) | after 66 (#145); before 62 (#138) |
| 62 | #138 | Journal: Not learning subsection per date section | — |
| 63 | #140 | Learning preferences | epic #126 |
| 64 | #141 | Merging preferences | 63 (#140) |
| 65 | #144 | Onboarding tours (react-joyride, example content) | 62 (#138); before 63 (#140) |

## API-key model providers (epic #155)

| Ticket | Issue | Title | Blocked by |
|---|---|---|---|
| 68 | #156 | Research note: OpenRouter, Gemini API and OpenCode endpoints | — |
| 69 | #157 | Keyed providers: provider IDs, key verbs and companion capability flag | — |
| 70 | #158 | Companion: one OpenAI-compatible provider for the three | 68 (#156), 69 (#157) |
| 71 | #159 | Settings and onboarding: keys and models | 69 (#157) |
| 72 | #160 | E2E: Page enrichment through an API-key provider | 70 (#158), 71 (#159) |
| 73 | #164 | Gemini platform (Vertex AI) provider with Sign in with Google Cloud | PR #161 |

## M4 rest (epic #29)

| Ticket | Issue | Title | Blocked by |
|---|---|---|---|
| 37 | #75 | Firefox build (Firefox and Zen) | 32 (#70, same installer file) |
| 38 | #76 | YouTube transcripts | — |
| 39 | #77 | PDFs with pdf.js | — |
| 40 | #78 | Reddit and HN thread extractors | — |
| 41 | #79 | Weekly digest in the Journal | 25 (#58) helps |
| 42 | #80 | Ask: answers from your own pages | — |
| 43 | #81 | Spaced-repetition review of concepts | 25 (#58) |

## Queue (set 2026-11-27, updated after resume)
Landed: #66, #67, #70, #75 Firefox (#86, verified by the user in Zen), #87 app shell (#90), #89 Finish setup button (#91), #85 Journal cards (#92), #58 My notes (#93), #88 Atlas learned (#94), #63 thread matching (#95), #62 readable titles (#96), #71 durable undo (#97), #73 deflake (#98), #72 chat capture (#100; real-site selectors await the user's check), #76 YouTube (#101; live check pending), #77 PDFs (#102; Zen check pending), #78 forum threads (#103; live check pending), #80 Ask (#104), #79 weekly digest (#105), #81 concept review (#106), #99 deflake (#107; Actions menu now survives a Visit moving into an Expedition).
#108 side panel page notes (#109), #74 AI Mode real page (#112; live re-check of both entry controls pending), #111 Journal card polish (#113).
#110 YouTube without transcripts (#114). #115 live new Reddit comments (#116), found by the 2026-11-28 live probe. integration -> main merged (#117). #118 automatic releases (#119, to main via #120); v0.1.0 published 2026-11-29 and verified. #121 Mozilla signing + store submission (#122, to main via #123); v0.1.1 published 2026-11-29: signed 0.1.1.1 .xpi attached and checksummed, privacy policy set, 0.1.1 submitted to AMO for review. #62 ≣ title accepted by the user as an edge case. #124 Journal date sections (#125). #127 sendable sources (#132). #128 guarded model call (#133). #129 Forget rules (#135). #130 source kind + page-note engagement (#136). #131 message admission (#137); epic #126 closed. GLOSSARY.md (#143). #134 deflake (#146). #145 naming pass (#148). #147 unify My notes (#149, Sonnet after Codex limit). #138 Non-learning subsection (#150, Sonnet). #144 onboarding tours (#151; plain "you" copy, example concept map). #140 Learning preferences (#152). #141 Merging preferences (#153); epic #139 closed.
