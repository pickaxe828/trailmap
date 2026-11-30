import { hasPasswordField, hashText, screenableRoots } from '../capture/extract';
import { chatSurfaceFor } from '../capture/chat-extract';
import { chatSiteOf, sameChatConversation } from '../capture/chat-sites';
import { googleAiModeSurface, isAiModeEntryControl } from '../capture/google-ai-mode';
import { PAGE_CONTENT_MESSAGE, RESCREEN_CHAT_MESSAGE, type PageContent, type PageContentMessage, type PageContentReply } from '../capture/page-messages';
import { isPdfDocument } from '../capture/pdf';
import { googleSearchSurface } from '../capture/search';
import { sourceKind } from '../capture/source-kind';
import { watchAiConversation } from '../capture/watch-ai-mode';
import { WatchClock } from '../capture/watch-video';
import { captureFavicon, isFirefox, openOrClosedShadowRoot } from '../platform/browser';

const EXTRACTION_DELAY_MS = 2_000;
const SCROLL_INTERVAL_MS = 250;
const SELECTION_DELAY_MS = 250;
const WATCH_TICK_MS = 1_000;
const WATCH_REPORT_TICKS = 5;
const words = new Intl.Segmenter(undefined, { granularity: 'word' });

function canonicalLink(): string | undefined {
  const href = document.querySelector('link[rel~="canonical" i][href]')?.getAttribute('href');
  return href?.trim() ? URL.parse(href, document.baseURI)?.href : undefined;
}

function send(content: PageContent): Promise<PageContentReply | undefined> {
  const message: PageContentMessage = { type: PAGE_CONTENT_MESSAGE, pageUrl: location.href, ...content };
  return chrome.runtime.sendMessage(message).catch(() => undefined);
}

/** Google results and chat assistants are metadata-only: only an opted-in typed turn is ever read from them. */
const metadataOnly = () => !!googleSearchSurface(location.href) || !!chatSiteOf(location.href);

/** Read the current watch page after a same-document video change, without cookies or cross-origin redirects. */
async function fetchWatchHtml(url: string): Promise<string> {
  const response = await fetch(url, { mode: 'same-origin', credentials: 'omit' });
  if (!response.ok) throw new Error('request failed');
  return response.text();
}

function selectedText(): string {
  const focused = document.activeElement;
  if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) {
    const { selectionStart, selectionEnd, value } = focused;
    if (selectionStart !== null && selectionEnd !== null) return value.slice(selectionStart, selectionEnd).trim();
  }
  return window.getSelection()?.toString().trim() ?? '';
}

function isHighlight(text: string): boolean {
  let count = 0;
  for (const segment of words.segment(text)) {
    if (segment.isWordLike && ++count === 3) return true;
  }
  return false;
}

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_start',
  allFrames: true,
  main(ctx) {
    const shadowOf = (element: Element) => element.shadowRoot ?? (element.namespaceURI === 'http://www.w3.org/1999/xhtml'
      ? openOrClosedShadowRoot(element as HTMLElement) : null);
    const findPassword = () => hasPasswordField(document, shadowOf);

    function watchPasswordFields(check: () => void, enabled: () => boolean) {
      const watched = new WeakSet<Document | ShadowRoot>();
      const observer = new MutationObserver(rescreen);
      function watch(root: Document | ShadowRoot) {
        if (watched.has(root)) return;
        watched.add(root);
        observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['type'] });
      }
      function rescreen() {
        if (!enabled()) return;
        for (const root of screenableRoots(document, shadowOf)) watch(root);
        check();
      }
      watch(document);
      ctx.addEventListener(document, 'load', rescreen, { capture: true });
      // attachShadow() on an existing host produces no light-DOM mutation.
      ctx.setInterval(rescreen, EXTRACTION_DELAY_MS);
      ctx.onInvalidated(() => observer.disconnect());
      rescreen();
    }

    if (window !== window.top) {
      // A child frame can veto capture, but can never publish metadata or text.
      let detected = false;
      watchPasswordFields(() => {
        if (findPassword()) {
          detected = true;
          void send({ kind: 'screen', hasPassword: true });
        }
      }, () => !detected);
      return;
    }

    let extractionTimer: number | undefined;
    let scrollTimer: number | undefined;
    let selectionTimer: number | undefined;
    let screenTimer: number | undefined;
    let admitted = false;
    let passwordDetected = false;
    let generation = 0;
    let url = location.href.split('#', 1)[0]!;
    // Chromium's viewer exposes the PDF MIME type on the wrapper document, even without a .pdf URL.
    const pdf = isPdfDocument(document) ? true : undefined;
    let classifiedUrl = location.href;
    let kind = sourceKind({ url: classifiedUrl, pdf });
    const initialVideoId = kind.video?.id;
    function currentSource() {
      const currentUrl = location.href;
      if (currentUrl !== classifiedUrl) {
        classifiedUrl = currentUrl;
        kind = sourceKind({ url: currentUrl, pdf });
      }
      return kind;
    }
    let lastSelection = '';
    let maxDepth = 0;
    let reportedDepth = 0;
    let favicon: Promise<string | undefined> | undefined;
    const watchClock = new WatchClock();
    let reportedWatchMs = 0;
    let watchTicks = 0;

    const screen = async (started: number) => {
      if (document.readyState === 'loading' || passwordDetected || generation !== started) return;
      passwordDetected = findPassword();
      const reply = await send({ kind: 'screen', hasPassword: passwordDetected });
      if (generation === started && !passwordDetected) {
        admitted = !!reply;
        if (reply?.aiPending?.length) aiMode.resume(reply.aiPending);
        if (isFirefox && reply?.visitId && !metadataOnly() && isPublic()) {
          favicon ??= captureFavicon(new URL(location.href));
          void favicon.then((icon) => {
            if (icon && generation === started && isPublic()) {
              return send({ kind: 'favicon', visitId: reply.visitId, icon });
            }
          });
        }
      }
    };

    const isPublic = () => {
      if (!passwordDetected && findPassword()) {
        passwordDetected = true;
        admitted = false;
        void send({ kind: 'screen', hasPassword: true });
      }
      return admitted && !passwordDetected;
    };

    // The chat sites' composers are not read at all until the background admits the document, which it does
    // only for a site the user has opted in. The background tells us when that changes (below).
    const aiMode = watchAiConversation(document, chatSurfaceFor(location.href)?.surface ?? googleAiModeSurface, isPublic, send);
    ctx.onInvalidated(() => aiMode.dispose());
    ctx.addEventListener(document, 'click', (event) => {
      if (event.isTrusted && event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
          googleSearchSurface(location.href) === 'search' && isPublic() && isAiModeEntryControl(document, event.target)) {
        void send({ kind: 'ai-enter' });
      }
    }, { capture: true });

    const capture = async (started: number) => {
      if (!document.body) return;
      if (!admitted) await screen(started);
      if (generation !== started || !isPublic() || metadataOnly()) return;
      const sourceHash = hashText(document.documentElement.outerHTML);
      // A PDF's text is read by the background (the viewer's document is not ours to read), so a PDF only says so here.
      const reply = await send({ kind: 'probe', sourceHash, canonicalLink: canonicalLink(), ...(pdf ? { pdf } : {}) });
      if (!reply?.extract || generation !== started || !isPublic()) return;

      // The DOM may have changed while the service worker looked up the Page.
      const latestHash = hashText(document.documentElement.outerHTML);
      const pageUrl = location.href;
      const { extractor } = currentSource();
      if (extractor.context !== 'document') return;
      const result = extractor.read({ document, initialVideoId, fetchWatchHtml });
      // Only wait when the extractor is async; a synchronous read sends in this document turn.
      const text = result instanceof Promise ? await result : result;
      if (generation !== started || !isPublic() || location.href !== pageUrl) return;
      if (text) await send({ kind: 'text', visitId: reply.visitId, ...text, sourceHash: latestHash });
    };

    const reportScroll = () => {
      clearTimeout(scrollTimer);
      scrollTimer = undefined;
      if (maxDepth <= reportedDepth || !isPublic()) return;
      reportedDepth = maxDepth;
      void send({ kind: 'scroll', depth: maxDepth });
    };

    const reportWatch = () => {
      const watchMs = Math.round(watchClock.watchMs);
      if (watchMs <= reportedWatchMs || !isPublic()) return;
      reportedWatchMs = watchMs;
      void send({ kind: 'watch', watchMs });
    };

    const watchVideo = () => {
      const watch = currentSource().video;
      if (!watch || !admitted) return;
      const video = watch.player(document);
      const playing = !!video && !video.paused && !video.ended && video.readyState > 2 && document.visibilityState === 'visible';
      watchClock.tick(Date.now(), playing);
      if (++watchTicks % WATCH_REPORT_TICKS === 0) reportWatch();
    };

    const trackScroll = () => {
      const root = document.scrollingElement;
      if (!root) return;
      const scrollable = root.scrollHeight - root.clientHeight;
      if (scrollable <= 0) return;

      maxDepth = Math.max(maxDepth, Math.min(1, root.scrollTop / scrollable));
      if (maxDepth > reportedDepth && scrollTimer === undefined) {
        scrollTimer = ctx.setTimeout(reportScroll, SCROLL_INTERVAL_MS);
      }
    };

    const schedule = () => {
      clearTimeout(extractionTimer);
      clearTimeout(scrollTimer);
      clearTimeout(selectionTimer);
      clearTimeout(screenTimer);
      scrollTimer = undefined;
      maxDepth = reportedDepth = 0;
      watchClock.reset();
      reportedWatchMs = 0;
      lastSelection = '';
      admitted = passwordDetected = false;
      trackScroll();
      const started = ++generation;
      // Let the browser report the committed navigation (including pushState)
      // and the page render before screening. Extraction retries if necessary.
      screenTimer = ctx.setTimeout(() => {
        void screen(started).then(() => {
          if (generation === started) reportScroll();
        });
      }, 0);
      extractionTimer = ctx.setTimeout(() => void capture(started).catch(() => undefined), EXTRACTION_DELAY_MS);
    };

    if (document.readyState !== 'loading') schedule();
    else ctx.addEventListener(document, 'DOMContentLoaded', schedule, { once: true });

    // Catch login forms inserted after the initial screen without observing or
    // reading form values. Also check synchronously before each content capture.
    watchPasswordFields(isPublic, () => admitted && !passwordDetected);
    ctx.addEventListener(window, 'pageshow', (event) => {
      if (event.persisted) schedule();
    });
    ctx.setInterval(watchVideo, WATCH_TICK_MS);
    ctx.addEventListener(window, 'pagehide', () => {
      reportScroll();
      reportWatch();
    });
    ctx.addEventListener(window, 'scroll', trackScroll, { passive: true });
    ctx.addEventListener(window, 'scrollend', reportScroll);
    ctx.addEventListener(document, 'selectionchange', () => {
      clearTimeout(selectionTimer);
      selectionTimer = ctx.setTimeout(() => {
        if (metadataOnly() || !isPublic()) return;
        const text = selectedText();
        if (text && text !== lastSelection) {
          void send(isHighlight(text)
            ? { kind: 'highlight', source: 'selection', text, canonicalLink: canonicalLink() }
            : { kind: 'selection' });
        }
        lastSelection = text;
      }, SELECTION_DELAY_MS);
    }, { capture: true });
    ctx.addEventListener(window, 'copy', (event) => {
      if (!event.isTrusted || metadataOnly() || !isPublic()) return;
      const text = event.clipboardData?.getData('text/plain').trim() || selectedText();
      if (text) void send({ kind: 'highlight', source: 'copy', text, canonicalLink: canonicalLink() });
    });

    window.navigation?.addEventListener('currententrychange', () => {
      const currentUrl = location.href.split('#', 1)[0]!;
      if (currentUrl === url) return;
      const sameMode = (googleSearchSurface(url) === 'ai-mode' && googleSearchSurface(currentUrl) === 'ai-mode') ||
        sameChatConversation(url, currentUrl);
      url = currentUrl;
      if (sameMode) return;
      aiMode.clear();
      schedule();
    });

    if (chatSiteOf(location.href) || /(^|\.)reddit\.com$/.test(location.hostname)) {
      // Chat sites and Reddit are opt-in: the background tells us when the rules change.
      const rescreen = (message: unknown, sender: chrome.runtime.MessageSender) => {
        if (sender.id !== chrome.runtime.id || (message as { type?: unknown } | null)?.type !== RESCREEN_CHAT_MESSAGE) return;
        // Settings changed: stop reading the composer at once, then ask the background whether to admit this document.
        admitted = false;
        aiMode.clear();
        schedule();
      };
      chrome.runtime.onMessage.addListener(rescreen);
      ctx.onInvalidated(() => chrome.runtime.onMessage.removeListener(rescreen));
    }
  },
});
