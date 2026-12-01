import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page as BrowserPage } from '@playwright/test';
import type { Expedition } from '../packages/shared/src/domain';
import { expect, seedCapture, test } from './fixtures';

test.use({ toursEnabled: true });

// Not a fixed clock: joyride's own timers follow Date.now, so a frozen page clock keeps its tooltip invisible.
const now = Date.now();
const proofDir = process.env.TOURS_PROOF_DIR;

const dialog = (page: BrowserPage) => page.getByRole('alertdialog');
const tourTitle = (page: BrowserPage, name: string) => dialog(page).getByRole('heading', { name, level: 2 });

/** Every row of every store of the extension's database, as JSON, read through the setup tab. */
async function dumpDatabase(page: BrowserPage) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('trailmap');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const dump: Record<string, unknown[]> = {};
      for (const name of Array.from(db.objectStoreNames)) {
        dump[name] = await new Promise<unknown[]>((resolve, reject) => {
          const request = db.transaction(name).objectStore(name).getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      }
      return JSON.stringify(dump);
    } finally { db.close(); }
  });
}

async function screenshot(page: BrowserPage, name: string, subject: BrowserPage | Locator = page) {
  if (!proofDir) return;
  // Joyride fades its tooltip in and its cut-out follows; a picture taken before that shows a bare backdrop.
  await expect(page.getByTestId('floater')).toHaveCSS('opacity', '1');
  await expect(page.getByTestId('spotlight').locator('path').nth(1)).toHaveCSS('opacity', '0');
  mkdirSync(proofDir, { recursive: true });
  await subject.screenshot({ path: join(proofDir, `${name}.png`) });
}

async function finishTour(page: BrowserPage) {
  await expect(dialog(page)).toBeVisible();
  while (await dialog(page).getByRole('button', { name: 'Next' }).count()) await dialog(page).getByRole('button', { name: 'Next' }).click();
  await dialog(page).getByRole('button', { name: 'Done' }).click();
  await expect(dialog(page)).toHaveCount(0);
}

async function walkTour(page: BrowserPage, steps: readonly (readonly [title: string, proofName: string])[]) {
  for (const [index, [title, proofName]] of steps.entries()) {
    await expect(tourTitle(page, title)).toBeVisible();
    await screenshot(page, proofName);
    await dialog(page).getByRole('button', { name: index === steps.length - 1 ? 'Done' : 'Next' }).click();
  }
  await expect(dialog(page)).toHaveCount(0);
}

test('an empty Expeditions page shows its tour with Example cards that vanish without touching the database', async ({ openExtensionPage }) => {
  const setup = await openExtensionPage('onboarding.html');
  const before = await dumpDatabase(setup);
  const page = await openExtensionPage('expeditions.html');

  await expect(tourTitle(page, 'Expeditions, by date')).toBeVisible();
  const examples = page.getByRole('region', { name: 'Example Expeditions' });
  await expect(examples.getByText('Example', { exact: true }).first()).toBeVisible();
  await expect(examples.getByRole('heading', { name: 'How do CRDTs handle deletes?' })).toBeVisible();
  // Examples can't be opened or organised: no link, no button, nothing draggable inside them.
  await expect(examples.getByRole('link')).toHaveCount(0);
  await expect(examples.locator('[draggable="true"]')).toHaveCount(0);
  await expect(examples.getByRole('checkbox')).toHaveCount(0);
  await screenshot(page, 'expeditions-examples-light');
  await walkTour(page, [
    ['Expeditions, by date', 'expeditions-tour-step'],
    ['Threads', 'expeditions-threads'],
    ['Learning and Non-learning', 'expeditions-non-learning'],
    ['Ask your Expeditions', 'expeditions-ask'],
    ['Weekly digest', 'expeditions-digest'],
  ]);

  await expect(page.getByRole('region', { name: 'Example Expeditions' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'How do CRDTs handle deletes?' })).toHaveCount(0);
  const after = await dumpDatabase(setup);
  expect(after === before, 'IndexedDB stores stay unchanged').toBe(true);
  expect(after.includes('example:'), 'no Example ids are saved').toBe(false);

  // Seen once: a reload does not bring the tour back.
  await page.reload();
  await expect(page.locator('html[data-tour-decision="hidden"]')).toHaveCount(1);
  await expect(dialog(page)).toHaveCount(0);
});

test('the Example cards and the tour box follow the dark colour scheme', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`chrome-extension://${extensionId}/expeditions.html`);
  await expect(tourTitle(page, 'Expeditions, by date')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Example Expeditions' })).toBeVisible();
  await screenshot(page, 'expeditions-examples-dark');
});

test('the ? button replays the tour of the page you are on', async ({ openExtensionPage }) => {
  const page = await openExtensionPage('expeditions.html');
  await expect(tourTitle(page, 'Expeditions, by date')).toBeVisible();
  await finishTour(page);
  await page.getByRole('button', { name: 'Show this page’s tour' }).click();
  await expect(tourTitle(page, 'Expeditions, by date')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Example Expeditions' })).toBeVisible();
});

test('Skip all tours stops the tours of the other pages, and Settings brings them back', async ({ openExtensionPage }) => {
  const page = await openExtensionPage('expeditions.html');
  await expect(tourTitle(page, 'Expeditions, by date')).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Skip all tours' }).click();
  await expect(dialog(page)).toHaveCount(0);

  const concepts = await openExtensionPage('concepts.html');
  await expect(concepts.locator('html[data-tour-decision="hidden"]')).toHaveCount(1);
  await expect(dialog(concepts)).toHaveCount(0);

  const settings = await openExtensionPage('settings.html#tours');
  await settings.getByRole('button', { name: 'Show all tours again' }).click();
  await expect(settings.getByText('Every tour will show again the next time you open its page.')).toBeVisible();
  const again = await openExtensionPage('concepts.html');
  await expect(tourTitle(again, 'The Concepts page')).toBeVisible();
  await expect(again.getByRole('region', { name: 'Example Concepts' }).getByText('Example', { exact: true }).first()).toBeVisible();
});

test('Settings introduces both organising preferences on the first visit to the panel', async ({ openExtensionPage }) => {
  const page = await openExtensionPage('settings.html');
  await page.getByRole('tab', { name: 'Organising preferences' }).click();
  await expect(tourTitle(page, 'What Trailmap learned from you')).toBeVisible();
  await expect(dialog(page)).toContainText('what counts as Learning for you');
  await expect(dialog(page)).toContainText('whether to merge two Expeditions');
  await walkTour(page, [
    ['What Trailmap learned from you', 'learning-preferences-intro'],
    ['Choose whether to learn', 'learning-preferences-switch'],
    ['Keep what fits', 'learning-preferences-controls'],
  ]);
  await page.reload();
  await expect(page.locator('html[data-tour-decision="hidden"]')).toHaveCount(1);
  await expect(dialog(page)).toHaveCount(0);
});

test('an empty Concepts page shows a read-only Example map without saving any data', async ({ openExtensionPage }) => {
  const setup = await openExtensionPage('onboarding.html');
  const before = await dumpDatabase(setup);
  const page = await openExtensionPage('concepts.html');

  await expect(tourTitle(page, 'The Concepts page')).toBeVisible();
  const examples = page.getByRole('region', { name: 'Example Concepts' });
  await expect(examples.getByText('Example', { exact: true }).first()).toBeVisible();
  await expect(examples.locator('canvas.sigma-nodes')).toBeVisible();
  await expect(examples.locator('canvas.sigma-edges')).toBeVisible();
  await expect(examples.getByRole('list', { name: 'Concepts and their connections' })).toContainText('Tombstone is part of CRDT');
  await expect(examples.getByRole('link').or(examples.getByRole('button'))).toHaveCount(0);
  expect((await dumpDatabase(setup)).includes('example:')).toBe(false);
  await screenshot(page, 'concepts-example-graph', examples.locator('[data-tour="concept-map"]'));
  await walkTour(page, [
    ['The Concepts page', 'concepts-tour-step'],
    ['Learned, studied, seen', 'concepts-strength'],
    ['Where did I learn this?', 'concepts-details'],
  ]);
  await expect(examples).toHaveCount(0);
  const after = await dumpDatabase(setup);
  expect(after === before, 'IndexedDB stores stay unchanged').toBe(true);
  expect(after.includes('example:'), 'no Example ids are saved').toBe(false);
});

test('a page with real data points the tour at the real cards, with no Example content', async ({ openExtensionPage }) => {
  const setup = await openExtensionPage('onboarding.html');
  const expedition: Expedition = {
    id: 'real-clocks', title: 'Logical clocks', startedAt: now + 1000, endedAt: now + 2000, centroid: null,
    drivingQuestion: null, kind: 'learning', threadId: null, userEdited: false, fieldNotes: null,
  };
  await seedCapture(setup, { expeditions: [expedition] });
  const page = await openExtensionPage('expeditions.html');
  await expect(tourTitle(page, 'Expeditions, by date')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Example Expeditions' })).toHaveCount(0);
  await expect(page.getByText('Example', { exact: true })).toHaveCount(0);
  // The spotlight is on the real card: the page's own heading sits inside the cut-out target.
  await expect(page.locator('[data-tour="expedition-card"]').getByText('Logical clocks')).toBeVisible();
  await finishTour(page);
});

test('the Expedition and Thread pages each have a tour', async ({ openExtensionPage }) => {
  const setup = await openExtensionPage('onboarding.html');
  const expedition: Expedition = {
    id: 'real-tour', title: 'Logical clocks', startedAt: now + 1000, endedAt: now + 2000, centroid: null,
    drivingQuestion: null, kind: 'learning', threadId: 'tour-thread', userEdited: false, fieldNotes: null,
  };
  await seedCapture(setup, { expeditions: [expedition, { ...expedition, id: 'real-tour-2', title: 'Vector clocks', startedAt: now + 3000, endedAt: now + 4000 }],
    threads: [{ id: 'tour-thread', title: 'Clocks and causality', question: null, lastActiveAt: now, status: 'active', livingNote: null, centroid: null, conceptIds: [] }] });
  const expeditionPage = await openExtensionPage('expedition.html?id=real-tour');
  await walkTour(expeditionPage, [
    ['The Trail', 'expedition-tour-step'],
    ['My notes', 'expedition-my-notes'],
    ['Field notes', 'expedition-field-notes'],
  ]);

  const thread = await openExtensionPage('thread.html?id=tour-thread');
  await walkTour(thread, [
    ['Sessions', 'thread-tour-step'],
    ['The living note', 'thread-living-note'],
    ['Organise the Thread', 'thread-actions'],
  ]);
});

test('the side panel tour can point at the current page, My notes and page actions', async ({ context, fixtureUrl, openExtensionPage }) => {
  const sidePanel = await openExtensionPage('sidepanel.html');
  await sidePanel.setViewportSize({ width: 400, height: 820 });
  await expect(tourTitle(sidePanel, 'Your live Trail')).toBeVisible();
  await finishTour(sidePanel);

  const article = await context.newPage();
  await article.goto(fixtureUrl('learn.test', '/trail/article.html'));
  await expect(sidePanel.getByRole('region', { name: 'This page' }).getByRole('textbox', { name: 'My notes' })).toBeVisible();
  await expect(sidePanel.getByRole('button', { name: 'Star page', exact: true })).toBeVisible();
  await sidePanel.getByRole('button', { name: 'Show this page’s tour' }).click();
  await walkTour(sidePanel, [
    ['Your live Trail', 'sidepanel-tour-step'],
    ['This page', 'sidepanel-this-page'],
    ['My notes', 'sidepanel-my-notes'],
    ['Star, Split, Forget', 'sidepanel-page-actions'],
  ]);
});

test('the setup screen ends with the words you will see', async ({ openExtensionPage }) => {
  const page = await openExtensionPage('onboarding.html');
  await page.getByRole('button', { name: 'Next: AI notes' }).click();
  await page.getByRole('button', { name: 'Skip AI setup' }).click();
  const words = page.getByRole('region', { name: 'Words you’ll see' });
  for (const word of ['Expedition', 'Trail', 'Thread', 'Concept', 'Concepts page']) await expect(words.getByText(word, { exact: true })).toBeVisible();
});
