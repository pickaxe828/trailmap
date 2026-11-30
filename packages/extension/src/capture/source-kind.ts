import type { Visit } from '@trailmap/shared';
import { scoreEngagement, scorePdfEngagement, scoreVideoEngagement } from './engagement';
import { extractPageText } from './extract';
import { extractForumThread, forumThreadOf } from './forum';
import { pdfExtractor } from './pdf';
import { extractVideoText, playerVideo, youtubeWatchId } from './youtube';

type Source = Pick<Visit, 'url' | 'pdf'>;
type Metrics = Pick<Visit, 'activeMs' | 'scrollDepth' | 'watchMs'>;
type DocumentInput = {
  document: Document;
  initialVideoId?: string;
  fetchWatchHtml: (url: string) => Promise<string>;
};
type DocumentText = { text: string; textHash: string } | null;

type Score = (metrics: Metrics, interacted?: boolean) => Visit['engagement'];
type Capture = {
  extractor: typeof pdfExtractor | {
    context: 'document';
    read: (input: DocumentInput) => DocumentText | Promise<DocumentText>;
  };
  video?: { id: string; player: typeof playerVideo };
};

type Rule = {
  contentKind: string;
  enrichmentHint: string;
  score: Score;
  match: (source: Source) => Capture | undefined;
};

const scoreArticle: Score = ({ activeMs, scrollDepth }, interacted) => scoreEngagement(activeMs, scrollDepth, interacted);
const rules = [
  {
    contentKind: 'video',
    enrichmentHint: 'For contentKind video, the text is the title and description only. Summarize what they say without inferring what the video teaches, and set its kind to video.',
    score: ({ watchMs = 0 }, interacted) => scoreVideoEngagement(watchMs, interacted),
    match: ({ url }) => {
      const id = youtubeWatchId(url);
      if (!id) return;
      return {
        video: { id, player: playerVideo },
        extractor: {
          context: 'document',
          read: ({ document, initialVideoId, fetchWatchHtml }) =>
            extractVideoText({ document, url, fetchWatchHtml: id !== initialVideoId ? fetchWatchHtml : undefined }, id),
        },
      };
    },
  },
  {
    contentKind: 'pdf',
    enrichmentHint: 'For contentKind pdf, the text is the start of a PDF (a paper, manual or report) extracted from its text layer, so it may have broken line wraps, running headers and reference lists: ' +
      'summarize what it teaches, and set its kind to paper for research papers and reference for manuals, specifications and datasheets.',
    score: ({ activeMs }) => scorePdfEngagement(activeMs),
    match: ({ pdf }) => pdf ? { extractor: pdfExtractor } : undefined,
  },
  {
    contentKind: 'forum',
    enrichmentHint: 'For contentKind forum, the text is a forum post followed by its first comments, indented by reply depth, with every user name removed: ' +
      'the comments are opinions and anecdotes, not sources, so report them as what commenters said and do not state them as facts, ' +
      'take concepts from the post and from points several comments agree on, and set its kind to forum.',
    score: scoreArticle,
    match: ({ url }) => {
      const thread = forumThreadOf(url);
      if (!thread) return;
      return { extractor: { context: 'document', read: ({ document }) => extractForumThread(document, thread) } };
    },
  },
] as const satisfies readonly Rule[];

type SourceKind = Capture & {
  contentKind?: (typeof rules)[number]['contentKind'];
  enrichmentHint?: string;
  score: Score;
};
const article: SourceKind = {
  extractor: { context: 'document', read: ({ document }) => extractPageText(document) },
  score: scoreArticle,
};

/** A PDF needs the viewer's signal (or Gecko's admission fallback), not just an extension in the URL. */
export function sourceKind(subject: Source | string): SourceKind {
  const source = typeof subject === 'string' ? { url: subject } : subject;
  for (const { match, ...rulesForKind } of rules) {
    const capture = match(source);
    if (capture) return { ...rulesForKind, ...capture };
  }
  return article;
}

// Keep the enrichment prompt the same for every Page; contentKind tells the model which hint applies.
export const sourceEnrichmentHints = rules.map(({ enrichmentHint }) => enrichmentHint).join(' ');
