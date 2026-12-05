# Notes from ticket 03 (page content and search)

## Data for the next tickets

- **08 engagement** — `Visit.scrollDepth` is the maximum fraction of the scrollable document reached, from 0 to 1. The recorder emits a Visit update when it rises. Look up Highlights by `visitId` in Dexie. New Highlights also carry `canonicalUrl`. The script skips text and Highlights when the top-level document contains a password field. The Visit can still exist for ticket 08 to handle.
- **09 segmentation** — Search Visits have `transition: 'search'` and `parentVisitId: null`, including searches opened in another tab. Find the Query by the indexed `visitId`. Its `at` equals the Visit's `startedAt`. The recorder commits the Visit and Query together before emitting the created event. The engine values are `google`, `bing`, `duckduckgo`, `kagi`, `youtube`, and `wikipedia`.
- **12 enrichment** — Use `Visit.canonicalUrl` to load the Page. A Highlight can create a Page before Readability runs. An empty `Page.text` means there is no extracted text available. `Page.textHash` is SHA-256 of the stored text. The 12,000 UTF-8 byte cap approximates 3,000 tokens. `Page.sourceHash` fingerprints the input DOM so repeat Visits can skip parsing it. DOM changes can cause Readability to run again. If the output hash still matches, capture preserves enrichment fields. Changed output clears those fields for new enrichment.
- Dexie v2 adds indexes for Queries by Visit and Highlights by canonical URL. Optional link fields preserve the ability to read records created with v1.

## Chromium and privacy details

- `page-content.content.ts` runs about two seconds after load and reschedules on SPA URL changes and BFCache restoration. `chrome.runtime.MessageSender.url` can retain the original URL after `pushState`. The script supplies its live URL. The adapter checks the sender origin and active top frame. The recorder checks its current Visit and Chromium document ID before accepting the message. It also checks the Visit ID before accepting the second half of extraction.
- Readability parses a clone and only plain text is stored. SHA-256 uses a bundled implementation that also works on HTTP documents. Only the DOM fingerprint goes to the background in the first message.
- Selections use a 250 ms delay and at least three word-like segments. Copies with available text are captured at any length. Clipboard writes without an exposed browser copy event are outside this path.
- The canonicalizer strips session parameters, including the private-session token from Kagi canonical URLs. Original URLs in `Visit.url` can still contain session parameters. Treat them accordingly when adding exports or model inputs. [Kagi session links](https://help.kagi.com/kagi/privacy/private-browser-sessions.html)

## E2E

- `readCapture('pages' | 'queries' | 'highlights' | 'visits')` reads the corresponding store through the existing onboarding tab. `readVisits()` still works. The search test uses Playwright route fulfillment to provide fixture HTML for real engine URLs without contacting the engines.
- The final run passed typecheck, unit tests, both builds, and 21 Chromium tests after merging ticket 05.
