import { join } from 'node:path';
import { expect, seedCapture, test } from './fixtures';

test('Expeditions search finds a word from a captured Page and groups it with Concepts and notes', async ({
  context, openExtensionPage, fixtureUrl, readCapture,
}, info) => {
  const url = fixtureUrl('learn.test', '/article.html');
  const article = await context.newPage();
  await article.goto(url);
  await expect.poll(async () => (await readCapture('pages')).find(({ canonicalUrl }) => canonicalUrl === url)?.text)
    .toContain('Tombstones mark deleted items.');
  const visit = (await readCapture('visits')).find(({ canonicalUrl }) => canonicalUrl === url)!;
  const setup = await openExtensionPage('sidepanel.html');
  const concept = { id: 'deletion marker', name: 'Deletion marker', aliases: ['Deleted item marker'], kind: 'concept' as const,
    gloss: 'A marker for a replicated delete.', embedding: null, exposure: 1, firstSeen: visit.startedAt };
  const session = { id: 'notes', title: 'Testing deletion', kind: 'learning' as const, startedAt: 1, endedAt: 2,
    drivingQuestion: null, threadId: 'replication', userEdited: false, fieldNotes: 'Keep markers for deleted items until all replicas sync.' };
  await seedCapture(setup, {
    visits: [{ ...visit, engagement: 'read', expeditionId: session.id }],
    concepts: [concept],
    conceptEvidence: [{ id: 'evidence', conceptId: concept.id, visitId: visit.id, canonicalUrl: url,
      startedAt: visit.startedAt, role: 'explains', salience: 'central', name: concept.name, kind: concept.kind, gloss: concept.gloss, embedding: null }],
    expeditions: [session, { ...session, id: 'previous', title: 'First session', fieldNotes: null }],
    threads: [{ id: 'replication', title: 'Replication research', question: null, livingNote: 'Markers for deleted items preserve causality.',
      status: 'active', lastActiveAt: 2, centroid: null, conceptIds: [concept.id] }],
  });
  const expeditionsPage = await openExtensionPage('expeditions.html');
  const search = expeditionsPage.getByRole('searchbox', { name: 'Search' });
  await search.fill('deleted');
  const pageResult = expeditionsPage.getByRole('link', { name: /Fixture article/ });
  await expect(pageResult).toHaveAttribute('href', url);
  await expect(expeditionsPage.getByRole('heading', { name: 'Pages', exact: true })).toBeVisible();
  await expect(expeditionsPage.getByRole('heading', { name: 'Concepts', exact: true })).toBeVisible();
  await expect(expeditionsPage.getByRole('heading', { name: 'Notes', exact: true })).toBeVisible();
  await expect(expeditionsPage.getByRole('link', { name: /Testing deletion/ })).toHaveAttribute('href', /expedition.html\?id=notes$/);
  await expect(expeditionsPage.getByRole('link', { name: /Replication research/ })).toHaveAttribute('href', /thread.html\?id=replication$/);
  await expect(expeditionsPage.getByRole('searchbox')).not.toHaveAttribute('aria-busy', 'true');
  await expeditionsPage.screenshot({ path: process.env.PROOF_DIR ? join(process.env.PROOF_DIR, 'expeditions-search.png') : info.outputPath('expeditions-search.png') });

  const [opened] = await Promise.all([context.waitForEvent('page'), expeditionsPage.getByText('Fixture article', { exact: true }).click()]);
  await expect(opened).toHaveURL(url);
  await expeditionsPage.getByText('Deletion marker', { exact: true }).click();
  await expect(expeditionsPage.getByRole('complementary', { name: 'Concept details' }).getByRole('heading', { name: 'Deletion marker' })).toBeVisible();
  expect(await expeditionsPage.evaluate(() => chrome.runtime.getManifest().omnibox?.keyword)).toBe('tm');
});
