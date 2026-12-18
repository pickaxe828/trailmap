import { describe, expect, test } from 'bun:test';
import { checkDbVersions, dbVersionBlocks, lintFileSet, lintSource, recordDbVersions } from './rules';

const UI = 'packages/extension/src/entrypoints/expeditions/App.tsx';
const LOGIC = 'packages/extension/src/threads/match.ts';

const rules = (path: string, text: string) => lintSource(path, text).map(({ rule }) => rule);

describe('UI source rules', () => {
  test('inline style is reported in extension TSX', () => {
    expect(rules(UI, '<Card style={{ padding: 4 }} />')).toEqual(['no-inline-style']);
  });

  test('raw div and span are reported', () => {
    expect(rules(UI, 'return <div className="p-2"><span>x</span></div>;')).toEqual(['no-raw-element', 'no-raw-element']);
    expect(rules(UI, "{ type: 'divider' as const }")).toEqual([]);
  });

  test('hex colours in code are reported, issue numbers in comments are not', () => {
    expect(rules(LOGIC, "const accent = '#ff8800';")).toEqual(['no-hard-coded-colour']);
    expect(rules(LOGIC, 'const c = `color: #fff`;')).toEqual(['no-hard-coded-colour']);
    expect(rules(LOGIC, '// Fixed in #141 and #abc\nconst x = 1; /* see #153 */')).toEqual([]);
    expect(rules(LOGIC, "const href = '/settings.html#diagnostics';")).toEqual([]);
  });

  test('pixel values are reported, Tailwind spacing utilities are not', () => {
    expect(rules(UI, '<Text className="text-[13px]" />')).toEqual(['no-pixel-value']);
    expect(rules(LOGIC, "const width = '240px';")).toEqual(['no-pixel-value']);
    expect(rules(UI, '<HStack className="px-1.5 py-1 sm:px-3" />')).toEqual([]);
  });

  test('a URL inside a string is not taken for a comment', () => {
    expect(rules(LOGIC, "const u = 'https://example.test/a'; const c = '#123456';")).toEqual(['no-hard-coded-colour']);
  });

  test('a quote inside a regex literal does not hide later code', () => {
    expect(rules(LOGIC, "const q = /'/g;\n// Fixed in #141\nconst c = '#123456';")).toEqual(['no-hard-coded-colour']);
    expect(rules(LOGIC, "const half = total / 2; const c = '#123456'; // n/a")).toEqual(['no-hard-coded-colour']);
  });

  test('ghost is reported on navigation, not on a labeled icon button', () => {
    expect(rules(UI, '<Button href="/visits.html" label="Visits" variant="ghost" />')).toEqual(['no-ghost-navigation']);
    expect(rules(UI, '<Link\n  href={href}\n  variant="ghost"\n  onClick={() => go()}>Visits</Link>')).toEqual(['no-ghost-navigation']);
    expect(rules(UI, '<IconButton label="Dismiss" icon={<Icon icon="close" />} variant="ghost" />')).toEqual([]);
    expect(rules(UI, '<Button label="Undo" variant="ghost" onClick={() => undo()} />')).toEqual([]);
  });

  test('test files and files outside the extension are not checked for UI rules', () => {
    expect(rules('packages/extension/src/entrypoints/expeditions/App.test.tsx', '<div style={{}} />')).toEqual([]);
    expect(rules('e2e/site/page.ts', "const c = '#ffffff';")).toEqual([]);
  });

  test('a lint-allow comment with a reason silences one rule on that line or the next', () => {
    expect(rules(LOGIC, "const c = '#ffffff'; // lint-allow no-hard-coded-colour -- Sigma needs hex")).toEqual([]);
    expect(rules(LOGIC, "// lint-allow no-hard-coded-colour -- Sigma needs hex\nconst c = '#ffffff';")).toEqual([]);
    expect(rules(LOGIC, "const c = '#ffffff'; // lint-allow no-hard-coded-colour")).toEqual(['no-hard-coded-colour']);
    expect(rules(LOGIC, "const c = '#ffffff'; // lint-allow no-pixel-value -- wrong rule")).toEqual(['no-hard-coded-colour']);
  });

  test('findings carry the line number', () => {
    expect(lintSource(LOGIC, "const a = 1;\nconst b = '#ffffff';")[0]?.line).toBe(2);
  });
});

describe('extension pages make no remote requests', () => {
  test('remote URLs in page HTML and CSS are reported', () => {
    expect(rules('packages/extension/src/entrypoints/visits/index.html', '<script src="https://cdn.test/x.js"></script>')).toEqual(['no-remote-asset']);
    expect(rules('packages/extension/src/ui/globals.css', '@layer a;\n@import url("https://fonts.test/a.css");')).toEqual(['no-remote-asset']);
    expect(rules('packages/extension/src/entrypoints/visits/index.html', '<script type="module" src="./main.tsx"></script>')).toEqual([]);
  });
});

describe('globals.css', () => {
  test('the layer order comes before every import', () => {
    expect(rules('packages/extension/src/ui/globals.css', '/* order */\n@layer reset, theme;\n@import "tailwindcss/theme.css";')).toEqual([]);
    expect(rules('packages/extension/src/ui/globals.css', '@import "tailwindcss/theme.css";\n@layer reset, theme;')).toEqual(['layer-order-first']);
  });
});

describe('package.json', () => {
  const pkg = (deps: Record<string, string>, scripts: Record<string, string> = {}) =>
    JSON.stringify({ dependencies: deps, scripts });

  test('dependency versions are exact', () => {
    expect(rules('package.json', pkg({ zod: '4.6.7', '@trailmap/shared': 'workspace:*', x: '1.0.0-beta.2' }))).toEqual([]);
    expect(rules('packages/extension/package.json', pkg({ zod: '^4.6.7', dexie: '~4.4.7', y: 'latest' })))
      .toEqual(['exact-versions', 'exact-versions', 'exact-versions']);
  });

  test('scripts use Bun, never npm, npx, pnpm or yarn', () => {
    expect(rules('package.json', pkg({}, { e2e: 'bunx playwright test' }))).toEqual([]);
    expect(rules('package.json', pkg({}, { e2e: 'npx playwright test', i: 'yarn install' }))).toEqual(['bun-only', 'bun-only']);
  });
});

describe('workflows', () => {
  test('run steps use Bun', () => {
    expect(rules('.github/workflows/ci.yml', '      - run: bun run test\n')).toEqual([]);
    expect(rules('.github/workflows/ci.yml', '      - run: npm ci\n      - run: |\n          pnpm build\n')).toEqual(['bun-only', 'bun-only']);
  });
});

describe('file set', () => {
  test('globals.css is the only stylesheet in extension source', () => {
    expect(lintFileSet(['packages/extension/src/ui/globals.css', 'packages/extension/src/ui/Root.tsx'])).toEqual([]);
    expect(lintFileSet(['packages/extension/src/entrypoints/visits/visits.css']).map(({ rule }) => rule)).toEqual(['single-css-file']);
  });

  test('lockfiles of other package managers are reported', () => {
    expect(lintFileSet(['bun.lock'])).toEqual([]);
    expect(lintFileSet(['package-lock.json', 'packages/extension/yarn.lock', 'pnpm-lock.yaml']).map(({ rule }) => rule))
      .toEqual(['bun-only', 'bun-only', 'bun-only']);
  });
});

describe('Dexie version blocks', () => {
  const DB = `export function open() {
  const db = new Dexie(name);
  db.version(1).stores({
    visits: 'id, url', // a comment; with a semicolon
  });
  db.version(2).stores({ pages: 'url' }).upgrade(async () => {
    await db.pages.toCollection().modify((page) => { page.x = ')'; });
  });
  // A trailing comment is not part of version 2.
  db.visits.hook('creating', () => {});
  return db;
}`;

  test('each block is its whole statement', () => {
    const blocks = dbVersionBlocks(DB);
    expect([...blocks.keys()]).toEqual([1, 2]);
    expect(blocks.get(2)?.text.endsWith('});')).toBe(true);
    expect(blocks.get(2)?.text).not.toContain('trailing comment');
  });

  test('a recorded block that changes is reported, whitespace changes are not', () => {
    const lock = recordDbVersions(DB, {});
    expect(checkDbVersions(DB, lock)).toEqual([]);
    expect(checkDbVersions(DB.replace("visits: 'id, url'", "visits:   'id,   url'"), lock)).toEqual([]);
    expect(checkDbVersions(DB.replace("pages: 'url'", "pages: 'url, at'"), lock).map(({ rule, message }) => [rule, message.slice(0, 20)]))
      .toEqual([['db-versions-frozen', 'version(2) was edite']]);
  });

  test('a new block must be recorded, and recording never rewrites an existing entry', () => {
    const lock = recordDbVersions(DB, {});
    const next = DB.replace('  // A trailing', "  db.version(3).stores({ digests: 'id' });\n  // A trailing");
    expect(checkDbVersions(next, lock).map(({ message }) => message.slice(0, 22))).toEqual(['version(3) is not reco']);
    const edited = next.replace("pages: 'url'", "pages: 'url, at'");
    expect(recordDbVersions(edited, lock)['2']).toBe(lock['2']);
    expect(Object.keys(recordDbVersions(next, lock))).toEqual(['1', '2', '3']);
  });

  test('a removed block is reported', () => {
    const lock = recordDbVersions(DB, {});
    const removed = DB.replace(/ {2}db\.version\(2\)[\s\S]*?\n {2}\}\);\n/, '');
    expect(checkDbVersions(removed, lock).map(({ message }) => message.slice(0, 22))).toEqual(['version(2) was removed']);
  });
});
