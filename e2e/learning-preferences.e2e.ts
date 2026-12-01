import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Expedition, Page as CapturedPage, Visit } from '../packages/shared/src/domain';
import { expect, seedCapture } from './fixtures';
import { signInToMockChatGpt, test } from './model-fixtures';

const statement = 'Short price comparisons without notes are Non-learning.';
const raw = 'Raw Page text must not appear in either learning request.';
const proofDir = process.env.LEARNING_PREFERENCES_PROOF_DIR;

test.use({ companionInstalled: true });

test('three Reclassifications teach a preference that can be removed, restored and used to suggest a relabel', async ({
  context, openExtensionPage, readCapture, mockOrigin,
}, info) => {
  const providers = await openExtensionPage('settings.html#model-providers');
  await signInToMockChatGpt(context, providers);
  const titles = ['Compare rail fares', 'Compare desk lamps', 'Compare phone plans', 'Compare hotel prices'];
  const base = Date.now() - 20 * 60_000;
  const expeditions: Expedition[] = titles.map((title, index) => ({
    id: `example-${index}`, title, startedAt: base, endedAt: base + 10_000,
    rootVisitId: `visit-${index}`, kind: 'learning', userEdited: false, threadId: null, fieldNotes: null,
    drivingQuestion: `What does it cost to ${title.toLowerCase()}?`, wrappedUpAt: base,
  }));
  const visits: Visit[] = expeditions.map(({ id, rootVisitId, title, startedAt }) => ({
    id: rootVisitId!, expeditionId: id, title, startedAt, url: `https://learn.test/${id}`, canonicalUrl: `https://learn.test/${id}`,
    tabId: 1, parentVisitId: null, transition: 'typed', activeMs: 10_000, scrollDepth: 0.1, engagement: 'skimmed',
  }));
  const pages: CapturedPage[] = visits.map(({ id, canonicalUrl }) => ({
    canonicalUrl, sourceUrl: canonicalUrl, sourceVisitId: id, text: raw, textHash: id,
    summary: null, takeaways: [], embedding: null, pageKind: null, enrichedAt: null,
  }));
  await seedCapture(providers, { expeditions, visits, pages });
  const page = await openExtensionPage('expeditions.html');
  const screenshot = (name: string) => join(proofDir ?? info.outputPath('.'), `${name}.png`);
  if (proofDir) mkdirSync(proofDir, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  // One batch of user actions changes three distinct Expeditions, not the fourth.
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  for (const title of titles.slice(0, 3)) {
    const checkbox = page.getByRole('checkbox', { name: `Select ${title}` });
    await checkbox.press('Space');
    await expect(checkbox).toBeChecked();
  }
  await page.getByRole('region', { name: 'Expedition selection' }).getByRole('button', { name: 'Mark as non-learning' }).click();

  const settings = await openExtensionPage('settings.html#learning-preferences');
  await settings.setViewportSize({ width: 1280, height: 900 });
  const settingsHeading = 'What Trailmap learned from you';
  await expect(settings.getByRole('heading', { name: settingsHeading })).toBeVisible();
  const table = settings.getByRole('table');
  await expect(table.getByRole('row', { name: /Short price comparisons/ })).toContainText('Non-learning');
  await expect(settings.getByLabel('Learn from my corrections')).toBeChecked();
  await table.getByRole('button', { name: '3 Expeditions', exact: true }).click();
  for (const title of titles.slice(0, 3)) await expect(table.getByRole('link', { name: title })).toHaveAttribute('href', /expedition\.html\?id=/);
  await settings.screenshot({ path: screenshot('settings-table') });
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: titles[3] }) });
  const relabel = card.getByRole('button', { name: 'Mark as Non-learning?', exact: true });
  await expect(relabel).toBeVisible();

  await table.getByRole('button', { name: `Remove: ${statement}`, exact: true }).click();
  await expect(table).toHaveCount(0);
  await expect(relabel).toHaveCount(0);
  const removed = settings.getByRole('button', { name: 'Removed (1)', exact: true });
  await expect(removed).toHaveAttribute('aria-expanded', 'false');
  await removed.click();
  const restore = settings.getByRole('button', { name: `Restore: ${statement}`, exact: true });
  await expect(restore).toBeVisible();
  await settings.screenshot({ path: screenshot('removed-list') });
  await restore.click();
  await expect(table.getByText(statement, { exact: true })).toBeVisible();
  await expect(relabel).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: screenshot('suggestion-row') });

  await settings.getByRole('button', { name: 'Show this page’s tour' }).click();
  const tour = settings.getByRole('alertdialog');
  await expect(tour.getByRole('heading', { name: settingsHeading })).toBeVisible();
  await expect(settings.getByTestId('floater')).toHaveCSS('opacity', '1');
  await expect(settings.getByTestId('spotlight').locator('path').nth(1)).toHaveCSS('opacity', '0');
  await settings.screenshot({ path: screenshot('settings-tour') });

  await relabel.click();
  await expect.poll(async () => (await readCapture('expeditions')).find(({ id }) => id === expeditions[3]!.id)?.kind).toBe('non_learning');
  const other = page.getByRole('button', { name: /^Non-learning/ });
  if (await other.getAttribute('aria-expanded') === 'false') await other.click();
  await expect(card.getByText('Non-learning', { exact: true })).toBeVisible();
  await expect(relabel).toHaveCount(0);

  const inference = await (await fetch(`${mockOrigin}/test/calls`)).json() as { text?: { format: { name: string } }; input?: { content: string }[] }[];
  const learningCalls = inference.filter((call) => call.text?.format.name.startsWith('learning_'));
  expect(learningCalls.map((call) => call.text!.format.name)).toEqual(['learning_preferences', 'learning_relabels']);
  expect(JSON.stringify(learningCalls)).not.toContain(raw);
  const audit = (await readCapture('sentToModel')).filter(({ task }) => task.startsWith('learning_'));
  expect(audit.map(({ task }) => task).sort()).toEqual(['learning_preferences', 'learning_relabels']);
  expect(audit.every(({ outcome }) => outcome === 'succeeded')).toBe(true);
});

test('dismissals and a missed merge teach Merging advice in the same summary as Learning', async ({
  context, openExtensionPage, readCapture, mockOrigin,
}, info) => {
  const providers = await openExtensionPage('settings.html#model-providers');
  await signInToMockChatGpt(context, providers);
  const settings = await openExtensionPage('settings.html#learning-preferences');
  await settings.setViewportSize({ width: 1280, height: 900 });
  const learn = settings.getByLabel('Learn from my corrections');
  await expect(learn).toBeChecked();
  await learn.click();
  await expect(learn).not.toBeChecked();

  const examples = ['Raft elections', 'Raft naming', 'Read repair', 'Read retries', 'Vector clocks', 'Causal histories',
    'Compare rail fares', 'Compare desk lamps', 'Compare phone plans'];
  const base = new Date();
  base.setDate(base.getDate() - 1);
  base.setHours(12, 0, 0, 0);
  const expeditions: Expedition[] = examples.map((title, index) => ({
    id: `paired-${index}`, title, drivingQuestion: `What should I know about ${title.toLowerCase()}?`,
    startedAt: base.getTime() + index * 120_000, endedAt: base.getTime() + index * 120_000 + 30_000,
    rootVisitId: `paired-visit-${index}`, kind: 'learning', userEdited: false, threadId: null, fieldNotes: null,
    ...(index === 1 || index === 3 ? { mergeSuggestions: [{ expeditionId: `paired-${index - 1}`, reason: 'Similar title' }] } : {}),
  }));
  const visits: Visit[] = expeditions.map(({ id, rootVisitId, title, startedAt }) => ({
    id: rootVisitId!, expeditionId: id, title, startedAt, url: `https://learn.test/${id}`, canonicalUrl: `https://learn.test/${id}`,
    tabId: 1, parentVisitId: null, transition: 'typed', activeMs: 30_000, scrollDepth: 0.9, engagement: 'read',
  }));
  const pages: CapturedPage[] = visits.map(({ id, canonicalUrl }) => ({
    canonicalUrl, sourceUrl: canonicalUrl, sourceVisitId: id, text: raw, textHash: id,
    summary: null, takeaways: [], embedding: null, pageKind: null, enrichedAt: null,
  }));
  await seedCapture(providers, { expeditions, visits, pages });

  const page = await openExtensionPage('expeditions.html');
  for (const title of ['Raft elections', 'Read repair']) {
    const dismiss = page.getByRole('button', { name: `Dismiss: Same topic as ${title}?` });
    await dismiss.click();
    await expect(dismiss).toHaveCount(0);
  }
  const selection = page.getByRole('region', { name: 'Expedition selection' });
  const select = async (titles: string[]) => {
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    for (const title of titles) {
      const checkbox = page.getByRole('checkbox', { name: `Select ${title}` });
      await checkbox.press('Space');
      await expect(checkbox).toBeChecked();
    }
  };
  await select(['Vector clocks', 'Causal histories']);
  await selection.getByRole('button', { name: 'Merge into one expedition' }).click();
  await expect(page.getByRole('heading', { name: 'Causal histories' })).toHaveCount(0);
  await select(examples.slice(6));
  await selection.getByRole('button', { name: 'Mark as non-learning' }).click();
  await expect(selection).toHaveCount(0);
  await expect(settings.getByRole('table')).toHaveCount(0);

  await learn.click();
  await expect(learn).toBeChecked();
  const table = settings.getByRole('table');
  const merging = table.getByRole('row').filter({ hasText: 'Merge follow-up reading' });
  await expect(merging.getByRole('cell', { name: 'Merging', exact: true })).toBeVisible();
  await expect(table.getByRole('row').filter({ hasText: statement }).getByRole('cell', { name: 'Learning', exact: true })).toBeVisible();
  await merging.getByRole('button', { name: '6 Expeditions' }).click();
  for (const title of examples.slice(0, 6)) await expect(merging.getByRole('link', { name: title })).toBeVisible();
  await expect(merging.getByRole('link', { name: 'Causal histories' })).toHaveAttribute('href', /[?&]id=paired-4$/);
  const dir = process.env.MERGING_PREFERENCES_PROOF_DIR ?? info.outputPath('.');
  mkdirSync(dir, { recursive: true });
  const section = settings.getByRole('region', { name: 'What Trailmap learned from you' });
  await section.screenshot({ path: join(dir, 'settings-table.png') });
  await section.locator('[data-tour="learn-from-corrections"]').screenshot({ path: join(dir, 'learn-from-my-corrections.png') });

  const calls = await (await fetch(`${mockOrigin}/test/calls`)).json() as { text?: { format: { name: string } }; input?: { content: string }[] }[];
  const summary = calls.filter((call) => call.text?.format.name === 'learning_preferences');
  expect(summary).toHaveLength(1);
  const input = JSON.parse(summary[0]!.input![0]!.content);
  expect(input.reclassifications).toHaveLength(3);
  expect(input.mergeFeedback.map(({ action }: { action: string }) => action).sort()).toEqual(['dismissed', 'dismissed', 'missed']);
  expect(JSON.stringify(input)).not.toContain(raw);
  expect((await readCapture('sentToModel')).filter(({ task }) => task === 'learning_preferences')).toHaveLength(1);
});
