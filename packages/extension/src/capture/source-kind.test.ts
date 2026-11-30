import { expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { sourceKind } from './source-kind';

const youtube = 'https://www.youtube.com/watch?v=aaaaaaaaaaa';
const hn = 'https://news.ycombinator.com/item?id=4242001';
const download = 'https://papers.test/download';

test.each([
  ['article', 'https://learn.test/article', undefined, 'document', 'skimmed', undefined, 'content/article.html', /Tombstones preserve causal history/],
  ['unconfirmed PDF URL', 'https://papers.test/file.pdf', undefined, 'document', 'skimmed', undefined, undefined, undefined],
  ['YouTube non-watch page', 'https://www.youtube.com/feed/subscriptions', undefined, 'document', 'skimmed', undefined, undefined, undefined],
  ['video', youtube, 'video', 'document', 'bounced', /title and description only/, 'youtube/watch.html', /^Log-structured merge trees explained A walkthrough/],
  ['confirmed PDF without a file extension', { url: download, pdf: true }, 'pdf', 'background', 'read', /text layer/, undefined, undefined],
  ['video before PDF (legacy precedence)', { url: youtube, pdf: true }, 'video', 'document', 'bounced', /title and description only/, undefined, undefined],
  ['PDF before forum', { url: hn, pdf: true }, 'pdf', 'background', 'read', /text layer/, undefined, undefined],
  ['Hacker News thread', hn, 'forum', 'document', 'skimmed', /comments are opinions and anecdotes/, 'forum/hn-item.html', /\n  - /],
  ['Reddit thread', 'https://old.reddit.com/r/databases/comments/abc123/', 'forum', 'document', 'skimmed', /comments are opinions and anecdotes/, undefined, undefined],
] as const)('%s selects its capture, score and enrichment rules', async (_name, subject, contentKind, context, engagement, hint, fixture, text) => {
  const source = sourceKind(subject);
  expect(source.contentKind).toBe(contentKind);
  expect(source.extractor.context).toBe(context);
  expect(source.score({ activeMs: 45_000, scrollDepth: 0, watchMs: 1_000 })).toBe(engagement);
  if (hint) expect(source.enrichmentHint).toMatch(hint);
  else expect(source.enrichmentHint).toBeUndefined();
  if (fixture && text && source.extractor.context === 'document') {
    const html = await Bun.file(new URL(`../../../../e2e/site/${fixture}`, import.meta.url)).text();
    const { window } = new JSDOM(html, { url: typeof subject === 'string' ? subject : subject.url });
    Object.assign(globalThis, { Element: window.Element, HTMLElement: window.HTMLElement, Node: window.Node });
    const result = await source.extractor.read({ document: window.document, initialVideoId: 'aaaaaaaaaaa', fetchWatchHtml: async () => '' });
    expect(result?.text).toMatch(text);
  }
});
