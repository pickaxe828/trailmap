/**
 * Mechanical project rules from AGENTS.md, checked by `bun run lint`.
 *
 * A line can opt out of one rule with a reasoned comment on the same or the previous line:
 *   // lint-allow no-hard-coded-colour -- Sigma takes hex colours only
 * The reason is required, so the exception is visible in review.
 */
import { createHash } from 'node:crypto';

export type Finding = { file: string; line: number; rule: string; message: string };
export type DbVersionLock = Record<string, string>;

export const DB_PATH = 'packages/extension/src/db/db.ts';
export const DB_LOCK_PATH = 'packages/extension/src/db/versions.lock.json';
const EXTENSION_SRC = 'packages/extension/src/';
const GLOBALS_CSS = `${EXTENSION_SRC}ui/globals.css`;
const OTHER_LOCKFILES = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml']);
const OTHER_PACKAGE_MANAGER = /(^|[\s;&|(])(npm|npx|pnpm|yarn)(\s|$)/;
const EXACT_VERSION = /^(\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?|workspace:\*)$/;
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const;

const HEX_COLOUR = /(?<![\w&/.#-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;
const PIXEL_VALUE = /(?<![\w.-])\d+(?:\.\d+)?px\b/g;
const RAW_ELEMENT = /<(div|span)[\s>/]/g;
const INLINE_STYLE = /\sstyle=\{/g;
const NAVIGATION_ELEMENT = /<(Button|Link)\b/g;
const ALLOW = /lint-allow\s+([\w-]+)\s+--\s+\S/g;

const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const isTest = (path: string) => /\.test\.[cm]?[jt]sx?$/.test(path);

/** Content rules for one file. `path` is repo-relative with forward slashes. */
export function lintSource(path: string, text: string): Finding[] {
  const findings: Finding[] = [];
  const add = (rule: string, index: number, message: string, source = text) =>
    findings.push({ file: path, line: lineAt(source, index), rule, message });
  const inExtension = path.startsWith(EXTENSION_SRC) && !isTest(path);

  if (inExtension && /\.tsx?$/.test(path)) {
    const code = mask(text, 'js');
    for (const m of code.matchAll(HEX_COLOUR)) add('no-hard-coded-colour', m.index, `Hard-coded colour ${m[0]}: use an Astryx token (var(--color-*)) or a Tailwind utility.`);
    for (const m of code.matchAll(PIXEL_VALUE)) add('no-pixel-value', m.index, `Pixel value ${m[0]}: use Astryx spacing props, a token or a Tailwind scale utility.`);
    if (path.endsWith('.tsx')) {
      for (const m of code.matchAll(INLINE_STYLE)) add('no-inline-style', m.index + 1, 'Inline style: use component props or Tailwind utilities.');
      for (const m of code.matchAll(RAW_ELEMENT)) add('no-raw-element', m.index, `Raw <${m[1]}>: use an Astryx layout or text component.`);
      for (const m of code.matchAll(NAVIGATION_ELEMENT)) {
        const tag = openingTag(code, m.index);
        if (/\shref=/.test(tag) && /\svariant=(?:"ghost"|'ghost'|\{\s*['"]ghost['"]\s*\})/.test(tag)) {
          add('no-ghost-navigation', m.index, `<${m[1]} href> with variant="ghost": navigation uses a visibly distinct Link (accent and/or underline).`);
        }
      }
    }
  }

  if (path.startsWith(EXTENSION_SRC) && /\.(html|css)$/.test(path)) {
    const code = mask(text, path.endsWith('.css') ? 'css' : 'html');
    for (const m of code.matchAll(/https?:\/\//g)) add('no-remote-asset', m.index, 'Remote URL in an extension page: bundle the asset (no CDNs, remote fonts or analytics).');
    if (path === GLOBALS_CSS) {
      const first = /@[\w-]+/.exec(code);
      if (first && first[0] !== '@layer') add('layer-order-first', first.index, 'The @layer order line must come before every @import in globals.css.');
    }
  }

  if (basename(path) === 'package.json') findings.push(...lintPackageJson(path, text));
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) findings.push(...lintWorkflow(path, text));

  const lines = text.split('\n');
  return findings.filter(({ line, rule }) => ![lines[line - 1], lines[line - 2]].some((l) => l !== undefined && allows(l, rule)));
}

/** Rules about which files exist. */
export function lintFileSet(paths: readonly string[]): Finding[] {
  const findings: Finding[] = [];
  for (const path of paths) {
    if (path.startsWith(EXTENSION_SRC) && path.endsWith('.css') && path !== GLOBALS_CSS) {
      findings.push({ file: path, line: 1, rule: 'single-css-file', message: `Only ${GLOBALS_CSS} may be a stylesheet: use Astryx props or Tailwind utilities.` });
    }
    if (OTHER_LOCKFILES.has(basename(path))) {
      findings.push({ file: path, line: 1, rule: 'bun-only', message: 'Another package manager\'s lockfile: this repo uses Bun only (bun.lock).' });
    }
  }
  return findings;
}

function lintPackageJson(path: string, text: string): Finding[] {
  let pkg: Record<string, unknown>;
  try { pkg = JSON.parse(text) as Record<string, unknown>; } catch { return [{ file: path, line: 1, rule: 'exact-versions', message: 'package.json does not parse.' }]; }
  const findings: Finding[] = [];
  const lineOf = (key: string, value: string) => {
    const index = text.search(new RegExp(`"${escape(key)}"\\s*:\\s*"${escape(value)}"`));
    return index < 0 ? 1 : lineAt(text, index);
  };
  for (const field of DEPENDENCY_FIELDS) {
    for (const [name, version] of Object.entries((pkg[field] ?? {}) as Record<string, string>)) {
      if (!EXACT_VERSION.test(version)) findings.push({ file: path, line: lineOf(name, version), rule: 'exact-versions', message: `${name}@${version}: pin an exact version (no ^, ~, ranges or tags).` });
    }
  }
  for (const [name, script] of Object.entries((pkg.scripts ?? {}) as Record<string, string>)) {
    if (OTHER_PACKAGE_MANAGER.test(script)) findings.push({ file: path, line: lineOf(name, script), rule: 'bun-only', message: `Script "${name}" calls npm, npx, pnpm or yarn: use bun or bunx.` });
  }
  return findings;
}

function lintWorkflow(path: string, text: string): Finding[] {
  const findings: Finding[] = [];
  let blockIndent = -1;
  text.split('\n').forEach((line, i) => {
    const indent = line.search(/\S/);
    if (blockIndent >= 0 && (indent > blockIndent || indent < 0)) {
      if (OTHER_PACKAGE_MANAGER.test(line)) findings.push({ file: path, line: i + 1, rule: 'bun-only', message: 'Workflow step calls npm, npx, pnpm or yarn: use bun or bunx.' });
      return;
    }
    blockIndent = -1;
    const run = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(line);
    if (!run) return;
    const command = run[2] ?? '';
    if (/^[|>][-+]?\s*$/.test(command)) blockIndent = indent;
    else if (OTHER_PACKAGE_MANAGER.test(command)) findings.push({ file: path, line: i + 1, rule: 'bun-only', message: 'Workflow step calls npm, npx, pnpm or yarn: use bun or bunx.' });
  });
  return findings;
}

/** Every `db.version(n)` statement in db.ts, keyed by n, with its text (comments removed). */
export function dbVersionBlocks(text: string): Map<number, { text: string; line: number }> {
  const code = mask(text, 'js');
  const blocks = new Map<number, { text: string; line: number }>();
  for (const m of code.matchAll(/\bdb\.version\((\d+)\)/g)) {
    blocks.set(Number(m[1]), { text: code.slice(m.index, statementEnd(code, m.index)), line: lineAt(code, m.index) });
  }
  return blocks;
}

const blockHash = (block: string) => createHash('sha256').update(block.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 16);

/** Fails when a recorded version block was edited or removed, or a block is not recorded yet. */
export function checkDbVersions(text: string, lock: DbVersionLock): Finding[] {
  const blocks = dbVersionBlocks(text);
  const findings: Finding[] = [];
  for (const version of Object.keys(lock)) {
    if (!blocks.has(Number(version))) findings.push({ file: DB_PATH, line: 1, rule: 'db-versions-frozen', message: `version(${version}) was removed. Existing version blocks stay forever; add version(n + 1) instead.` });
  }
  for (const [version, block] of blocks) {
    const recorded = lock[String(version)];
    if (recorded === undefined) {
      findings.push({ file: DB_PATH, line: block.line, rule: 'db-versions-frozen', message: `version(${version}) is not recorded in ${DB_LOCK_PATH}. Run \`bun run lint --record-db-versions\` once the new block is final.` });
    } else if (recorded !== blockHash(block.text)) {
      findings.push({ file: DB_PATH, line: block.line, rule: 'db-versions-frozen', message: `version(${version}) was edited. Never edit an existing version block: restore it and add version(n + 1).` });
    }
  }
  return findings;
}

/** Adds hashes for unrecorded blocks. Existing entries are never rewritten. */
export function recordDbVersions(text: string, lock: DbVersionLock): DbVersionLock {
  const next: DbVersionLock = { ...lock };
  for (const [version, block] of dbVersionBlocks(text)) next[String(version)] ??= blockHash(block.text);
  return Object.fromEntries(Object.entries(next).sort(([a], [b]) => Number(a) - Number(b)));
}

function allows(line: string, rule: string): boolean {
  for (const m of line.matchAll(ALLOW)) if (m[1] === rule) return true;
  return false;
}

const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replaces comments with spaces, keeping newlines and every offset. Strings are kept. */
function mask(text: string, kind: 'js' | 'css' | 'html'): string {
  const out = text.split('');
  const blank = (from: number, to: number) => { for (let i = from; i < to; i++) if (out[i] !== '\n') out[i] = ' '; };
  if (kind === 'html') {
    for (const m of text.matchAll(/<!--[\s\S]*?-->/g)) blank(m.index, m.index + m[0].length);
    return out.join('');
  }
  let quote: string | null = null;
  let previous = ''; // The last code character, to tell a regex literal from division.
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const next = text[i + 1];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote || (c === '\n' && quote !== '`')) quote = null;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      blank(i, stop);
      i = stop - 1;
    } else if (kind === 'js' && c === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      blank(i, stop);
      i = stop - 1;
    } else if (kind === 'js' && c === '/' && (previous === '' || '(,=:[!&|?{};'.includes(previous))) {
      i = regexEnd(text, i);
      previous = '/';
    } else {
      if (c === '"' || c === "'" || (kind === 'js' && c === '`')) quote = c;
      if (!/\s/.test(c)) previous = c;
    }
  }
  return out.join('');
}

/** The index of the closing `/` of the regex literal opening at `from` (or the line end). */
function regexEnd(text: string, from: number): number {
  let inClass = false;
  for (let i = from + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i++;
    else if (c === '\n') return i - 1;
    else if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) return i;
  }
  return text.length;
}

/** The end of the statement starting at `from`: the first `;` outside brackets and strings. */
function statementEnd(code: string, from: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = from; i < code.length; i++) {
    const c = code[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ';' && depth === 0) return i + 1;
  }
  return code.length;
}

/** The JSX opening tag that starts at `from`, up to its closing `>` outside braces and strings. */
function openingTag(code: string, from: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = from + 1; i < code.length; i++) {
    const c = code[i];
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (depth === 0 && (c === '"' || c === "'")) quote = c;
    else if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return code.slice(from, i + 1);
  }
  return code.slice(from);
}
