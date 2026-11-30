import type { Page } from '@playwright/test';
import { join } from 'node:path';
import { expect, test } from './fixtures';

const PAGE_A = '/trail/article.html';
const ORIGINAL = 'Tombstones preserve the fact that an item was deleted.';
const UPDATED = `${ORIGINAL}\n\n- Check how replicas agree on when to remove them.`;
const KEPT = 'Notes that outlive the page they were written on.';

async function proof(panel: Page, name: string) {
  const dir = process.env.NOTES_PROOF_DIR;
  if (!dir) return;
  for (const colorScheme of ['light', 'dark'] as const) {
    await panel.emulateMedia({ colorScheme });
    await panel.screenshot({ path: join(dir, `${name}-${colorScheme}.png`), animations: 'disabled' });
  }
}

test.use({ companionInstalled: true });

test('one My notes per Expedition: the same text on every page of it, read on save, kept when a page is forgotten', async ({
  context, fixtureUrl, openExtensionPage, readCapture,
}) => {
  const panel = await openExtensionPage('sidepanel.html');
  await panel.setViewportSize({ width: 400, height: 820 });
  const thisPage = panel.getByRole('region', { name: 'This page' });
  const note = thisPage.getByRole('textbox', { name: 'My notes' });
  const saved = thisPage.getByRole('status').filter({ hasText: /^Saved$/ });
  const web = await context.newPage();
  await web.goto(fixtureUrl('learn.test', PAGE_A));
  await expect(thisPage.getByRole('heading', { name: 'Trail article' })).toBeVisible();
  await expect(thisPage.getByRole('link').first()).toHaveAttribute('href', /expedition\.html\?id=/);
  // There is no second editor, and the page has no note of its own.
  await expect(thisPage.getByRole('textbox')).toHaveCount(1);

  await note.fill(ORIGINAL);
  await note.blur();
  await expect(saved).toBeVisible();
  const pageA = () => readCapture('visits').then((visits) => visits.find(({ url }) => url === web.url()));
  expect((await pageA())?.engagement).toBe('read');
  await proof(panel, 'my-notes-page-a');
  await note.fill('Rewriting the same note');
  await expect(saved).toBeVisible(); // First debounce fires while the field stays focused.
  await note.fill(UPDATED);
  await note.blur();
  await expect.poll(async () => (await readCapture('expeditions')).map(({ myNotes }) => myNotes)).toContain(UPDATED);
  const visitA = (await pageA())!;

  // Page B of the same Expedition shows the same text.
  await web.getByRole('link', { name: 'Back to the start' }).click();
  await expect(thisPage.getByRole('heading', { name: 'Trail start' })).toBeVisible();
  await expect(note).toHaveValue(UPDATED);
  await proof(panel, 'my-notes-page-b');
  const [expedition] = (await readCapture('expeditions')).filter(({ myNotes }) => myNotes === UPDATED);
  expect((await readCapture('visits')).filter(({ expeditionId }) => expeditionId === expedition!.id)).toHaveLength(2);
  expect(await readCapture('corrections')).toContainEqual(expect.objectContaining({ kind: 'my-notes', targetIds: [expedition!.id, visitA.id] }));
  expect((await readCapture('corrections')).filter(({ kind }) => kind === 'my-notes')).toHaveLength(2); // one per editing session

  // The log keeps lengths only, never the text.
  expect(JSON.stringify(await readCapture('corrections'))).not.toContain('Tombstones');

  // Forgetting a page keeps My notes; forgetting the Expedition removes them.
  await note.fill(KEPT);
  await note.blur();
  await expect.poll(async () => (await readCapture('expeditions')).map(({ myNotes }) => myNotes)).toContain(KEPT);
  const forget = (message: Record<string, string>) => panel.evaluate(async (payload) => chrome.runtime.sendMessage({
    type: 'trailmap.correction', ...payload,
  }), message);
  expect(await forget({ action: 'forget-page', canonicalUrl: visitA.canonicalUrl })).toBe(true);
  await expect.poll(async () => (await readCapture('visits')).some(({ id }) => id === visitA.id)).toBe(false);
  expect((await readCapture('expeditions')).map(({ myNotes }) => myNotes)).toContain(KEPT);
  await expect(note).toHaveValue(KEPT);
  expect(await forget({ action: 'forget-expedition', expeditionId: expedition!.id })).toBe(true);
  await expect(thisPage.getByText('This page isn’t recorded.')).toBeVisible();
  await expect(note).toHaveCount(0);
  expect(JSON.stringify(await readCapture('expeditions'))).not.toContain(KEPT);
  await proof(panel, 'not-recorded');

  // Default-denied and password-protected navigations cannot expose the editor.
  for (const [host, path] of [['mail.test', '/content/article.html'], ['learn.test', '/content/article.html?private']] as const) {
    await web.goto(fixtureUrl(host, path));
    await expect(panel.getByRole('switch', { name: `Record ${host}` })).not.toBeChecked();
    await expect(note).toHaveCount(0);
  }
});
