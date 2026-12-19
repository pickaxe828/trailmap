import { describe, expect, test } from 'bun:test';
import { checkDbVersions, dbVersionBlocks, lintFileSet, lintSource, recordDbVersions } from './rules';

const UI = 'packages/extension/src/entrypoints/expeditions/App.tsx';
const LOGIC = 'packages/extension/src/threads/match.ts';
const HTML = 'packages/extension/src/entrypoints/visits/index.html';
const CSS = 'packages/extension/src/ui/globals.css';
const RENDERER = 'packages/extension/src/trail/TrailGraphView.tsx';

const rules = (path: string, text: string) => lintSource(path, text).map(({ rule }) => rule);

describe('UI source rules', () => {
  test('inline style is reported in extension TSX, however it is written', () => {
    expect(rules(UI, '<Card style={{ padding: 4 }} />')).toEqual(['no-inline-style']);
    expect(rules(UI, '<Card style = {{ padding: 4 }} />')).toEqual(['no-inline-style']);
    expect(rules(UI, '<Card style="padding: 4" />')).toEqual(['no-inline-style']);
    expect(rules(UI, '<Card styleName="x" />')).toEqual([]);
  });

  test('raw div and span are reported', () => {
    expect(rules(UI, 'const a = <div className="p-2"><span>x</span></div>;')).toEqual(['no-raw-element', 'no-raw-element']);
    expect(rules(UI, "const d = { type: 'divider' as const };")).toEqual([]);
  });

  test('hex colours in code are reported, issue numbers in comments are not', () => {
    expect(rules(LOGIC, "const accent = '#ff8800';")).toEqual(['no-hard-coded-colour']);
    expect(rules(LOGIC, 'const c = `color: #fff`;')).toEqual(['no-hard-coded-colour']);
    expect(rules(LOGIC, '// Fixed in #141 and #abc\nconst x = 1; /* see #153 */')).toEqual([]);
    expect(rules(LOGIC, "const href = '/settings.html#diagnostics';")).toEqual([]);
  });

  test('selectors and fragments that happen to be hex are not colours', () => {
    expect(rules(LOGIC, "document.querySelector('#add');")).toEqual([]);
    expect(rules(UI, 'const a = <Link href="#face">Face</Link>;')).toEqual([]);
    expect(rules(LOGIC, "location.hash = '#bad';")).toEqual([]);
  });

  test('pixel values are reported, Tailwind spacing utilities are not', () => {
    expect(rules(UI, 'const t = <Text className="text-[13px]" />;')).toEqual(['no-pixel-value']);
    expect(rules(LOGIC, "const width = '240px';")).toEqual(['no-pixel-value']);
    expect(rules(LOGIC, "const offset = '-4px';")).toEqual(['no-pixel-value']);
    expect(rules(UI, 'const s = <HStack className="px-1.5 py-1 sm:px-3" />;')).toEqual([]);
  });

  test('JSX text is prose: quotes and comment markers in it hide nothing', () => {
    expect(rules(UI, "const a = <Text>Don't panic</Text>;\nconst c = '#123456';")).toEqual(['no-hard-coded-colour']);
    expect(rules(UI, "const a = <Text>Use /* to start</Text>;\nconst c = '#123456';")).toEqual(['no-hard-coded-colour']);
    expect(rules(UI, 'const a = <Text>Width is 12px, see #141</Text>;')).toEqual([]);
  });

  test('regex literals and self-closing tags are not taken for comments or strings', () => {
    expect(rules(LOGIC, "const q = /'/g;\n// Fixed in #141\nconst c = '#123456';")).toEqual(['no-hard-coded-colour']);
    expect(rules(LOGIC, "function f() { return /`/; }\nconst c = '#123456';")).toEqual(['no-hard-coded-colour']);
    expect(rules(UI, "const i = <Icon icon=\"close\" />; // #123\nconst c = '#123456';")).toEqual(['no-hard-coded-colour']);
    expect(rules(LOGIC, "const half = total / 2; const c = '#123456'; // n/a")).toEqual(['no-hard-coded-colour']);
  });

  test('ghost is reported on navigation, not on a labeled icon button', () => {
    expect(rules(UI, 'const b = <Button href="/visits.html" label="Visits" variant="ghost" />;')).toEqual(['no-ghost-navigation']);
    expect(rules(UI, 'const l = <Link\n  href={href}\n  variant="ghost"\n  onClick={() => go()}>Visits</Link>;')).toEqual(['no-ghost-navigation']);
    expect(rules(UI, "const l = <Link href={href} variant={quiet ? 'ghost' : 'accent'}>Visits</Link>;")).toEqual(['no-ghost-navigation']);
    expect(rules(UI, "const l = <Link href={href} onClick={() => go('a\"b')} variant=\"ghost\">Visits</Link>;")).toEqual(['no-ghost-navigation']);
    expect(rules(UI, 'const b = <IconButton label="Dismiss" icon={<Icon icon="close" />} variant="ghost" />;')).toEqual([]);
    expect(rules(UI, 'const b = <Button label="Undo" variant="ghost" onClick={() => undo()} />;')).toEqual([]);
  });

  test('test files and files outside the extension are not checked for UI rules', () => {
    expect(rules('packages/extension/src/entrypoints/expeditions/App.test.tsx', 'const a = <div style={{}} />;')).toEqual([]);
    expect(rules('e2e/site/page.ts', "const c = '#ffffff';")).toEqual([]);
  });

  test('a file that does not parse is reported, not skipped', () => {
    expect(rules(LOGIC, 'const = ;')).toEqual(['parse-error']);
  });

  test('findings carry the line number', () => {
    expect(lintSource(LOGIC, "const a = 1;\nconst b = '#ffffff';")[0]?.line).toBe(2);
  });
});

describe('lint-allow', () => {
  test('in a renderer exception file, a reasoned comment silences one rule on that line or the next', () => {
    expect(rules(RENDERER, "const c = '#ffffff'; // lint-allow no-hard-coded-colour -- Sigma needs hex")).toEqual([]);
    expect(rules(RENDERER, "// lint-allow no-hard-coded-colour -- Sigma needs hex\nconst c = '#ffffff';")).toEqual([]);
    expect(rules(RENDERER, "const c = '#ffffff'; // lint-allow no-hard-coded-colour")).toEqual(['no-hard-coded-colour']);
    expect(rules(RENDERER, "const c = '#ffffff'; // lint-allow no-pixel-value -- wrong rule")).toEqual(['no-hard-coded-colour']);
  });

  test('anywhere else it is itself a finding and silences nothing', () => {
    expect(rules(LOGIC, "const c = '#ffffff'; // lint-allow no-hard-coded-colour -- I want it")).toEqual(['no-hard-coded-colour', 'lint-allow-scope']);
  });
});

describe('extension pages make no remote requests', () => {
  test('remote asset URLs in page HTML are reported, other URLs are not', () => {
    expect(rules(HTML, '<script src="https://cdn.test/x.js"></script>')).toEqual(['no-remote-asset']);
    expect(rules(HTML, '<link rel="stylesheet" href="//cdn.test/x.css">')).toEqual(['no-remote-asset']);
    expect(rules(HTML, '<script type="module" src="./main.tsx"></script>')).toEqual([]);
    expect(rules(HTML, '<svg xmlns="http://www.w3.org/2000/svg"></svg>')).toEqual([]);
  });

  test('remote URLs in CSS imports and url() are reported', () => {
    expect(rules(CSS, '@layer a;\n@import url("https://fonts.test/a.css");')).toEqual(['no-remote-asset']);
    expect(rules(CSS, '@layer a;\n@import "//fonts.test/a.css";')).toEqual(['no-remote-asset']);
    expect(rules(CSS, '@layer a;\n@import "tailwindcss/theme.css";')).toEqual([]);
  });

  test('remote asset attributes and imports in TSX are reported, links to other sites are not', () => {
    expect(rules(UI, 'const i = <img src="https://cdn.test/a.png" alt="" />;')).toEqual(['no-remote-asset']);
    expect(rules(UI, 'const i = <img src={`//cdn.test/${name}.png`} alt="" />;')).toEqual(['no-remote-asset']);
    expect(rules(UI, "import x from 'https://cdn.test/x.js';")).toEqual(['no-remote-asset']);
    expect(rules(UI, 'const l = <Link href="https://github.test/trailmap">Source</Link>;')).toEqual([]);
    expect(rules(UI, 'const s = <svg xmlns="http://www.w3.org/2000/svg" />;')).toEqual([]);
  });

  test('inline styles in page HTML are reported', () => {
    expect(rules(HTML, '<body style="margin: 0">')).toEqual(['no-inline-style']);
    expect(rules(HTML, '<style>body { margin: 0 }</style>')).toEqual(['no-inline-style']);
  });
});

describe('globals.css', () => {
  test('the layer order comes before every import', () => {
    expect(rules(CSS, '/* order */\n@layer reset, theme;\n@import "tailwindcss/theme.css";')).toEqual([]);
    expect(rules(CSS, '@import "tailwindcss/theme.css";\n@layer reset, theme;')).toEqual(['layer-order-first']);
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
  const ci = '.github/workflows/ci.yml';

  test('run steps use Bun', () => {
    expect(rules(ci, '      - run: bun run test\n')).toEqual([]);
    expect(rules(ci, '      - run: npm ci\n      - run: |\n          pnpm build\n')).toEqual(['bun-only', 'bun-only']);
  });

  test('quoted commands and every block scalar form are checked', () => {
    expect(rules(ci, '      - run: "npm ci"\n')).toEqual(['bun-only']);
    expect(rules(ci, '      - run: |2\n          npm ci\n')).toEqual(['bun-only']);
    expect(rules(ci, '      - run: | # install\n          yarn\n')).toEqual(['bun-only']);
    expect(rules(ci, '      - run: >-\n          bun install\n          && npx playwright test\n')).toEqual(['bun-only']);
  });
});

describe('file set', () => {
  test('globals.css is the only stylesheet in extension source', () => {
    expect(lintFileSet([CSS, 'packages/extension/src/ui/Root.tsx'])).toEqual([]);
    expect(lintFileSet(['packages/extension/src/entrypoints/visits/visits.css']).map(({ rule }) => rule)).toEqual(['single-css-file']);
  });

  test('lockfiles of other package managers are reported', () => {
    expect(lintFileSet(['bun.lock'])).toEqual([]);
    expect(lintFileSet(['package-lock.json', 'packages/extension/yarn.lock', 'pnpm-lock.yaml']).map(({ rule }) => rule))
      .toEqual(['bun-only', 'bun-only', 'bun-only']);
  });
});

describe('Dexie version blocks', () => {
  const DB = `import { unifyMyNotes } from './unify-my-notes';
import { canonicalizeUrl } from '../capture/canonical';

const VISIT_INDEXES = 'id, url';

function stripDash(text: string) {
  return text.replace(/[-(]/g, '');
}

export function open() {
  const db = new Dexie(name);
  db.version(1).stores({
    visits: VISIT_INDEXES, // a comment; with a semicolon
  });
  db.version(2).stores({ pages: 'url' }).upgrade(async () => {
    await db.pages.toCollection().modify((page) => { page.x = stripDash(\`\${page.y})\`); page.u = canonicalizeUrl(page.u); });
  });
  db.version(3).stores({ notes: null }).upgrade((tx) => unifyMyNotes(tx))
  // A trailing comment is not part of version 3; 'db.version(99)' in a string is not a block.
  db.visits.hook('creating', () => {});
  return db;
}`;
  const HELPERS: Record<string, string> = {
    'packages/extension/src/db/unify-my-notes.ts': `import { joinNotes } from './join';
export async function unifyMyNotes(tx) { await joinNotes(tx); }`,
    'packages/extension/src/db/join.ts': `export function joinNotes(tx) { return tx.table('notes').toArray(); }`,
  };
  const read = (files: Record<string, string>) => (path: string) => files[path];

  test('each block is its whole statement, whatever the code inside it', () => {
    const blocks = dbVersionBlocks(DB, read(HELPERS));
    expect([...blocks.keys()]).toEqual([1, 2, 3]);
    expect(blocks.get(2)?.line).toBe(15);
  });

  test('formatting, quotes, trailing commas and comments are not edits', () => {
    const lock = recordDbVersions(DB, {}, read(HELPERS));
    expect(checkDbVersions(DB, lock, read(HELPERS))).toEqual([]);
    const reformatted = DB
      .replace("pages: 'url'", 'pages:   "url"')
      .replace('visits: VISIT_INDEXES, // a comment; with a semicolon', 'visits: VISIT_INDEXES /* moved */')
      .replace('.upgrade((tx) => unifyMyNotes(tx))', '.upgrade((tx) => unifyMyNotes(tx));');
    expect(checkDbVersions(reformatted, lock, read(HELPERS))).toEqual([]);
  });

  test('editing a block, or a helper it uses in db.ts or src/db/, is reported', () => {
    const lock = recordDbVersions(DB, {}, read(HELPERS));
    const edited = (text: string, files = HELPERS) =>
      checkDbVersions(text, lock, read(files)).map(({ message }) => message.slice(0, 11));
    expect(edited(DB.replace("pages: 'url'", "pages: 'url, at'"))).toEqual(['version(2) ']);
    expect(edited(DB.replace("text.replace(/[-(]/g, '')", "text.replace(/-/g, '')"))).toEqual(['version(2) ']);
    expect(edited(DB.replace("'id, url'", "'id, url, at'"))).toEqual(['version(1) ']);
    expect(edited(DB, { ...HELPERS, 'packages/extension/src/db/join.ts': 'export function joinNotes(tx) { return []; }' })).toEqual(['version(3) ']);
  });

  test('a new block must be recorded, and recording never rewrites an existing entry', () => {
    const lock = recordDbVersions(DB, {}, read(HELPERS));
    const next = DB.replace('  // A trailing', "  db.version(4).stores({ digests: 'id' });\n  // A trailing");
    expect(checkDbVersions(next, lock, read(HELPERS)).map(({ message }) => message.slice(0, 22))).toEqual(['version(4) is not reco']);
    const edited = next.replace("pages: 'url'", "pages: 'url, at'");
    expect(recordDbVersions(edited, lock, read(HELPERS))['2']).toBe(lock['2']);
    expect(Object.keys(recordDbVersions(next, lock, read(HELPERS)))).toEqual(['1', '2', '3', '4']);
  });

  test('a removed block is reported', () => {
    const lock = recordDbVersions(DB, {}, read(HELPERS));
    const removed = DB.replace(/ {2}db\.version\(2\)[\s\S]*?\n {2}\}\);\n/, '');
    expect(checkDbVersions(removed, lock, read(HELPERS)).map(({ message }) => message.slice(0, 22))).toEqual(['version(2) was removed']);
  });
});
