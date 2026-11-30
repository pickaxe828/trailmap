import type { Transition, Visit } from '@trailmap/shared';
import type { TrailmapDb } from '../db/db';
import { forgetCascade } from '../corrections/forget';
import { enqueuePageEnrichment } from '../enrichment/enqueue';
import { aiEngagement, conversationPage, mergeAiTurn, pendingAiTurns } from './ai-conversation';
import { addAiModeOutcomes } from './ai-mode-stats';
import { canonicalizeUrl } from './canonical';
import { CHAT_SITES, chatConversationUrl, chatSiteOf, isNewChatUrl, type ChatSite } from './chat-sites';
import { AI_QUESTION_LIMIT, normalizeQuestion } from './google-ai-mode';
import { scoreEngagement } from './engagement';
import { WINDOW_ID_NONE, type BrowserEventHandlers, type BrowserEventSource, type NavigationEvent, type PageContentEvent } from './events';
import type { AiCapture, PageContentReply } from './page-messages';
import { newPage } from './pages';
import { isPdfUrl, type PdfText } from './pdf';
import { hashText } from './page-text';
import { googleSearchSurface, parseSearchQuery } from './search';
import { sourceKind } from './source-kind';
import { emptyRecorderState, type RecorderState, type RecorderStateStore } from './state-store';

export type VisitChange =
  | { type: 'created'; visit: Visit }
  | { type: 'updated'; visit: Visit; titleChanged?: true };

/** Maps `webNavigation`'s transition type and qualifiers to a Visit transition. */
export function toVisitTransition(event: Pick<NavigationEvent, 'transitionType' | 'transitionQualifiers'>): Transition {
  if (event.transitionQualifiers.includes('forward_back')) return 'back';
  switch (event.transitionType) {
    case 'typed':
    case 'generated':
    case 'keyword':
    case 'keyword_generated':
      return 'typed';
    case 'form_submit':
      return 'form';
    case 'reload':
      return 'reload';
    case 'auto_bookmark':
      return 'bookmark';
    case 'start_page':
    case 'auto_toplevel':
      return 'auto';
    default:
      return 'link';
  }
}

export type VisitRecorderOptions = {
  db: TrailmapDb;
  source: BrowserEventSource;
  store: RecorderStateStore;
  /** The clock; fake it in tests. */
  now: () => number;
  newId: () => string;
  canonicalize?: typeof canonicalizeUrl;
  /** URL policy; production waits for persisted settings before using it. */
  shouldRecord?: (url: string) => boolean;
  /** May a conversation typed on this real chat page be captured? Opt-in per site; never true by default. */
  shouldCaptureChat?: (url: string) => boolean;
  policyReady?: Promise<void>;
  /** Wait for the active top-level content script to screen the document. */
  screenDocuments?: boolean;
  onPasswordStatusChanged?: (tabId: number) => void;
  /**
   * Reads a PDF the browser's viewer is showing (its document can't be read from a content script), by re-fetching
   * the same URL. Only ever called for a Visit this recorder admitted. Null means it could not be read.
   */
  readPdf?: (url: string) => Promise<PdfText | null>;
  /** Is this tab a private window? Its PDF is never re-fetched: the request would carry the normal profile's cookies. */
  isIncognitoTab?: (tabId: number) => Promise<boolean>;
  /**
   * Admit a `.pdf` URL as soon as it commits instead of waiting for a content script to screen the document. For a
   * browser whose PDF viewer runs no content scripts (Gecko): there is no document of ours to screen, and no password
   * field to find in a PDF viewer.
   */
  admitPdfUrls?: boolean;
};

type PendingVisit = {
  event: Pick<NavigationEvent, 'tabId' | 'url' | 'documentId'>;
  transition: Transition;
  parentVisitId: string | null;
  startedAt: number;
  activeMs: number;
  lastActiveAt?: number;
  title: string;
};

const sameUrl = (left: string, right: string) => canonicalizeUrl(left) === canonicalizeUrl(right);
const INITIAL_AI_NAVIGATION_MS = 15_000;

/**
 * Turns browser events into Visits (docs/PLAN.md §4.1).
 *
 * - Events are handled one at a time, in order.
 * - All state that survives a service-worker restart lives in `RecorderState`
 *   and is saved after every event.
 */
export class VisitRecorder {
  /** Resolves once state has been restored; handlers wait for it. */
  ready: Promise<void> = Promise.resolve();

  private state: RecorderState = emptyRecorderState();
  private current = new Map<number, Visit>();
  // Unscreened URLs (which can be private) never go into session storage or IndexedDB.
  private pending = new Map<number, PendingVisit>();
  private queue: Promise<void> = Promise.resolve();
  private pdfReads = new Map<string, Promise<void>>();
  private listeners = new Set<(change: VisitChange) => void>();
  private readonly canonicalize: typeof canonicalizeUrl;

  constructor(private readonly options: VisitRecorderOptions) {
    this.canonicalize = options.canonicalize ?? canonicalizeUrl;
  }

  /** Subscribes to the event source. Call synchronously from the service worker's top level. */
  start(): () => void {
    this.ready = this.restore();
    return this.options.source.subscribe(this.handlers);
  }

  /** The Visit currently shown in a tab, if any. */
  getCurrentVisit(tabId: number): Visit | undefined {
    const visit = this.current.get(tabId);
    return visit && { ...visit };
  }

  isWaitingForAiModeQuestion(tabId: number): boolean {
    const entry = this.state.aiEntries?.[tabId];
    return !!entry?.screened && !entry.chat && !this.current.has(tabId) &&
      !this.isPasswordProtected(tabId) && this.isRecordable(entry.origin);
  }

  isPasswordProtected(tabId: number): boolean {
    return this.state.passwordTabs?.includes(tabId) ?? false;
  }

  /** Apply a settings edit in order with navigations and content messages. */
  changeRecordingPolicy(update: () => Promise<void>): Promise<void> {
    return this.enqueue(async () => {
      await update();
      for (const [tabId, visit] of this.current) {
        if (!this.isRecordable(visit.url) || !this.isRecordable(visit.canonicalUrl)) this.endTrail(tabId);
      }
      for (const [tabId, pending] of this.pending) {
        if (!this.isRecordable(pending.event.url)) this.endTrail(tabId);
      }
      for (const [tabId, entry] of Object.entries(this.state.aiEntries ?? {})) {
        if (!(entry.chat ? this.chatAllowed(entry.origin) : this.isRecordable(entry.origin))) this.endTrail(Number(tabId));
      }
      this.state.pendingNewTabParent = {};
      this.state.pendingAiCitationParent = {};
      this.state.aiEntryClicks = {};
    });
  }

  /**
   * Runs a deletion in order with captures, then stops tracking the removed
   * Visits so a page that is still open can't write them (or their text) back.
   */
  forgetVisits(remove: () => Promise<readonly string[]>): Promise<readonly string[]> {
    return this.enqueue(async () => {
      const removed = new Set(await remove());
      for (const [tabId, visit] of this.current) {
        if (removed.has(visit.id)) this.endTrail(tabId);
      }
      for (const [tabId, parent] of Object.entries(this.state.pendingNewTabParent)) {
        if (parent && removed.has(parent)) this.state.pendingNewTabParent[Number(tabId)] = null;
      }
      for (const [tabId, parent] of Object.entries(this.state.pendingAiCitationParent ?? {})) {
        if (removed.has(parent)) delete this.state.pendingAiCitationParent?.[Number(tabId)];
      }
      return [...removed];
    });
  }

  /** Keep the Visit in sync with a side panel My notes save, in order with captures and Forget. */
  saveMyNotes(visitId: string, save: () => Promise<boolean>): Promise<boolean> {
    return this.enqueue(async () => {
      if (!await save()) return false;
      const visit = [...this.current.values()].find(({ id }) => id === visitId);
      if (visit && visit.engagement !== 'read' && (await this.options.db.visits.get(visitId))?.engagement === 'read') {
        visit.engagement = 'read';
        this.emit({ type: 'updated', visit: { ...visit } });
      }
      return true;
    }, { settle: false });
  }

  /** Validate a clicked citation and reserve the conversation as its new tab's parent. */
  prepareCitationVisit(tabId: number, visitId: string, url: string): Promise<boolean> {
    return this.enqueue(async () => {
      const visit = await this.options.db.visits.get(visitId);
      if (!visit?.aiConversation || visit.privacyBlocked) return false;
      const page = await this.options.db.pages.get(visit.canonicalUrl);
      if (!page?.aiTurns?.some(({ citations }) => citations.includes(url))) return false;
      if (this.isRecordable(visit.url) && this.isRecordable(url)) (this.state.pendingAiCitationParent ??= {})[tabId] = visitId;
      return true;
    });
  }

  /** Checkpoint reading time before evaluating Expedition deadlines. */
  flushActiveTime(): Promise<void> {
    return this.enqueue(async () => {});
  }

  subscribe(listener: (change: VisitChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Loads persisted state (a restarted service worker) or, with none, starts from what the browser looks like now. */
  private async restore() {
    await this.options.policyReady;
    const saved = await this.options.store.load();
    if (!saved) return this.reset();
    this.state = saved;
    this.current.clear();
    for (const [tabId, visitId] of Object.entries(saved.currentVisitByTab)) {
      const visit = await this.options.db.visits.get(visitId);
      if (visit && !visit.privacyBlocked && this.isRecordable(visit.url) && this.isRecordable(visit.canonicalUrl)) {
        this.current.set(Number(tabId), visit);
      } else {
        this.endTrail(Number(tabId));
      }
    }
  }

  /** Forgets every tab (their ids are only valid for one browser session) and re-reads focus, active tabs and idle state. */
  private async reset() {
    const snapshot = await this.options.source.snapshot();
    this.state = {
      ...emptyRecorderState(),
      activeTabByWindow: snapshot.activeTabByWindow,
      focusedWindowId: snapshot.focusedWindowId,
      idleState: snapshot.idleState,
      lastSettledAt: this.options.now(),
    };
    this.current.clear();
    this.pending.clear();
  }

  /**
   * Runs `work` after everything queued before it, and persists state afterwards.
   * First it settles active time up to now: the inputs haven't changed since the
   * last event (a change would have woken us), so the whole gap belongs to
   * whichever tab was accruing.
   */
  private enqueue<T>(work: () => Promise<T>, { settle = true } = {}): Promise<T> {
    const run = this.queue.then(async () => {
      await this.ready;
      if (settle) await this.settleActiveTime();
      const result = await work();
      await this.options.store.save(this.state);
      return result;
    });
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  /** The one tab that is accruing active time: active in the focused window, user present, page visible. */
  private accruingTabId(): number | undefined {
    const { focusedWindowId, idleState, activeTabByWindow, hiddenTabs } = this.state;
    if (focusedWindowId === WINDOW_ID_NONE || idleState !== 'active') return undefined;
    const tabId = activeTabByWindow[focusedWindowId];
    return tabId === undefined || hiddenTabs.includes(tabId) ? undefined : tabId;
  }

  private async settleActiveTime() {
    const now = this.options.now();
    const last = this.state.lastSettledAt;
    this.state.lastSettledAt = now;
    if (last === null || now <= last) return;
    const tabId = this.accruingTabId();
    if (tabId === undefined) return;
    const visit = this.current.get(tabId);
    if (visit && this.state.aiEntries?.[tabId]?.screened !== false) {
      await this.updateEngagement(visit, { activeMs: visit.activeMs + now - last, lastActiveAt: now });
    }
    const pending = this.pending.get(tabId);
    if (pending) {
      pending.activeMs += now - last;
      pending.lastActiveAt = now;
    }
  }

  private async updateEngagement(visit: Visit, changes: Partial<Pick<Visit, 'activeMs' | 'lastActiveAt' | 'scrollDepth' | 'watchMs'>>, interacted = false) {
    const source = visit.aiConversation ? undefined : sourceKind(visit);
    if (changes.watchMs !== undefined && !source?.video) return;
    const metrics = { ...visit, ...changes };
    const engagement = visit.engagement === 'read' ? 'read'
      : source ? source.score(metrics, interacted) : aiEngagement(metrics.activeMs, 1);
    const { db, now } = this.options;
    if (engagement !== visit.engagement) {
      await db.transaction('rw', db.visits, db.pages, db.jobs, async () => {
        await db.visits.update(visit.id, { ...changes, engagement });
        await enqueuePageEnrichment(db, { ...visit, engagement }, now());
      });
    } else {
      await db.visits.update(visit.id, { ...changes, engagement });
    }
    Object.assign(visit, changes, { engagement });
    this.emit({ type: 'updated', visit: { ...visit } });
  }

  private emit(change: VisitChange) {
    for (const listener of this.listeners) listener(change);
  }

  /**
   * Link, form and back/forward navigations hang off the tab's previous Visit.
   * A reload hangs off the reloaded page's own parent (a sibling), so reloading
   * doesn't deepen the trail. Typed, bookmark and start-page navigations start
   * a new trail.
   */
  private parentFor(tabId: number, transition: Transition): string | null {
    const previous = this.current.get(tabId);
    switch (transition) {
      case 'link':
      case 'form':
      case 'back':
      case 'new-tab':
        return previous?.id ?? null;
      case 'reload':
        return previous?.parentVisitId ?? null;
      default:
        return null;
    }
  }

  private isRecordable(url: string): boolean {
    return /^https?:/i.test(url) && (this.options.shouldRecord?.(url) ?? true);
  }

  /** Opt-in conversation capture for a real chat page. Closed unless the privacy policy says otherwise. */
  private chatAllowed(url: string, chat = chatSiteOf(url)): boolean {
    return !!chat && (this.options.shouldCaptureChat?.(url) ?? false);
  }

  private pageAllowed(url: string, chat: ChatSite | undefined): boolean {
    return chat ? this.chatAllowed(url, chat) : this.isRecordable(url);
  }

  /** The tab no longer shows a recorded page, so the next navigation has no parent. */
  private endTrail(tabId: number) {
    this.pending.delete(tabId);
    this.current.delete(tabId);
    delete this.state.currentVisitByTab[tabId];
    delete this.state.documentIdsByTab?.[tabId];
    delete this.state.aiEntries?.[tabId];
    delete this.state.aiEntryClicks?.[tabId];
  }

  private setPasswordStatus(tabId: number, blocked: boolean, documentId?: string) {
    if (blocked && documentId) (this.state.passwordDocumentIdsByTab ??= {})[tabId] = documentId;
    else delete this.state.passwordDocumentIdsByTab?.[tabId];
    if (this.isPasswordProtected(tabId) === blocked) return;
    const tabs = this.state.passwordTabs ??= [];
    if (blocked) tabs.push(tabId);
    else this.state.passwordTabs = tabs.filter((id) => id !== tabId);
    this.options.onPasswordStatusChanged?.(tabId);
  }

  private async matchingAiParentQuestion(parentId: string, modeUrl: string): Promise<string | undefined> {
    const { db } = this.options;
    const parent = await db.visits.get(parentId);
    if (!parent || parent.privacyBlocked || !this.isRecordable(parent.url) || !this.isRecordable(parent.canonicalUrl) ||
        googleSearchSurface(parent.url) !== 'search' || URL.parse(parent.url)?.origin !== URL.parse(modeUrl)?.origin) return;
    const query = await db.queries.where('visitId').equals(parentId).first();
    const requested = normalizeQuestion(URL.parse(modeUrl)?.searchParams.get('q') ?? '');
    if (query?.engine === 'google' && requested && requested === normalizeQuestion(query.q) && query.q.length <= AI_QUESTION_LIMIT) return query.q;
  }

  private async beginVisit(event: NavigationEvent, transition: Transition, parentVisitId: string | null) {
    const intent = this.state.aiEntryClicks?.[event.tabId];
    const askParentQuery = intent && transition === 'link' && intent.visitId === parentVisitId &&
      intent.documentId === this.state.documentIdsByTab?.[event.tabId] && this.options.now() - intent.at <= INITIAL_AI_NAVIGATION_MS;
    await this.finishAiVisit(event.tabId);
    this.endTrail(event.tabId);
    if (event.documentId && this.state.passwordDocumentIdsByTab?.[event.tabId] === event.documentId) return;
    this.setPasswordStatus(event.tabId, false);
    // A chat page is never a Visit of its own: only an opted-in conversation typed here becomes a node.
    const chat = chatSiteOf(event.url);
    if (chat) {
      if (this.chatAllowed(event.url, chat)) {
        (this.state.aiEntries ??= {})[event.tabId] = {
          origin: new URL(event.url).origin, documentId: event.documentId, parentVisitId: null,
          screened: !this.options.screenDocuments, chat, ...(isNewChatUrl(event.url) ? { fresh: true as const } : {}),
        };
      }
      return;
    }
    if (!this.isRecordable(event.url)) return;
    if (googleSearchSurface(event.url) === 'ai-mode') {
      (this.state.aiEntries ??= {})[event.tabId] = {
        origin: new URL(event.url).origin, documentId: event.documentId, parentVisitId,
        screened: !this.options.screenDocuments,
        ...(askParentQuery ? { askParentQuery: true as const } : {}),
      };
      return;
    }
    const pending = { event, transition, parentVisitId, startedAt: this.options.now(), activeMs: 0, title: '' };
    if (this.options.admitPdfUrls && isPdfUrl(event.url)) {
      const visit = await this.createVisit(pending);
      await this.markPdf(visit);
      const page = await this.options.db.pages.get(visit.canonicalUrl);
      if (!page?.sourceUrl || !this.isRecordable(page.sourceUrl)) this.startPdfRead(event.tabId, visit, event.url, event.documentId, hashText(canonicalizeUrl(event.url)));
      return;
    }
    if (this.options.screenDocuments) this.pending.set(event.tabId, pending);
    else await this.createVisit(pending);
  }

  private async createVisit({ event, transition, parentVisitId, startedAt, activeMs, lastActiveAt, title }: PendingVisit) {
    const search = parseSearchQuery(event.url);
    const visit: Visit = {
      id: this.options.newId(),
      captureDocumentId: event.documentId,
      url: canonicalizeUrl(event.url),
      canonicalUrl: this.canonicalize(event.url),
      title,
      tabId: event.tabId,
      parentVisitId,
      transition: search && !parentVisitId && transition !== 'new-tab' ? 'search' : transition,
      startedAt,
      activeMs,
      lastActiveAt,
      scrollDepth: 0,
      // Pending time accrues before we receive any kind-specific capture signals.
      engagement: scoreEngagement(activeMs, 0),
      expeditionId: null,
      segmentationPending: 1,
    };
    const { db } = this.options;
    await db.transaction('rw', db.visits, db.queries, db.pages, db.jobs, async () => {
      if (visit.parentVisitId && !await db.visits.get(visit.parentVisitId)) visit.parentVisitId = null;
      await db.visits.put(visit);
      await enqueuePageEnrichment(db, visit, startedAt + activeMs);
      if (search) {
        await db.queries.put({
          ...search,
          id: this.options.newId(),
          visitId: visit.id,
          at: visit.startedAt,
          expeditionId: null,
        });
      }
    });
    this.current.set(event.tabId, visit);
    this.state.currentVisitByTab[event.tabId] = visit.id;
    if (event.documentId) {
      (this.state.documentIdsByTab ??= {})[event.tabId] = event.documentId;
    } else {
      delete this.state.documentIdsByTab?.[event.tabId];
    }
    this.emit({ type: 'created', visit: { ...visit } });
    return visit;
  }

  private async finishAiVisit(tabId: number) {
    const visit = this.current.get(tabId);
    if (!visit?.aiConversation || !this.isRecordable(visit.url)) return;
    const { db, now } = this.options;
    await db.transaction('rw', [db.visits, db.pages, db.jobs, db.aiModeStats], async () => {
      const page = await db.pages.get(visit.canonicalUrl);
      const pendingCount = pendingAiTurns(page).length;
      if (!page?.aiTurns || !pendingCount) return;
      const next = page.aiTurns.map((turn) => turn.answer === null ? { ...turn, extractionFailed: true as const } : turn);
      const fallback = conversationPage(visit, page, next);
      await db.pages.put(fallback);
      if (googleSearchSurface(visit.url) === 'ai-mode') await addAiModeOutcomes(db, 0, pendingCount);
      await enqueuePageEnrichment(db, visit, now(), fallback);
    });
  }

  /** A composer on the Mode landing page can submit by navigating to /search?udm=50&q=…. */
  private async carryAiReply(event: NavigationEvent, transition: Transition): Promise<boolean> {
    const entry = this.state.aiEntries?.[event.tabId];
    const visit = this.current.get(event.tabId);
    if (!entry?.screened || !visit?.aiConversation || (transition !== 'form' && transition !== 'link') ||
        googleSearchSurface(event.url) !== 'ai-mode' || !this.isRecordable(event.url) ||
        this.options.now() - visit.startedAt > INITIAL_AI_NAVIGATION_MS) return false;
    const url = new URL(event.url);
    if (url.origin !== entry.origin) return false;
    const page = await this.options.db.pages.get(visit.canonicalUrl);
    const pending = pendingAiTurns(page);
    if (page?.aiTurns?.length !== 1 || pending.length !== 1 ||
        normalizeQuestion(url.searchParams.get('q') ?? '') !== normalizeQuestion(pending[0]!.question)) return false;
    entry.screened = false;
    entry.documentId = event.documentId;
    entry.carryReply = true;
    return true;
  }

  private async captureAiTurn(tabId: number, entry: NonNullable<RecorderState['aiEntries']>[number], content: AiCapture): Promise<PageContentReply | undefined> {
    const { db, now, newId } = this.options;
    const active = this.current.get(tabId);
    if (!active && content.kind !== 'ai-submit') return;
    const chat = entry.chat;
    const visit = active ? { ...active } : {
      url: `${entry.origin}/search?udm=50`, id: newId(), tabId, captureDocumentId: entry.documentId,
      title: chat ? `${CHAT_SITES[chat].label} · AI-generated` : 'Google AI Mode · AI-generated',
      parentVisitId: entry.parentVisitId, transition: chat ? 'typed' as const : 'link' as const,
      startedAt: now(), activeMs: 0, scrollDepth: 0, engagement: 'skimmed' as const,
      expeditionId: null, segmentationPending: 1 as const, aiConversation: true as const, canonicalUrl: '',
    };
    // Keep a local, per-session key on the real host (privacy/Forget), never a
    // canonical URL with Google's session IDs or the user's questions in it.
    if (!active && chat) visit.url = visit.canonicalUrl = chatConversationUrl(chat, visit.id);
    else if (!active) visit.canonicalUrl = `${visit.url}#trailmap-ai-${visit.id}`;
    let opening: Visit | undefined;
    const changed = await db.transaction('rw', [db.visits, db.pages, db.queries, db.jobs, db.aiModeStats], async () => {
      const previous = active && await db.pages.get(active.canonicalUrl);
      if (active && !previous) return false;
      const turns = previous?.aiTurns ?? [];
      if (content.kind === 'ai-result' && content.result) {
        content = { ...content, result: { ...content.result, citations: content.result.citations.filter((url) => this.isRecordable(url)) } };
      }
      const next = mergeAiTurn(turns, content);
      if (next === turns) return false;
      if (!chat && content.kind === 'ai-result') await addAiModeOutcomes(db, content.result ? 1 : 0, content.result ? 0 : 1);
      if (!active && !chat && content.kind === 'ai-submit') {
        const parent = visit.parentVisitId ? await db.visits.get(visit.parentVisitId) : undefined;
        const search = parent && this.isRecordable(parent.url) && new URL(parent.url).origin === entry.origin &&
          await db.queries.where('visitId').equals(parent.id).first();
        if (!search) {
          opening = { ...visit, id: newId(), aiConversation: undefined, aiOpeningQuery: true,
            canonicalUrl: `${visit.canonicalUrl}-query`, parentVisitId: null, title: content.question, transition: 'search' };
          await db.visits.add(opening);
          await db.queries.add({ id: newId(), visitId: opening.id, q: content.question, engine: 'google', at: opening.startedAt, expeditionId: null });
          visit.parentVisitId = opening.id;
        }
      }
      if (visit.engagement !== 'read') visit.engagement = aiEngagement(visit.activeMs, next.length);
      if (active) await db.visits.update(visit.id, { engagement: visit.engagement });
      else await db.visits.add(visit);
      const page = conversationPage(visit, previous, next);
      await db.pages.put(page);
      await enqueuePageEnrichment(db, visit, now(), page);
      return true;
    });
    if (!changed) return active && { visitId: active.id, extract: false };
    this.current.set(tabId, visit);
    this.state.currentVisitByTab[tabId] = visit.id;
    if (entry.documentId) (this.state.documentIdsByTab ??= {})[tabId] = entry.documentId;
    if (opening) this.emit({ type: 'created', visit: opening });
    this.emit({ type: active ? 'updated' : 'created', visit: { ...visit } });
    return { visitId: visit.id, extract: false };
  }

  private async capturePageContent({ tabId, documentId, url, content }: PageContentEvent): Promise<PageContentReply | undefined> {
    const current = this.current.get(tabId);
    const visit = current && this.state.documentIdsByTab?.[tabId] === documentId && sameUrl(current.url, url) ? current : undefined;
    const { db } = this.options;
    const chat = chatSiteOf(url);
    let entry = this.state.aiEntries?.[tabId];
    if (chat && content.kind === 'screen' && !content.hasPassword && this.chatAllowed(url, chat) &&
        (entry?.chat !== chat || entry.documentId !== documentId)) {
      // A page that was open before the opt-in is admitted now, from this moment only.
      entry = (this.state.aiEntries ??= {})[tabId] = {
        origin: new URL(url).origin, documentId, parentVisitId: null, screened: false, chat,
        ...(isNewChatUrl(url) ? { fresh: true as const } : {}),
      };
    }
    const inMode = googleSearchSurface(url) === 'ai-mode' || !!chat;
    const aiDocument = inMode && entry && entry.documentId === documentId && entry.origin === URL.parse(url)?.origin ? entry : undefined;
    if (content.kind === 'screen') {
      const pending = this.pending.get(tabId);
      const matches = pending && pending.event.documentId === documentId && sameUrl(pending.event.url, url);
      if (content.hasPassword) {
        const previouslyScreened = documentId ? await db.visits.where('captureDocumentId').equals(documentId).primaryKeys() : [];
        if (matches || visit || aiDocument || previouslyScreened.length) {
          // Earlier same-document screens are invalid too, including before a pushState.
          if (matches || visit || aiDocument || documentId === this.state.documentIdsByTab?.[tabId]) {
            this.endTrail(tabId);
            this.setPasswordStatus(tabId, true, documentId);
          }
          const blocked = aiDocument ? current : visit;
          const visitIds = [...new Set([...previouslyScreened, ...(blocked ? [blocked.id] : [])])];
          if (visitIds.length) await forgetCascade(db, { kind: 'forget-visits', visitIds },
            { now: this.options.now, newId: this.options.newId });
        }
        return;
      }
      if (!this.pageAllowed(url, chat)) return;
      if (aiDocument) {
        aiDocument.screened = true;
        const ask = aiDocument.askParentQuery;
        delete aiDocument.askParentQuery;
        if (ask && !current && aiDocument.parentVisitId) {
          const question = await this.matchingAiParentQuestion(aiDocument.parentVisitId, url);
          if (question) {
            const id = this.options.newId();
            const reply = await this.captureAiTurn(tabId, aiDocument, { kind: 'ai-submit', turnId: id, question });
            if (reply) return { ...reply, aiPending: [{ id, question }] };
          }
        }
        const carry = aiDocument.carryReply;
        delete aiDocument.carryReply;
        if (current && documentId) (this.state.documentIdsByTab ??= {})[tabId] = documentId;
        const aiPending = carry && current ? pendingAiTurns(await db.pages.get(current.canonicalUrl)) : undefined;
        return { visitId: current?.id ?? '', extract: false, aiPending: aiPending?.map(({ id, question }) => ({ id, question })) };
      }
      if (matches) {
        const admitted = await this.createVisit(pending);
        this.pending.delete(tabId);
        return { visitId: admitted.id, extract: false };
      }
      return visit && { visitId: visit.id, extract: false };
    }
    if (content.kind === 'ai-enter') {
      if (visit && !visit.privacyBlocked && !this.isPasswordProtected(tabId) && googleSearchSurface(url) === 'search' &&
          this.isRecordable(url) && this.isRecordable(visit.canonicalUrl)) {
        (this.state.aiEntryClicks ??= {})[tabId] = { visitId: visit.id, documentId, at: this.options.now() };
      }
      return;
    }
    if (content.kind === 'ai-submit' || content.kind === 'ai-result') {
      if (!aiDocument?.screened || !this.pageAllowed(url, chat) || (current && !this.isRecordable(current.canonicalUrl))) return;
      return this.captureAiTurn(tabId, aiDocument, content);
    }
    if (!visit || !this.isRecordable(url) || !this.isRecordable(visit.canonicalUrl)) return;
    if (googleSearchSurface(url) && content.kind !== 'scroll') return;
    if (content.kind === 'favicon') {
      if (content.visitId === visit.id && visit.favicon !== content.icon) {
        await db.visits.update(visit.id, { favicon: content.icon });
        visit.favicon = content.icon;
        this.emit({ type: 'updated', visit: { ...visit } });
      }
      return;
    }
    if (content.kind === 'scroll') {
      if (content.depth <= visit.scrollDepth) return;
      await this.updateEngagement(visit, { scrollDepth: content.depth });
      return;
    }
    if (content.kind === 'watch') {
      if (content.watchMs > (visit.watchMs ?? 0)) await this.updateEngagement(visit, { watchMs: content.watchMs });
      return;
    }
    if (content.kind === 'selection') {
      if (visit.engagement !== 'read') await this.updateEngagement(visit, {}, true);
      return;
    }
    if (content.kind === 'text') {
      if (content.visitId !== visit.id) return;
      await this.storePageText(visit, content);
      return;
    }

    const candidate = content.canonicalLink && this.canonicalize(visit.url, content.canonicalLink);
    const canonicalUrl = candidate && this.isRecordable(candidate) ? candidate : visit.canonicalUrl;
    const changed = canonicalUrl !== visit.canonicalUrl;
    const read = content.kind === 'highlight' && visit.engagement !== 'read';
    const page = await db.transaction('rw', db.visits, db.pages, db.highlights, db.jobs, async () => {
      const page = await db.pages.get(canonicalUrl);
      let needsPage = content.kind === 'highlight';
      if (changed) {
        await db.visits.update(visit.id, { canonicalUrl });
        const relinked = await db.highlights.where('visitId').equals(visit.id).modify({ canonicalUrl });
        needsPage ||= relinked > 0;
      }
      if (needsPage && !page) await db.pages.add(newPage(canonicalUrl));
      if (read) await db.visits.update(visit.id, { engagement: 'read' });
      if (content.kind === 'highlight') {
        await db.highlights.add({
          id: this.options.newId(),
          visitId: visit.id,
          canonicalUrl,
          text: content.text,
          at: this.options.now(),
          source: content.source,
        });
      }
      if (changed || read) {
        await enqueuePageEnrichment(db, { ...visit, canonicalUrl, engagement: read ? 'read' : visit.engagement }, this.options.now(), page);
      }
      return page;
    });
    if (changed || read) {
      visit.canonicalUrl = canonicalUrl;
      if (read) visit.engagement = 'read';
      this.emit({ type: 'updated', visit: { ...visit } });
    }
    if (content.kind === 'probe') {
      if (!content.pdf) {
        return { visitId: visit.id, extract: !page?.sourceUrl || page.sourceHash !== content.sourceHash || !this.isRecordable(page.sourceUrl) };
      }
      // A PDF has no DOM text to send: the recorder reads the file itself, and the content script has nothing to extract.
      // Its wrapper document says nothing about the file, so one read per PDF is enough.
      await this.markPdf(visit);
      if (!page?.sourceUrl || !this.isRecordable(page.sourceUrl)) this.startPdfRead(tabId, visit, url, documentId, content.sourceHash);
      return { visitId: visit.id, extract: false };
    }
  }

  private async storePageText(visit: Visit, content: { text: string; textHash: string; sourceHash: string }) {
    const { db } = this.options;
    await db.transaction('rw', db.pages, db.jobs, async () => {
      const previous = await db.pages.get(visit.canonicalUrl);
      const source = { sourceHash: content.sourceHash, sourceUrl: this.canonicalize(visit.url), sourceVisitId: visit.id };
      const page = previous?.textHash === content.textHash
        ? { ...previous, ...source }
        : {
            ...newPage(visit.canonicalUrl, content.text, content.textHash), ...source,
            textRevision: (previous?.textRevision ?? 0) + 1,
          };
      await db.pages.put(page);
      await enqueuePageEnrichment(db, visit, this.options.now(), page);
    });
  }

  private async markPdf(visit: Visit) {
    if (visit.pdf) return;
    await this.options.db.visits.update(visit.id, { pdf: true });
    visit.pdf = true;
    await this.updateEngagement(visit, {});
  }

  /**
   * The re-fetch runs outside the event queue (it can take seconds), and its result is committed back through the
   * queue only if the same admitted Visit is still showing, still recordable and still on screen's document.
   */
  private startPdfRead(tabId: number, visit: Visit, url: string, documentId: string | undefined, sourceHash: string) {
    const { readPdf } = this.options;
    if (!readPdf || this.pdfReads.has(visit.id)) return;
    const fetchUrl = url.split('#', 1)[0]!;
    const { isIncognitoTab } = this.options;
    const done = (async () => (await isIncognitoTab?.(tabId)) ? null : readPdf(fetchUrl))().catch(() => null)
      .then((read) => this.enqueue(() => this.commitPdf(tabId, visit.id, documentId, fetchUrl, sourceHash, read), { settle: false }))
      .catch(() => {})
      .finally(() => this.pdfReads.delete(visit.id));
    this.pdfReads.set(visit.id, done);
  }

  /** Resolves once every PDF read started so far has been stored or dropped. For tests and shutdown. */
  async pdfReadsIdle(): Promise<void> {
    while (this.pdfReads.size) await Promise.all([...this.pdfReads.values()]);
    await this.queue;
  }

  private async commitPdf(tabId: number, visitId: string, documentId: string | undefined, url: string, sourceHash: string, read: PdfText | null) {
    const visit = this.current.get(tabId);
    const { db } = this.options;
    if (!read || visit?.id !== visitId || this.state.documentIdsByTab?.[tabId] !== documentId || !sameUrl(visit.url, url) ||
        !this.isRecordable(visit.url) || !this.isRecordable(visit.canonicalUrl) || this.isPasswordProtected(tabId) ||
        !await db.visits.get(visitId)) return;
    if (read.text) {
      await this.storePageText(visit, { ...read, sourceHash });
      return;
    }
    // No text layer: remember that the file was read (so it is not fetched on every visit) and keep only the title.
    await db.transaction('rw', db.pages, async () => {
      if (await db.pages.get(visit.canonicalUrl)) return;
      await db.pages.put({ ...newPage(visit.canonicalUrl, '', '', sourceHash), sourceUrl: this.canonicalize(visit.url), sourceVisitId: visit.id });
    });
  }

  private readonly handlers: BrowserEventHandlers = {
    onCommitted: (event) =>
      this.enqueue(async () => {
        if (event.frameId !== 0) return;
        const citationParent = /^https?:/i.test(event.url) ? this.state.pendingAiCitationParent?.[event.tabId] : undefined;
        if (citationParent) delete this.state.pendingAiCitationParent?.[event.tabId];
        const pending = citationParent ?? this.state.pendingNewTabParent[event.tabId];
        delete this.state.pendingNewTabParent[event.tabId];
        const transition = pending !== undefined ? 'new-tab' : toVisitTransition(event);
        if (await this.carryAiReply(event, transition)) return;
        await this.beginVisit(event, transition, pending !== undefined ? pending : this.parentFor(event.tabId, transition));
      }),
    onHistoryStateUpdated: (event) =>
      this.enqueue(async () => {
        if (event.frameId !== 0) return;
        const entry = this.state.aiEntries?.[event.tabId];
        if (entry && entry.documentId === event.documentId && googleSearchSurface(event.url) === 'ai-mode' &&
            entry.origin === URL.parse(event.url)?.origin) return;
        // A new chat's first message moves to its own URL. That is the same conversation.
        if (entry?.chat && entry.fresh && entry.documentId === event.documentId && chatSiteOf(event.url) === entry.chat &&
            entry.origin === URL.parse(event.url)?.origin && !isNewChatUrl(event.url)) {
          delete entry.fresh;
          return;
        }
        if (this.current.get(event.tabId)?.url === canonicalizeUrl(event.url) || this.pending.get(event.tabId)?.event.url === event.url) return;
        const transition = event.transitionQualifiers.includes('forward_back') ? 'back' : 'link';
        await this.beginVisit(event, transition, this.parentFor(event.tabId, transition));
      }),
    onCreatedNavigationTarget: (event) =>
      this.enqueue(async () => {
        this.state.pendingNewTabParent[event.tabId] = this.current.get(event.sourceTabId)?.id ?? null;
      }),
    onTabActivated: ({ tabId, windowId }) =>
      this.enqueue(async () => {
        this.state.activeTabByWindow[windowId] = tabId;
      }),
    onWindowFocusChanged: (windowId) =>
      this.enqueue(async () => {
        this.state.focusedWindowId = windowId;
      }),
    onIdleStateChanged: (idleState) =>
      this.enqueue(async () => {
        this.state.idleState = idleState;
      }),
    onPageVisibilityChanged: ({ tabId, visible }) =>
      this.enqueue(async () => {
        const hidden = this.state.hiddenTabs.filter((id) => id !== tabId);
        if (!visible) hidden.push(tabId);
        this.state.hiddenTabs = hidden;
      }),
    onPageContent: (event) => this.enqueue(() => this.capturePageContent(event), {
      settle: event.content.kind === 'screen' || event.content.kind === 'ai-submit' || event.content.kind === 'ai-result',
    }),
    onTabTitleChanged: ({ tabId, url, title }) =>
      this.enqueue(async () => {
        const pending = this.pending.get(tabId);
        if (pending && sameUrl(pending.event.url, url)) pending.title = title;
        const visit = this.current.get(tabId);
        if (!visit || visit.aiConversation || !sameUrl(visit.url, url) || visit.title === title) return;
        const firstTitle = !visit.title.trim() && !!title.trim();
        visit.title = title;
        await this.options.db.visits.where('id').equals(visit.id).modify((stored) => {
          stored.title = title;
          if (firstTitle && stored.expeditionId && stored.expeditionEmbedding === undefined) {
            stored.segmentationPending = 1;
          }
        });
        this.emit({ type: 'updated', visit: { ...visit }, titleChanged: true });
      }),
    onTabRemoved: (tabId) =>
      this.enqueue(async () => {
        await this.finishAiVisit(tabId);
        this.endTrail(tabId);
        this.setPasswordStatus(tabId, false);
        delete this.state.pendingNewTabParent[tabId];
        delete this.state.pendingAiCitationParent?.[tabId];
        this.state.hiddenTabs = this.state.hiddenTabs.filter((id) => id !== tabId);
        for (const [windowId, active] of Object.entries(this.state.activeTabByWindow)) {
          if (active === tabId) delete this.state.activeTabByWindow[Number(windowId)];
        }
      }),
    onWindowRemoved: (windowId) =>
      this.enqueue(async () => {
        delete this.state.activeTabByWindow[windowId];
        if (this.state.focusedWindowId === windowId) this.state.focusedWindowId = WINDOW_ID_NONE;
      }),
    // No settling: time between the last event of the previous session and now is not browsing time.
    onBrowserStartup: () => this.enqueue(() => this.reset(), { settle: false }),
    onTick: () => this.enqueue(async () => {}),
  };
}
