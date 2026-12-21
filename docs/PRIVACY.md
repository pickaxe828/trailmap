Trailmap privacy policy

Trailmap keeps what it records on your computer. It has no Trailmap servers, no accounts, no analytics, no advertising and no tracking. The developer never receives your data.

WHAT TRAILMAP RECORDS

- The pages you visit: address, title, time, the page you came from and how long you were active on it.
- The text of pages it reads, so it can build trails, notes and a concept graph. This includes PDFs you open, Hacker News threads, the title and description of YouTube videos and, only if you turn them on, Reddit threads and AI chat answers.
- Your search queries and Google AI Mode questions.
- Your own highlights, stars and My notes.

All of this is stored in the browser's storage for the extension, on your computer. Trailmap skips mail, banking, payment, chat and social sites by default, never reads pages with password fields, and lets you pause recording, skip any site, forget any page or delete everything.

Visits, Expeditions and Concepts are local views of these records and the information derived from them.

WHEN DATA LEAVES YOUR COMPUTER

1. AI notes (optional). If you connect a model provider in Trailmap's local companion program, Trailmap sends the text needed for each task (page text, your notes, concepts) to the provider you chose: OpenAI (Sign in with ChatGPT), Anthropic (your API key), OpenRouter (your API key), the Gemini API (your Google AI Studio key), Gemini platform (Vertex AI) (Sign in with Google Cloud or your Vertex AI API key), OpenCode (your API key) or Ollama running on your own computer. You can pick a different provider for page extraction and for notes. OpenRouter requests send `data_collection: "deny"` to ask OpenRouter to route only to upstream providers that it lists as not storing or training on prompts; this is a request, not a guarantee, and it is not zero data retention (`zdr`, which is a stricter OpenRouter setting that Trailmap does not force). A free-tier Gemini API key's prompts may be used by Google to improve its products and read by human reviewers, so use a key whose project has billing set up. Under Google Cloud's terms for Gemini platform (Vertex AI), Google does not use prompts or outputs to train its models; short-term operational caching and abuse-monitoring logs may still apply under Google Cloud's terms, and requests use Vertex's global location without single-region residency pinning. OpenCode requests use its paid models only, and the hosting provider's retention terms apply. Trailmap does not offer Sign in with Claude: Claude subscription sign-ins are licensed only for Anthropic's own apps. Every request is listed in Settings, Sent to model. The provider's own privacy policy applies to what it receives. With no provider connected, nothing is sent.
   If “Learn from my corrections” is on, Trailmap can send your Expedition label changes, merge decisions and previous preferences to learn what counts as Learning and which Expeditions belong together. It can also check recent Expeditions for suggested label changes. These requests may include titles, driving questions, sites, activity counts, whether you took notes or followed up, or the time gap, shared Concept count and suggestion status of an Expedition pair. They do not include Page, Highlight or My notes text.
2. The embedding model. The first time it is needed, Trailmap downloads the MiniLM model files from Hugging Face. Only the download request is sent, never your data.
3. Pages you are already viewing. To read a PDF or a YouTube video's description, Trailmap requests the same address again from the site you are on. In Firefox it may also request that site's icon.

Exports to an Obsidian vault are written to a folder on your computer by the companion.

THE COMPANION

The companion is a program that runs on your computer. It keeps provider credentials — ChatGPT OAuth tokens, API keys, and (when you use Sign in with Google Cloud) your Google OAuth tokens, Google account email and chosen Google Cloud project ID — in the macOS Keychain (or a file in ~/.trailmap on other systems), never in the browser. Settings receives only account status (including the email and project ID for display), never tokens or keys. Its log (~/.trailmap/companion.log) never contains tokens, keys, account emails or page text.

CHANGES

This policy is published with the source code and updated with each release.
