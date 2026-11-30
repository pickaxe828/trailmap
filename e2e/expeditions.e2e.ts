import { join } from 'node:path';
import type { Page as BrowserPage } from '@playwright/test';
import type { Expedition, Page, Query, Visit } from '../packages/shared/src/domain';
import { expect, seedCapture, test } from './fixtures';

const start = Date.UTC(2025, 4, 12, 12, 34);
const day = 86_400_000;
const expedition = (id: string, title: string, startedAt: number, extra: Partial<Expedition> = {}): Expedition => ({
  id, title, startedAt, endedAt: startedAt + 1000, centroid: null,
  drivingQuestion: null, kind: 'learning', threadId: null, userEdited: false, fieldNotes: null, ...extra,
});

test.beforeEach(async ({ context }) => {
  await context.clock.setFixedTime(start + 60_000);
});

test('the Expeditions page groups Expeditions and Threads into newest-first date sections', async ({ openExtensionPage }, info) => {
  const setup = await openExtensionPage('sidepanel.html');
  const october = Date.UTC(2024, 9, 15, 12);
  await seedCapture(setup, {
    expeditions: [
      expedition('archived', 'Replica convergence', october),
      expedition('stop-a', 'Vector clocks', october, { threadId: 'clocks' }),
      expedition('stop-b', 'Clock drift', october + day, { threadId: 'clocks' }),
      expedition('earlier', 'Gossip protocols', start - 15 * day),
      expedition('yesterday', 'Clock skew', start - day),
      expedition('overnight', 'Distributed clocks', start - day, { endedAt: start }),
      expedition('today', 'Logical clocks', start + 1000),
      expedition('unclassified', 'Photovoltaic cells', start + 2000, { kind: 'unclassified' }),
      expedition('non_learning', 'Buy a desk lamp', start - day, { kind: 'non_learning' }),
      expedition('non-learning-today', 'Compare hotel prices', start + 3000, { kind: 'non_learning' }),
      expedition('non-learning-april', 'Renew a passport', start - 40 * day, { kind: 'non_learning' }),
      expedition('old-order', 'Order a charger', october, { kind: 'non_learning' }),
    ],
    threads: [{ id: 'clocks', title: 'Clocks and causality', question: null, lastActiveAt: start - 4 * day,
      status: 'active', livingNote: null, centroid: null, conceptIds: [] }],
  });
  const expeditionsPage = await openExtensionPage('expeditions.html');
  const headings = expeditionsPage.getByRole('heading', { level: 3 });
  await expect(headings).toHaveText(['Today (3)', 'Yesterday (1)', 'Earlier this week (1)', 'Earlier this month (1)',
    'April 2025 (0)', 'October 2024 (1)']);
  // There is no separate "Other browsing" pile, and no page-level Non-learning block.
  await expect(expeditionsPage.getByText('Other browsing')).toHaveCount(0);
  await expect(expeditionsPage.getByRole('heading', { level: 2, name: /Non-learning/ })).toHaveCount(0);
  // Each section's heading counts only its Learning and Unclassified cards and Threads; the subsection has its own count.
  const today = expeditionsPage.getByRole('region', { name: 'Today (3)', exact: true });
  await expect(today.getByRole('heading', { level: 4 })).toHaveText(['Photovoltaic cells', 'Logical clocks', 'Distributed clocks', 'Non-learning (1)']);
  const yesterday = expeditionsPage.getByRole('region', { name: 'Yesterday (1)', exact: true });
  await expect(yesterday.getByRole('button', { name: 'Non-learning (1)' })).toHaveAttribute('aria-expanded', 'false');
  await expect(today.getByRole('button', { name: 'Non-learning (1)' })).toHaveAttribute('aria-expanded', 'false');
  await expect(expeditionsPage.getByRole('link', { name: 'Compare hotel prices' })).toBeHidden();
  await expect(expeditionsPage.getByRole('link', { name: 'Buy a desk lamp' })).toBeHidden();
  // The Unclassified card stays in the main grid with its prompt.
  await expect(today.getByRole('button', { name: 'Mark as learning', exact: true })).toBeVisible();
  await expect(expeditionsPage.getByRole('region', { name: 'Earlier this week (1)' }).getByRole('link', { name: 'Clocks and causality' })).toBeVisible();
  // Older months stay collapsed; expanding one shows its own collapsed Non-learning subsection.
  const archive = expeditionsPage.getByRole('button', { name: 'October 2024 (1)' });
  await expect(archive).toHaveAttribute('aria-expanded', 'false');
  await expect(expeditionsPage.getByRole('link', { name: 'Replica convergence' })).toBeHidden();
  await expect(expeditionsPage.getByRole('button', { name: 'Non-learning (1)' })).toHaveCount(2);

  await expeditionsPage.setViewportSize({ width: 1280, height: 1040 });
  await expeditionsPage.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  const shot = (name: string) => expeditionsPage.screenshot({ path: process.env.DATE_SECTIONS_PROOF_DIR
    ? join(process.env.DATE_SECTIONS_PROOF_DIR, name) : info.outputPath(name) });
  await expeditionsPage.getByRole('heading', { name: 'Browse by date', exact: true }).evaluate((heading) => heading.scrollIntoView({ block: 'start' }));
  await shot('non-learning-collapsed-light.png');
  await expeditionsPage.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await shot('non-learning-collapsed-dark.png');
  await expeditionsPage.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await archive.press('Enter');
  await expect(expeditionsPage.getByRole('link', { name: 'Replica convergence' })).toBeVisible();
  const october2024 = expeditionsPage.getByRole('region', { name: 'October 2024 (1)', exact: true });
  const archiveNonLearning = october2024.getByRole('button', { name: 'Non-learning (1)' });
  await expect(archiveNonLearning).toHaveAttribute('aria-expanded', 'false');
  await expect(expeditionsPage.getByRole('link', { name: 'Order a charger' })).toBeHidden();
  await today.getByRole('button', { name: 'Non-learning (1)' }).click();
  await expect(expeditionsPage.getByRole('link', { name: 'Compare hotel prices' })).toBeVisible();
  // The heading counts are unchanged by expanding a subsection.
  await expect(headings).toHaveText(['Today (3)', 'Yesterday (1)', 'Earlier this week (1)', 'Earlier this month (1)',
    'April 2025 (0)', 'October 2024 (1)']);
  await expeditionsPage.getByRole('heading', { name: 'Browse by date', exact: true }).evaluate((heading) => heading.scrollIntoView({ block: 'start' }));
  await shot('non-learning-expanded-light.png');
  await expeditionsPage.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await shot('non-learning-expanded-dark.png');
  await archiveNonLearning.click();
  await expect(expeditionsPage.getByRole('link', { name: 'Order a charger' })).toBeVisible();
});

test('the Expeditions page opens from the side panel and shows the newest Expeditions first, with Non-learning collapsed', async ({ context, openExtensionPage }, info) => {
  const panel = await openExtensionPage('sidepanel.html');
  await seed(panel, { expeditions: [
    expedition('non_learning', 'Buy a desk lamp', start + 3_600_000, { kind: 'non_learning' }),
    expedition('older', 'Vector clocks', start),
    expedition('newer', 'Tombstones in CRDTs', start + 1_800_000, { unseenNotes: 1 }),
  ] });
  const [expeditionsPage] = await Promise.all([context.waitForEvent('page'), panel.getByRole('link', { name: 'Open Expeditions' }).click({ timeout: 5000 })]);
  await expect(expeditionsPage.getByRole('heading', { name: 'Expeditions', exact: true })).toBeVisible();
  await expect(expeditionsPage.getByRole('heading', { level: 4 })).toHaveText(['Tombstones in CRDTs', 'Vector clocks', 'Non-learning (1)']);
  const other = expeditionsPage.getByRole('button', { name: 'Non-learning (1)' });
  await expect(other).toHaveAttribute('aria-expanded', 'false');
  await expect(expeditionsPage.getByRole('link', { name: 'Buy a desk lamp' })).toBeHidden();
  await expeditionsPage.screenshot({ path: process.env.PROOF_DIR ? join(process.env.PROOF_DIR, 'expeditions.png') : info.outputPath('expeditions.png') });
  await other.click();
  await expect(expeditionsPage.getByRole('link', { name: 'Buy a desk lamp' })).toBeVisible();
});

test('dismissing a merge suggestion across date sections removes it from both cards across reload', async ({ openExtensionPage }, info) => {
  const setup = await openExtensionPage('sidepanel.html');
  await seed(setup, { expeditions: [
    expedition('source', 'Replicated lists', start - day, { mergeSuggestions: [
      { expeditionId: 'target', reason: 'Both sessions cover replicated deletes.' },
      { expeditionId: 'gone', reason: 'Stale suggestion' },
    ] }),
    expedition('target', 'Delete markers', start + 1000),
  ] });
  const expeditionsPage = await openExtensionPage('expeditions.html');
  await expect(expeditionsPage.getByText('Same topic as Replicated lists?')).toBeVisible();
  await expect(expeditionsPage.getByText('Same topic as Delete markers?')).toBeVisible();
  await expect(expeditionsPage.getByRole('heading', { name: 'Merge suggestions' })).toHaveCount(0);
  await expeditionsPage.screenshot({ path: process.env.PROOF_DIR ? join(process.env.PROOF_DIR, 'expeditions-merges.png') : info.outputPath('expeditions-merges.png') });
  await expeditionsPage.getByRole('button', { name: 'Dismiss: Same topic as Replicated lists?' }).click();
  await expect(expeditionsPage.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
  await expeditionsPage.reload();
  await expect(expeditionsPage.getByRole('link', { name: 'Replicated lists' })).toBeVisible();
  await expect(expeditionsPage.getByText(/Same topic as/)).toHaveCount(0);
});

for (const width of [1280, 360]) {
  test(`Expeditions page cards share one bottom edge and suggestion rows stay readable at ${width}px`, async ({ openExtensionPage }, info) => {
    const long = 'Epaxial musculature of the lumbar spine and how it stabilises the human back';
    const setup = await openExtensionPage('sidepanel.html');
    await seed(setup, { expeditions: [
      expedition('a', 'What is a recurrent neural network', start + 3000, { mergeSuggestions: [{ expeditionId: 'b', reason: 'Same topic' }] }),
      expedition('b', long, start + 2000, { drivingQuestion: 'Which muscles keep the spine upright while we walk?' }),
      expedition('c', 'Two line card title about replicated deletes and tombstones in CRDTs', start + 1000,
        { drivingQuestion: 'How do replicated deletes avoid resurrecting removed items?' }),
    ] });
    const expeditionsPage = await openExtensionPage('expeditions.html');
    await expeditionsPage.setViewportSize({ width, height: 900 });
    const cards = expeditionsPage.locator('article');
    await expect(cards).toHaveCount(3);
    const surfaces = expeditionsPage.locator('article > *');
    const row = expeditionsPage.getByRole('group', { name: `Same topic as ${long}?` });
    const label = row.getByText(`Same topic as ${long}?`).first();
    await expect(async () => {
      const bounds = await surfaces.evaluateAll((nodes) => nodes.map((node) => {
        const { top, bottom } = node.getBoundingClientRect();
        return { top: Math.round(top), bottom: Math.round(bottom) };
      }));
      expect(bounds).toHaveLength(3);
      if (width > 1000) expect(new Set(bounds.map(({ bottom }) => bottom)).size).toBe(1);
      else expect(bounds[2]!.top - bounds[1]!.bottom).toBe(bounds[1]!.top - bounds[0]!.bottom);

      const [text, merge, dismiss, box] = await Promise.all([
        label.boundingBox(),
        row.getByRole('button', { name: `Merge: Same topic as ${long}?` }).boundingBox(),
        row.getByRole('button', { name: `Dismiss: Same topic as ${long}?` }).boundingBox(),
        row.boundingBox(),
      ]);
      expect(text, 'suggestion label layout').not.toBeNull();
      expect(box, 'suggestion row layout').not.toBeNull();
      for (const target of [merge, dismiss]) {
        expect(target).not.toBeNull();
        expect(target!.x + target!.width).toBeLessThanOrEqual(box!.x + box!.width + 1);
        const apart = target!.y >= text!.y + text!.height - 1 || target!.x >= text!.x + text!.width - 1;
        expect(apart).toBe(true);
      }
      expect(await label.evaluate((node) => node.scrollHeight <= node.clientHeight * 2.2)).toBe(true);
    }).toPass();
    for (const colorScheme of ['light', 'dark'] as const) {
      await expeditionsPage.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await expeditionsPage.screenshot({ path: process.env.PROOF_DIR ? join(process.env.PROOF_DIR, `suggestion-rows-${width}-${colorScheme}.png`) : info.outputPath(`rows-${width}-${colorScheme}.png`) });
    }
  });
}

test('Expeditions hover and keyboard focus highlight one surface per card', async ({ openExtensionPage }) => {
  const setup = await openExtensionPage('sidepanel.html');
  await seedCapture(setup, {
    expeditions: [
      expedition('solar', 'How solar panels work', start + 3000, { myNotes: 'Photovoltaics convert sunlight into electricity.' }),
      expedition('cells', 'Photovoltaic cells', start + 2000, { kind: 'unclassified' }),
      expedition('first', 'Vector clocks', start, { threadId: 'clocks' }),
      expedition('second', 'Clock drift', start + 500, { threadId: 'clocks' }),
      expedition('markers', 'Delete markers', start - 500, { mergeSuggestions: [{ expeditionId: 'replicas', reason: 'Same topic' }] }),
      expedition('replicas', 'Replicated deletes', start - 1000),
    ],
    threads: [{ id: 'clocks', title: 'Distributed clocks', question: null, lastActiveAt: start + 1500,
      status: 'active', livingNote: null, centroid: null, conceptIds: [] }],
  });
  const expeditionsPage = await openExtensionPage('expeditions.html');
  await expeditionsPage.setViewportSize({ width: 1280, height: 900 });
  const cards = expeditionsPage.getByRole('article');
  await expect(cards).toHaveCount(5);
  const expeditionsHeading = expeditionsPage.getByRole('heading', { name: 'Expeditions', exact: true });
  const unclassified = expeditionsPage.getByRole('link', { name: 'Photovoltaic cells', exact: true });
  const link = expeditionsPage.getByRole('link', { name: 'How solar panels work', exact: true });
  for (const colorScheme of ['light', 'dark'] as const) {
    await expeditionsPage.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const screenshot = async (state: string) => {
      if (process.env.PROOF_DIR) await expeditionsPage.screenshot({ path: join(process.env.PROOF_DIR, `expeditions-cards-${colorScheme}-${state}.png`) });
    };
    await expeditionsHeading.click(); // Keep hover and keyboard focus off the cards at rest.
    await screenshot('rest');
    for (const [title, state] of [
      ['How solar panels work', 'plain-hover'], ['Photovoltaic cells', 'unclassified-hover'],
      ['Distributed clocks', 'thread-hover'], ['Delete markers', 'merge-hover'],
    ] as const) {
      const card = cards.filter({ has: expeditionsPage.getByRole('heading', { name: title, exact: true }) });
      const surface = card.locator('.astryx-card, .astryx-clickable-card');
      await expeditionsHeading.hover();
      await expect(surface).toHaveCount(1);
      // Astryx paints the hover tint with an overlay, not by recolouring the base card.
      const paint = () => surface.evaluate((node) => [null, '::before', '::after'].map((pseudo) => {
        const { backgroundColor, opacity } = getComputedStyle(node, pseudo);
        return { backgroundColor, opacity };
      }));
      const restingPaint = await paint();
      await card.getByRole('heading', { level: 4 }).hover();
      await expect.poll(paint).not.toEqual(restingPaint);
      await expect(async () => {
        const [surfaceBox, cardBox] = await Promise.all([surface.boundingBox(), card.boundingBox()]);
        expect(cardBox, 'card layout').not.toBeNull();
        expect(surfaceBox).toEqual(cardBox);
      }).toPass();
      await screenshot(state);
    }
    await expeditionsHeading.hover();
    await expeditionsPage.getByRole('button', { name: 'Select', exact: true }).focus();
    await expeditionsPage.keyboard.press('Tab');
    await expect(link).toBeFocused();
    await expeditionsPage.keyboard.press('Tab');
    await expect(unclassified).toBeFocused();
    await screenshot('focus');
  }
  await expeditionsPage.keyboard.press('Shift+Tab');
  await expect(link).toBeFocused();
  await expeditionsPage.keyboard.press('Enter');
  await expect(expeditionsPage).toHaveURL(/expedition\.html\?id=solar$/);
});

test('an unclassified Expedition card has one Mark as learning action and activating it does not open the Expedition', async ({ openExtensionPage }) => {
  const setup = await openExtensionPage('sidepanel.html');
  await seedCapture(setup, { expeditions: [expedition('cells', 'Photovoltaic cells', start, { kind: 'unclassified' })] });
  const expeditionsPage = await openExtensionPage('expeditions.html');
  const card = expeditionsPage.getByRole('article').filter({ has: expeditionsPage.getByRole('heading', { name: 'Photovoltaic cells' }) });
  const mark = card.getByRole('button', { name: 'Mark as learning', exact: true });
  await expect(card.getByText(/Mark as learning/)).toHaveCount(1);
  await mark.press('Enter');
  await expect(card.getByText('Learning', { exact: true })).toBeVisible();
  await expect(expeditionsPage).toHaveURL(/expeditions\.html$/);
  await expeditionsPage.getByRole('button', { name: 'Undo', exact: true }).click();
  await mark.click();
  await expect(card.getByText('Learning', { exact: true })).toBeVisible();
  await expect(expeditionsPage).toHaveURL(/expeditions\.html$/);
});

test('a Non-learning card inside a subsection can be selected and marked as learning', async ({ openExtensionPage }) => {
  const setup = await openExtensionPage('sidepanel.html');
  await seedCapture(setup, { expeditions: [expedition('lamp', 'Buy a desk lamp', start, { kind: 'non_learning' })] });
  const expeditionsPage = await openExtensionPage('expeditions.html');
  const today = expeditionsPage.getByRole('region', { name: 'Today (0)', exact: true });
  await today.getByRole('button', { name: 'Non-learning (1)' }).click();
  await expeditionsPage.getByRole('button', { name: 'Select', exact: true }).click();
  const checkbox = expeditionsPage.getByRole('checkbox', { name: 'Select Buy a desk lamp' });
  await checkbox.focus();
  await checkbox.press('Space');
  await expect(checkbox).toBeChecked();
  await expeditionsPage.getByRole('region', { name: 'Expedition selection' }).getByRole('button', { name: 'Mark as learning' }).click();
  await expect(expeditionsPage.getByRole('region', { name: 'Today (1)', exact: true }).getByRole('link', { name: 'Buy a desk lamp' })).toBeVisible();
  await expect(expeditionsPage.getByRole('button', { name: /Non-learning/ })).toHaveCount(0);
});

test('select cards across date sections to start a thread, then drop an expedition from another section on it', async ({ openExtensionPage }, info) => {
  const setup = await openExtensionPage('sidepanel.html');
  await seedCapture(setup, { expeditions: [expedition('a', 'Distributed clocks', start - day), expedition('b', 'Clock drift', start),
    expedition('c', 'Timestamps', start - 4 * day)] });
  const expeditionsPage = await openExtensionPage('expeditions.html');
  await expect(expeditionsPage.getByText('Attach to thread')).toHaveCount(0);
  const select = expeditionsPage.getByRole('button', { name: 'Select', exact: true });
  await select.click();
  for (const title of ['Distributed clocks', 'Clock drift']) {
    const checkbox = expeditionsPage.getByRole('checkbox', { name: `Select ${title}` });
    await checkbox.focus();
    await checkbox.press('Space');
    await expect(checkbox).toBeChecked();
  }
  const bar = expeditionsPage.getByRole('region', { name: 'Expedition selection' });
  await expect(bar.getByText('2 selected')).toBeVisible();
  await expeditionsPage.screenshot({ path: process.env.PROOF_DIR ? join(process.env.PROOF_DIR, 'selection.png') : info.outputPath('selection.png') });
  await bar.getByRole('button', { name: 'Start thread', exact: true }).click();
  await expect(expeditionsPage.getByText('2 sessions')).toBeVisible();
  await expeditionsPage.getByRole('heading', { name: 'Timestamps' }).dragTo(expeditionsPage.getByRole('heading', { name: 'Distributed clocks' }), { timeout: 5000 });
  const drop = expeditionsPage.getByRole('dialog', { name: 'Organise dropped card' });
  await expect(drop.getByRole('button', { name: 'Merge into one expedition' })).toBeVisible();
  await expeditionsPage.screenshot({ path: process.env.PROOF_DIR ? join(process.env.PROOF_DIR, 'drop-menu.png') : info.outputPath('drop-menu.png') });
  await drop.getByRole('button', { name: 'Add to thread', exact: true }).click();
  await expect(expeditionsPage.getByText('3 sessions')).toBeVisible();
  await expeditionsPage.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(expeditionsPage.getByText('2 sessions')).toBeVisible();
  await expect(expeditionsPage.getByRole('link', { name: 'Timestamps' })).toBeVisible();
  await expeditionsPage.getByRole('heading', { name: 'Timestamps' }).click({ modifiers: ['Shift'] });
  await expect(expeditionsPage.getByRole('checkbox', { name: 'Select Timestamps' })).toBeChecked();
  await expeditionsPage.keyboard.press('Escape');
  await expect(select).toBeFocused();
  await expeditionsPage.getByRole('heading', { name: 'Timestamps' }).click({ modifiers: ['Meta'] });
  await bar.getByRole('button', { name: 'Add to thread…' }).click();
  await expeditionsPage.getByRole('menuitem', { name: 'Distributed clocks' }).click();
  await expect(expeditionsPage.getByText('3 sessions')).toBeVisible();
  await expeditionsPage.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(expeditionsPage.getByText('2 sessions')).toBeVisible();
  // The toast only undoes the latest change; the earlier one is still in Recent changes.
  await expeditionsPage.getByRole('button', { name: /^Recent changes/ }).click();
  await expeditionsPage.getByRole('button', { name: /^Undo: Started a thread/ }).click();
  await expect(expeditionsPage.getByText('2 sessions')).toHaveCount(0);
  await expect(expeditionsPage.getByRole('link', { name: 'Clock drift' })).toBeVisible();
});

test('a merge chip moves visits to the earliest expedition and Undo restores both cards', async ({ openExtensionPage, readCapture }) => {
  const setup = await openExtensionPage('sidepanel.html');
  const expeditions = [expedition('late', 'Replica deletion', start + 500, { rootVisitId: 'late-visit',
    mergeSuggestions: [{ expeditionId: 'early', reason: 'Same topic' }] }),
  expedition('early', 'Replicated lists', start, { rootVisitId: 'early-visit' })];
  await seed(setup, { expeditions, visits: expeditions.map(({ id, title, rootVisitId, startedAt }) => ({
    id: rootVisitId!, title, startedAt, url: `https://learn.test/${id}`, canonicalUrl: `https://learn.test/${id}`,
    expeditionId: id, tabId: 1, parentVisitId: null, transition: 'typed', activeMs: 0, scrollDepth: 0, engagement: 'bounced',
  })) });
  const expeditionsPage = await openExtensionPage('expeditions.html');
  await expeditionsPage.getByRole('button', { name: 'Merge: Same topic as Replicated lists?' }).click({ timeout: 5000 });
  await expect(expeditionsPage.getByRole('link', { name: 'Replica deletion' })).toHaveCount(0);
  expect((await readCapture('visits')).map(({ expeditionId }) => expeditionId)).toEqual(['early', 'early']);
  await expeditionsPage.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(expeditionsPage.getByRole('link', { name: 'Replica deletion' })).toBeVisible();
  expect((await readCapture('visits')).map(({ expeditionId }) => expeditionId)).toEqual(['early', 'late']);
});

test('a merge can be undone from Recent changes after a reload, and a conflicting undo is refused', async ({ openExtensionPage, readCapture }, info) => {
  const setup = await openExtensionPage('sidepanel.html');
  const expeditions = [expedition('late', 'Replica deletion', start + 500, { rootVisitId: 'late-visit',
    mergeSuggestions: [{ expeditionId: 'early', reason: 'Same topic' }] }),
  expedition('early', 'Replicated lists', start, { rootVisitId: 'early-visit' }),
  expedition('lone', 'Gossip protocols', start + 9000)];
  await seed(setup, { expeditions, visits: expeditions.slice(0, 2).map(({ id, title, rootVisitId, startedAt }) => ({
    id: rootVisitId!, title, startedAt, url: `https://learn.test/${id}`, canonicalUrl: `https://learn.test/${id}`,
    expeditionId: id, tabId: 1, parentVisitId: null, transition: 'typed', activeMs: 0, scrollDepth: 0, engagement: 'bounced',
  })) });
  const expeditionsPage = await openExtensionPage('expeditions.html');
  await expeditionsPage.getByRole('button', { name: 'Merge: Same topic as Replicated lists?' }).click({ timeout: 5000 });
  await expect(expeditionsPage.getByRole('link', { name: 'Replica deletion' })).toHaveCount(0);
  await expeditionsPage.reload();
  const recent = expeditionsPage.getByRole('button', { name: /^Recent changes \(1\)/ });
  await recent.click();
  await expect(expeditionsPage.getByText(/^Merged/)).toBeVisible();
  await expeditionsPage.setViewportSize({ width: 1280, height: 800 });
  const shot = async (name: string) => {
    for (const scheme of ['light', 'dark'] as const) {
      await expeditionsPage.emulateMedia({ colorScheme: scheme });
      await expeditionsPage.screenshot({ path: process.env.PROOF_DIR ? join(process.env.PROOF_DIR, `${scheme}-${name}`) : info.outputPath(`${scheme}-${name}`) });
    }
  };
  await shot('recent-changes.png');
  await expeditionsPage.getByRole('button', { name: /^Undo: Merged/ }).click();
  await expect(expeditionsPage.getByRole('link', { name: 'Replica deletion' })).toBeVisible();
  expect((await readCapture('visits')).map(({ expeditionId }) => expeditionId)).toEqual(['early', 'late']);
  await expect(expeditionsPage.getByRole('button', { name: /^Recent changes/ })).toHaveCount(0);

  // A later change to the same expedition makes the earlier undo unsafe.
  for (const label of ['Mark as non-learning', 'Mark as learning']) {
    if (label === 'Mark as learning') await expeditionsPage.getByRole('button', { name: /Non-learning/ }).click();
    await expeditionsPage.getByRole('button', { name: 'Select', exact: true }).click();
    await expeditionsPage.getByRole('checkbox', { name: 'Select Gossip protocols' }).check();
    await expeditionsPage.getByRole('button', { name: label, exact: true }).click();
    await expect(expeditionsPage.getByRole('button', { name: 'Select', exact: true })).toBeEnabled();
  }
  await expeditionsPage.reload();
  await expeditionsPage.getByRole('button', { name: /^Recent changes/ }).click();
  await expeditionsPage.getByRole('button', { name: /^Undo: Marked “Gossip protocols” as non-learning/ }).click();
  await expect(expeditionsPage.getByRole('alert')).toContainText('a later change touched the same data');
  await shot('undo-refused.png');
});

test('opening field notes marks them seen and My notes survive reload beside them', async ({ openExtensionPage, readCapture }) => {
  const setup = await openExtensionPage('sidepanel.html');
  await seed(setup, { expeditions: [expedition('research:crdt', 'Tombstones in CRDTs', start, {
    drivingQuestion: 'How do replicated deletes work?', fieldNotes: '## Found\n\nDeletes use tombstones.', unseenNotes: 1,
  })] });
  const expeditionsPage = await openExtensionPage('expeditions.html');
  await expeditionsPage.getByRole('heading', { name: 'Tombstones in CRDTs' }).click({ timeout: 5000 });
  await expect(expeditionsPage.getByRole('heading', { name: 'Field notes' })).toBeVisible();
  await expect(expeditionsPage.getByText('Deletes use tombstones.')).toBeVisible();
  await expect.poll(async () => (await readCapture('expeditions'))[0]?.unseenNotes).toBeUndefined();
  await expeditionsPage.getByRole('button', { name: 'Write my notes' }).click();
  await expeditionsPage.getByLabel('My notes Markdown').fill('## My findings\n\nKeep the tombstone until every replica has seen it.');
  await expeditionsPage.getByRole('button', { name: 'Save my notes' }).click();
  await expect(expeditionsPage.getByRole('heading', { name: 'My findings' })).toBeVisible();
  await expeditionsPage.reload();
  await expect(expeditionsPage.getByText('Keep the tombstone until every replica has seen it.')).toBeVisible();
  await expect(expeditionsPage.getByText('Deletes use tombstones.')).toBeVisible(); // the generated notes are still there
  const [stored] = await readCapture('expeditions');
  expect(stored).toMatchObject({ myNotes: '## My findings\n\nKeep the tombstone until every replica has seen it.', fieldNotes: '## Found\n\nDeletes use tombstones.', userEdited: false });
  expect((await readCapture('corrections')).map(({ kind, targetIds }) => [kind, targetIds]))
    .toEqual([['my-notes', ['research:crdt']]]);
});

test('an Expedition shows questions, skipped branches, and Page details with a reopen link', async ({ context, fixtureUrl, openExtensionPage }, info) => {
  const url = fixtureUrl('learn.test', '/article.html');
  const page = await openReview(openExtensionPage, url);
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.reload();
  const search = page.getByRole('button', { name: 'How do CRDTs delete?' });
  const article = page.getByRole('button', { name: 'CRDT reference' });
  const skipped = page.getByRole('button', { name: '+2 skipped' });
  await expect(search).toBeVisible();
  await expect(article.getByText('Replicas use tombstones.')).toBeVisible();
  await expect(skipped).toBeVisible();
  await expect(async () => {
    const [articleBox, searchBox] = await Promise.all([article.boundingBox(), search.boundingBox()]);
    expect(articleBox, 'article layout').not.toBeNull();
    expect(searchBox, 'search layout').not.toBeNull();
    expect(articleBox!.x).toBeGreaterThan(searchBox!.x);
  }).toPass();
  const edges = page.locator('.react-flow__edge-path');
  await expect(edges).toHaveCount(2);
  await expect.poll(() => edges.evaluateAll((paths) => paths.map((path) => getComputedStyle(path).strokeDasharray)))
    .toEqual(['none', '6px, 4px']);
  await skipped.click();
  await expect(page.getByRole('button', { name: 'Unread blog' })).toBeVisible();
  await article.click();
  await expect(page.getByText('Keep markers until all replicas sync.')).toBeVisible();
  expect(requests.filter((url) => !url.startsWith('chrome-extension://'))).toEqual([]);
  await page.screenshot({ path: process.env.PROOF_DIR ? join(process.env.PROOF_DIR, 'expedition.png') : info.outputPath('expedition.png') });
  const [reopened] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Reopen page' }).click()]);
  await expect(reopened).toHaveURL(url);
});

test('rename, drag to move, and merge on the Expedition page use the correction log', async ({ fixtureUrl, openExtensionPage, readCapture }, info) => {
  const page = await openReview(openExtensionPage, fixtureUrl('learn.test', '/article.html'));
  await page.getByRole('button', { name: 'Rename expedition' }).click({ timeout: 5000 });
  await page.getByLabel('Expedition name').fill('Replicated deletes');
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Replicated deletes' })).toBeVisible();

  const article = page.getByRole('button', { name: 'CRDT reference' });
  await article.dragTo(page.getByText('Drop a trail card here to move it.'), { timeout: 5000 });
  let dialog = page.getByRole('dialog');
  await expect(dialog.getByText('CRDT reference')).toBeVisible();
  await dialog.getByRole('combobox', { name: 'Destination expedition' }).click();
  await page.getByRole('option', { name: 'Vector clocks' }).click();
  await page.screenshot({ path: process.env.PROOF_DIR ? join(process.env.PROOF_DIR, 'move-page.png') : info.outputPath('move-page.png') });
  await dialog.getByRole('button', { name: 'Move page' }).click();
  await expect(article).toHaveCount(0);

  await page.getByRole('button', { name: 'Merge expeditions' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Expedition to merge' }).click();
  await page.getByRole('option', { name: 'Replication basics' }).click();
  await dialog.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Replication primer' })).toBeVisible();
  expect((await readCapture('visits')).find(({ id }) => id === 'article')?.expeditionId).toBe('older');
  expect((await readCapture('expeditions')).map(({ id }) => id)).toEqual(['crdt', 'older']);
  expect((await readCapture('corrections')).map(({ kind }) => kind).sort()).toEqual(['merge', 'move', 'rename']);
});

async function openReview(openExtensionPage: (path: string) => Promise<BrowserPage>, url: string) {
  const setup = await openExtensionPage('sidepanel.html');
  const search = 'https://www.google.com/search?q=CRDTs';
  const visit: Visit = {
    id: 'search', url: search, canonicalUrl: search, title: 'Search', tabId: 1, parentVisitId: null, transition: 'search',
    startedAt: start, activeMs: 0, scrollDepth: 0, engagement: 'bounced', expeditionId: 'crdt',
  };
  await seed(setup, {
    expeditions: [
      expedition('crdt', 'Tombstones in CRDTs', start, { rootVisitId: visit.id,
        fieldNotes: `## Found\n\nDeletes use [markers](${url}).\n\n![Remote image](https://images.test/remote.png)` }),
      expedition('older', 'Vector clocks', start - 1000, { rootVisitId: 'clock' }),
      expedition('merge', 'Replication basics', start - 2000, { rootVisitId: 'basics' }),
    ],
    visits: [visit, { ...visit, id: 'article', url, canonicalUrl: url, title: 'CRDT reference', parentVisitId: 'search',
      startedAt: start + 1, activeMs: 65_000, engagement: 'read', transition: 'link' },
    { ...visit, id: 'blog', title: 'Unread blog', parentVisitId: 'search', startedAt: start + 2, transition: 'new-tab' },
    { ...visit, id: 'other', title: 'Unread reference', parentVisitId: 'blog', startedAt: start + 3, transition: 'link' },
    { ...visit, id: 'clock', title: 'Clock reference', expeditionId: 'older', engagement: 'skimmed', transition: 'link' },
    { ...visit, id: 'basics', title: 'Replication primer', expeditionId: 'merge', engagement: 'skimmed', transition: 'link' }],
    queries: [{ id: 'query', visitId: 'search', engine: 'google', q: 'How do CRDTs delete?', at: start, expeditionId: 'crdt' }],
    pages: [{ canonicalUrl: url, text: '', textHash: 'hash', summary: 'Replicas use tombstones.',
      takeaways: ['Keep markers until all replicas sync.'], embedding: null, pageKind: 'article', enrichedAt: start }],
  });
  return openExtensionPage('expedition.html?id=crdt');
}

async function seed(page: BrowserPage, rows: {
  expeditions: Expedition[]; visits?: Visit[]; pages?: Page[]; queries?: Query[];
}) {
  await page.evaluate(async (rows) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('trailmap');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(Object.keys(rows), 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        for (const [table, records] of Object.entries(rows)) {
          for (const row of records) tx.objectStore(table).put(row);
        }
      });
    } finally { db.close(); }
  }, rows);
}
