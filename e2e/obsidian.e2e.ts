import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, seedCapture, test as base } from './fixtures';
import { signInToMockChatGpt, test } from './model-fixtures';

base('Obsidian sync waits for the companion, but both settings exports download', async ({ openExtensionPage }, info) => {
  const settings = await openExtensionPage('settings.html#obsidian');
  await expect(settings.getByText('Obsidian sync is waiting for the companion.')).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Save vault folder' })).toBeDisabled();
  await settings.screenshot({ path: join(process.env.PROOF_DIR ?? info.outputDir, 'sync-waiting.png') });

  await settings.getByRole('tab', { name: 'Exports' }).click();
  for (const [label, filename] of [
    ['Export all as Markdown (zip)', 'trailmap-markdown.zip'], ['Export JSON dump', 'trailmap.json'],
  ] as const) {
    const started = settings.waitForEvent('download');
    await settings.getByRole('button', { name: label }).click();
    const download = await started;
    expect(download.suggestedFilename()).toBe(filename);
    const data = await readFile((await download.path())!);
    if (filename.endsWith('.zip')) expect(data.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    else expect(JSON.parse(data.toString()).tables).toMatchObject({ expeditions: [], concepts: [], visits: [] });
  }
});

base.describe('with the installed companion', () => {
  base.use({ companionInstalled: true });

  base('the living note links to every session note in the selected vault', async ({ openExtensionPage, companionDataDir }) => {
    const setup = await openExtensionPage('sidepanel.html');
    const vault = join(companionDataDir, 'test-vault');
    await mkdir(vault);
    const at = Date.UTC(2025, 5, 18, 12);
    const sessions = ['Replication basics', 'Replicated deletes', 'Tombstone cleanup'];
    await seedCapture(setup, {
      threads: [{ id: 'replicas', title: 'Replicated lists', status: 'dormant', question: null, lastActiveAt: at,
        livingNote: 'Deletes converge when replicas retain tombstones.', conceptIds: [], centroid: null }],
      expeditions: sessions.map((title, i) => ({ id: `session-${i}`, title, kind: 'learning', userEdited: false,
        threadId: 'replicas', startedAt: at + i * 1000 - 4000, endedAt: at + i * 1000 - 3000, drivingQuestion: null,
        fieldNotes: i === 0 ? null : `Notes for ${title}` })),
    });
    const settings = await openExtensionPage('settings.html#obsidian');
    await settings.getByRole('textbox', { name: 'Obsidian vault folder path' }).fill(vault);
    await settings.getByRole('button', { name: 'Save vault folder' }).click();
    const hash = (id: string) => createHash('sha256').update(id).digest('hex');
    const filename = `trailmap-thread-${hash('replicas')}.md`;
    const load = () => readFile(join(vault, filename), 'utf8').catch(() => '');
    await expect.poll(load).toContain('Deletes converge when replicas retain tombstones.');
    const note = await load();
    for (const [i, title] of sessions.entries()) {
      const target = `trailmap-expedition-${hash(`session-${i}`)}`;
      expect(note).toContain(`[[${target}|${title}]]`);
      expect(await readFile(join(vault, `${target}.md`), 'utf8')).toContain(`# ${title}`);
    }
  });
});

test.describe('with the installed companion and a mock model', () => {
  test.use({ companionInstalled: true });

  test('wrapping up and editing an Expedition syncs the same note with a link to a visible Concept', async ({
    context, openExtensionPage, fixtureUrl, readCapture, companionDataDir,
  }, info) => {
    const vault = join(companionDataDir, 'test-vault');
    await mkdir(vault);
    const settings = await openExtensionPage('settings.html#obsidian');
    const folder = settings.getByRole('textbox', { name: 'Obsidian vault folder path' });
    await expect(folder).toBeEnabled();
    await folder.fill(join(vault, 'missing'));
    await settings.getByRole('button', { name: 'Save vault folder' }).click();
    await expect(settings.getByText('Enter the full path to an existing, writable folder.')).toBeVisible();
    await folder.fill(vault);
    await settings.getByRole('button', { name: 'Save vault folder' }).click();
    await expect(settings.getByText('Obsidian sync is up to date.')).toBeVisible();

    const panel = await openExtensionPage('sidepanel.html');
    await settings.getByRole('tab', { name: 'Model providers' }).click();
    await signInToMockChatGpt(context, settings);
    const article = await context.newPage();
    await article.goto(fixtureUrl('learn.test', '/content/article.html'));
    await expect.poll(async () => (await readCapture('pages')).some(({ text }) => text.length > 0)).toBe(true);
    await article.locator('#highlight').selectText();
    await expect.poll(async () => (await readCapture('visits')).find(({ url }) => url === article.url())?.engagement).toBe('read');
    await panel.getByRole('button', { name: /^Wrap up expedition/ }).first().click();

    const findNote = async (kind: string) => (await readdir(vault)).find((name) => name.startsWith(`trailmap-${kind}-`) && name.endsWith('.md'));
    const readNote = async (kind: string) => {
      const filename = await findNote(kind);
      return filename ? readFile(join(vault, filename), 'utf8') : '';
    };
    await expect.poll(() => readNote('expedition'), { timeout: 45_000 }).toContain('## Key ideas');
    await expect.poll(() => readNote('concept'), { timeout: 45_000 }).toContain('# Tombstone');
    const conceptPath = (await findNote('concept'))!;
    await expect.poll(() => readNote('expedition')).toContain(`[[${conceptPath.slice(0, -3)}|Tombstone]]`);
    expect(await readNote('expedition')).toContain('title: "How replicated lists delete items"');
    expect(await readNote('expedition')).toContain(`sourceUrls: ["${fixtureUrl('learn.test', '/replicated-lists?chapter=2')}"]`);

    const [expedition] = await readCapture('expeditions');
    const originalPath = (await findNote('expedition'))!;
    const expeditionPage = await openExtensionPage(`expedition.html?id=${encodeURIComponent(expedition!.id)}`);
    await expeditionPage.getByRole('button', { name: 'Write my notes' }).click();
    await expeditionPage.getByRole('textbox', { name: 'My notes Markdown' }).fill('## Manual edit\n\nKeep this observation.');
    await expeditionPage.getByRole('button', { name: 'Save my notes' }).click();
    await expect.poll(() => readFile(join(vault, originalPath), 'utf8')).toContain('Keep this observation.');

    await settings.getByRole('tab', { name: 'Exports' }).click();
    const zipStarted = settings.waitForEvent('download');
    await settings.getByRole('button', { name: 'Export all as Markdown (zip)' }).click();
    const zip = await zipStarted;
    expect(execFileSync('unzip', ['-p', (await zip.path())!, originalPath], { encoding: 'utf8' })).toBe(await readNote('expedition'));
    expect(execFileSync('unzip', ['-p', (await zip.path())!, conceptPath], { encoding: 'utf8' })).toBe(await readNote('concept'));
    await settings.getByRole('tab', { name: 'Obsidian sync' }).click();
    await expect(settings.getByText('Obsidian sync is up to date.')).toBeVisible();
    await settings.screenshot({ path: join(process.env.PROOF_DIR ?? info.outputDir, 'sync-settings.png') });

    // Forgetting the only page removes the Concept's note; the Expedition keeps My notes, so its note stays.
    const unrelated = join(vault, 'Personal.md');
    await writeFile(unrelated, '# Personal note');
    await panel.getByRole('tree').getByRole('button', { name: /^Actions for/ }).click();
    await panel.getByRole('menuitem', { name: 'Forget page' }).click();
    await panel.getByRole('alertdialog').getByRole('button', { name: 'Forget page' }).click();
    await expect.poll(() => readdir(vault)).toEqual(['Personal.md', originalPath]);
    expect(await readFile(join(vault, originalPath), 'utf8')).toContain('Keep this observation.');
    // Forgetting the Expedition removes the rest. The reconciler prunes its copies, not unrelated files.
    expect(await panel.evaluate(async (expeditionId) => chrome.runtime.sendMessage({
      type: 'trailmap.correction', action: 'forget-expedition', expeditionId,
    }), expedition!.id)).toBe(true);
    await expect.poll(() => readdir(vault)).toEqual(['Personal.md']);
    expect(await readFile(unrelated, 'utf8')).toBe('# Personal note');
  });
});
