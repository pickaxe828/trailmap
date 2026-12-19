/**
 * Mechanical project rules from AGENTS.md, checked by `bun run lint`.
 *
 * TypeScript and TSX are parsed with @babel/parser, so comments, strings, regex literals and JSX text
 * are told apart by the parser, not by hand. HTML and CSS are checked with patterns after their
 * comments are blanked.
 *
 * In a renderer exception file (RENDERER_EXCEPTION_FILES, the exceptions in docs/areas/ui.md), a line
 * can opt out of one rule with a reasoned comment on the same or the previous line:
 *   // lint-allow no-hard-coded-colour -- Sigma takes hex colours only
 * Anywhere else `lint-allow` is itself a finding: add the file to the list, in review, first.
 */
import { createHash } from 'node:crypto';
import { parse } from '@babel/parser';

export type Finding = { file: string; line: number; rule: string; message: string };
export type DbVersionLock = Record<string, string>;
/** Reads a repo-relative file, or returns undefined when it does not exist. */
export type ReadFile = (path: string) => string | undefined;

export const DB_PATH = 'packages/extension/src/db/db.ts';
export const DB_LOCK_PATH = 'packages/extension/src/db/versions.lock.json';
const DB_DIR = 'packages/extension/src/db/';
const EXTENSION_SRC = 'packages/extension/src/';
const GLOBALS_CSS = `${EXTENSION_SRC}ui/globals.css`;
const RENDERER_EXCEPTION_FILES = new Set([
  `${EXTENSION_SRC}trail/TrailGraphView.tsx`,
  `${EXTENSION_SRC}concepts/map/ConceptMap.tsx`,
  `${EXTENSION_SRC}onboarding/useTour.tsx`,
  `${EXTENSION_SRC}onboarding/TourTooltip.tsx`,
]);
const OTHER_LOCKFILES = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml']);
const OTHER_PACKAGE_MANAGER = /(^|[\s;&|("'`])(npm|npx|pnpm|yarn)(?=[\s;&|)"'`]|$)/;
const BUN_ONLY = 'calls npm, npx, pnpm or yarn: use bun or bunx.';
const EXACT_VERSION = /^(\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?|workspace:\*)$/;
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const;

const HEX_COLOUR = /(?<![\w&/.#-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;
const PIXEL_VALUE = /(?<![\w.])-?\d+(?:\.\d+)?px\b/g;
const REMOTE_URL = /^\s*(?:https?:)?\/\//;
/** Attributes that make the page load what they point at. `href` loads only on <link>. */
const ASSET_ATTRIBUTES = new Set(['src', 'srcSet', 'srcset', 'poster', 'data']);
/** Calls and properties where a `#word` string is a selector or a URL fragment, not a colour. */
const SELECTOR_CALLS = new Set(['querySelector', 'querySelectorAll', 'closest', 'matches', 'locator']);
const FRAGMENT_NAMES = new Set(['href', 'hash', 'to']);
const ALLOW = /lint-allow\s+([\w-]+)\s+--\s+\S/g;

const MESSAGES = {
  colour: (hex: string) => `Hard-coded colour ${hex}: use an Astryx token (var(--color-*)) or a Tailwind utility.`,
  pixel: (px: string) => `Pixel value ${px}: use Astryx spacing props, a token or a Tailwind scale utility.`,
  style: 'Inline style: use component props or Tailwind utilities.',
  remote: 'Remote URL loaded by an extension page: bundle the asset (no CDNs, remote fonts or analytics).',
};

const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const isTest = (path: string) => /\.test\.[cm]?[jt]sx?$/.test(path);
const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Content rules for one file. `path` is repo-relative with forward slashes. */
export function lintSource(path: string, text: string): Finding[] {
  const findings: Finding[] = [];
  const add = (rule: string, index: number, message: string) => findings.push({ file: path, line: lineAt(text, index), rule, message });
  const inExtension = path.startsWith(EXTENSION_SRC) && !isTest(path);

  if (inExtension && /\.tsx?$/.test(path)) lintScript(path, text, add);
  if (inExtension && path.endsWith('.html')) lintHtml(mask(text, 'html'), add);
  if (inExtension && path.endsWith('.css')) lintCss(path, mask(text, 'css'), add);
  if (basename(path) === 'package.json') findings.push(...lintPackageJson(path, text));
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) findings.push(...lintWorkflow(path, text));

  return applyAllows(path, text, findings);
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

type Add = (rule: string, index: number, message: string) => void;

function lintScript(path: string, text: string, add: Add): void {
  const ast = parseScript(path, text);
  if (!ast) return add('parse-error', 0, 'Could not parse this file, so lint checked nothing in it.');
  const tsx = path.endsWith('.tsx');
  walk(ast, (node, ancestors) => {
    const parent = ancestors.at(-1);
    if (node.type === 'StringLiteral' || node.type === 'TemplateElement') {
      if (parent?.type === 'ImportDeclaration' || parent?.type === 'ExportNamedDeclaration' || parent?.type === 'ExportAllDeclaration') {
        if (REMOTE_URL.test(String(node.value))) add('no-remote-asset', node.start, MESSAGES.remote);
        return;
      }
      if (isTypePosition(ancestors)) return;
      const source = text.slice(node.start, node.end);
      if (!isSelectorOrFragment(node, ancestors)) {
        for (const m of source.matchAll(HEX_COLOUR)) add('no-hard-coded-colour', node.start + m.index, MESSAGES.colour(m[0]));
      }
      for (const m of source.matchAll(PIXEL_VALUE)) add('no-pixel-value', node.start + m.index, MESSAGES.pixel(m[0]));
    }
    if (!tsx || node.type !== 'JSXOpeningElement') return;
    const name = jsxName(node);
    const attributes = jsxAttributes(node);
    if (name === 'div' || name === 'span') add('no-raw-element', node.start, `Raw <${name}>: use an Astryx layout or text component.`);
    const style = attributes.get('style');
    if (style) add('no-inline-style', style.start, MESSAGES.style);
    for (const [attribute, value] of attributes) {
      const loads = ASSET_ATTRIBUTES.has(attribute) || (attribute === 'href' && name === 'link');
      if (loads && strings(value).some((s) => REMOTE_URL.test(s))) add('no-remote-asset', value.start, MESSAGES.remote);
    }
    const variant = attributes.get('variant');
    if ((name === 'Button' || name === 'Link') && attributes.has('href') && variant && strings(variant).includes('ghost')) {
      add('no-ghost-navigation', node.start, `<${name} href> with variant ghost: navigation uses a visibly distinct Link (accent and/or underline).`);
    }
  });
}

function lintHtml(code: string, add: Add): void {
  const tags = /<([a-zA-Z][\w-]*)\b[^>]*>/g;
  for (const tag of code.matchAll(tags)) {
    const element = tag[1]!.toLowerCase();
    if (element === 'style') add('no-inline-style', tag.index, 'A <style> element: put styles in Tailwind utilities, not the page.');
    for (const attribute of tag[0].matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      const name = attribute[1]!.toLowerCase();
      const value = attribute[2] ?? attribute[3] ?? attribute[4] ?? '';
      const at = tag.index + attribute.index + 1;
      if (name === 'style') add('no-inline-style', at, MESSAGES.style);
      if ((ASSET_ATTRIBUTES.has(name) || (name === 'href' && element === 'link')) && REMOTE_URL.test(value)) add('no-remote-asset', at, MESSAGES.remote);
    }
  }
}

function lintCss(path: string, code: string, add: Add): void {
  for (const m of code.matchAll(/url\(\s*["']?\s*(?:https?:)?\/\/|@import\s+["']\s*(?:https?:)?\/\//g)) add('no-remote-asset', m.index, MESSAGES.remote);
  if (path === GLOBALS_CSS) {
    const first = /@[\w-]+/.exec(code);
    if (first && first[0] !== '@layer') add('layer-order-first', first.index, 'The @layer order line must come before every @import in globals.css.');
  }
}

function lintPackageJson(path: string, text: string): Finding[] {
  let pkg: Record<string, unknown>;
  try { pkg = JSON.parse(text) as Record<string, unknown>; } catch { return [{ file: path, line: 1, rule: 'parse-error', message: 'package.json does not parse.' }]; }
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
    if (OTHER_PACKAGE_MANAGER.test(script)) findings.push({ file: path, line: lineOf(name, script), rule: 'bun-only', message: `Script "${name}" ${BUN_ONLY}` });
  }
  return findings;
}

function lintWorkflow(path: string, text: string): Finding[] {
  const findings: Finding[] = [];
  const report = (line: number) => findings.push({ file: path, line, rule: 'bun-only', message: `Workflow step ${BUN_ONLY}` });
  let blockIndent = -1;
  text.split('\n').forEach((line, i) => {
    const indent = line.search(/\S/);
    if (blockIndent >= 0 && (indent > blockIndent || indent < 0)) {
      if (OTHER_PACKAGE_MANAGER.test(line)) report(i + 1);
      return;
    }
    blockIndent = -1;
    const run = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(line);
    if (!run) return;
    const command = run[2] ?? '';
    if (/^[|>][-+0-9]*\s*(#.*)?$/.test(command)) blockIndent = indent;
    else if (OTHER_PACKAGE_MANAGER.test(command)) report(i + 1);
  });
  return findings;
}

function applyAllows(path: string, text: string, findings: Finding[]): Finding[] {
  const lines = text.split('\n');
  const mayAllow = RENDERER_EXCEPTION_FILES.has(path);
  const allowed = ({ line, rule }: Finding) =>
    mayAllow && [lines[line - 1], lines[line - 2]].some((l) => l !== undefined && [...l.matchAll(ALLOW)].some((m) => m[1] === rule));
  const kept = findings.filter((finding) => !allowed(finding));
  if (!mayAllow && path.startsWith(EXTENSION_SRC)) {
    lines.forEach((l, i) => {
      if (/lint-allow\s+[\w-]+/.test(l)) kept.push({ file: path, line: i + 1, rule: 'lint-allow-scope', message: 'lint-allow is only for the renderer exceptions in docs/areas/ui.md (RENDERER_EXCEPTION_FILES in scripts/lint/rules.ts).' });
    });
  }
  return kept;
}

// ---------- Dexie version blocks ----------

type Block = { text: string; line: number; fingerprint: string };

/**
 * Every `db.version(n)` statement in db.ts, keyed by n. Its fingerprint covers the statement's syntax
 * tree (so formatting, quotes, trailing commas and comments do not count) and every helper it uses
 * that is declared in db.ts or in another file in src/db/. Helpers imported from elsewhere are live
 * code and are not frozen.
 */
export function dbVersionBlocks(text: string, read: ReadFile): Map<number, Block> {
  const ast = parseScript(DB_PATH, text);
  if (!ast) throw new Error(`${DB_PATH} does not parse.`);
  const blocks = new Map<number, Block>();
  walk(ast, (node, ancestors) => {
    if (node.type !== 'CallExpression') return;
    const callee = node.callee as Node;
    const [argument] = node.arguments as Node[];
    if (callee.type !== 'MemberExpression' || (callee.object as Node).type !== 'Identifier' || (callee.object as Node).name !== 'db') return;
    if ((callee.property as Node).name !== 'version' || argument?.type !== 'NumericLiteral') return;
    const statement = [...ancestors].reverse().find((a) => /Statement$|Declaration$/.test(a.type)) ?? node;
    const helpers = new Map<string, string>();
    collectHelpers(statement, DB_PATH, ast, read, helpers);
    const fingerprint = createHash('sha256')
      .update([canonical(statement), ...[...helpers].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}\n${value}`)].join('\n'))
      .digest('hex')
      .slice(0, 16);
    blocks.set(Number(argument.value), { text: text.slice(statement.start, statement.end), line: lineAt(text, statement.start), fingerprint });
  });
  return blocks;
}

/** Fails when a recorded version block was edited or removed, or a block is not recorded yet. */
export function checkDbVersions(text: string, lock: DbVersionLock, read: ReadFile): Finding[] {
  const findings: Finding[] = [];
  const add = (line: number, message: string) => findings.push({ file: DB_PATH, line, rule: 'db-versions-frozen', message });
  if (!parseScript(DB_PATH, text)) return [{ file: DB_PATH, line: 1, rule: 'parse-error', message: `${DB_PATH} does not parse, so its version blocks were not checked.` }];
  const blocks = dbVersionBlocks(text, read);
  for (const version of Object.keys(lock)) {
    if (!blocks.has(Number(version))) add(1, `version(${version}) was removed. Existing version blocks stay forever; add version(n + 1) instead.`);
  }
  for (const [version, block] of blocks) {
    const recorded = lock[String(version)];
    if (recorded === undefined) add(block.line, `version(${version}) is not recorded in ${DB_LOCK_PATH}. Run \`bun run lint --record-db-versions\` once the new block is final.`);
    else if (recorded !== block.fingerprint) add(block.line, `version(${version}) or a helper it uses in ${DB_DIR} was edited. Restore it and add version(n + 1); copy a shared helper before changing it.`);
  }
  return findings;
}

/** Adds fingerprints for unrecorded blocks. Existing entries are never rewritten. */
export function recordDbVersions(text: string, lock: DbVersionLock, read: ReadFile): DbVersionLock {
  const next: DbVersionLock = { ...lock };
  for (const [version, block] of dbVersionBlocks(text, read)) next[String(version)] ??= block.fingerprint;
  return Object.fromEntries(Object.entries(next).sort(([a], [b]) => Number(a) - Number(b)));
}

/** Adds to `out` the canonical text of each top-level declaration `node` uses, following them in turn. */
function collectHelpers(node: Node, file: string, ast: Node, read: ReadFile, out: Map<string, string>, parsed = new Map([[file, ast]])): void {
  const { declarations, imports } = topLevel(ast);
  for (const name of identifiers(node)) {
    const declaration = declarations.get(name);
    if (declaration) {
      const key = `${file}#${name}`;
      if (out.has(key)) continue;
      out.set(key, canonical(declaration));
      collectHelpers(declaration, file, ast, read, out, parsed);
      continue;
    }
    const imported = imports.get(name);
    if (!imported || !imported.source.startsWith('./')) continue;
    const target = `${file.slice(0, file.lastIndexOf('/') + 1)}${imported.source.slice(2)}.ts`;
    if (!target.startsWith(DB_DIR)) continue;
    let targetAst = parsed.get(target);
    if (!targetAst) {
      const source = read(target);
      targetAst = source === undefined ? undefined : parseScript(target, source) ?? undefined;
      if (!targetAst) { out.set(`${target}#missing`, 'missing'); continue; }
      parsed.set(target, targetAst);
    }
    const exported = topLevel(targetAst).declarations.get(imported.name);
    const key = `${target}#${imported.name}`;
    if (!exported || out.has(key)) continue;
    out.set(key, canonical(exported));
    collectHelpers(exported, target, targetAst, read, out, parsed);
  }
}

function topLevel(ast: Node): { declarations: Map<string, Node>; imports: Map<string, { source: string; name: string }> } {
  const declarations = new Map<string, Node>();
  const imports = new Map<string, { source: string; name: string }>();
  for (const raw of (ast.program as Node).body as Node[]) {
    const statement = raw.type === 'ExportNamedDeclaration' && raw.declaration ? (raw.declaration as Node) : raw;
    if (statement.type === 'ImportDeclaration') {
      if (statement.importKind === 'type') continue;
      for (const specifier of statement.specifiers as Node[]) {
        if (specifier.importKind === 'type') continue;
        const imported = specifier.imported as Node | undefined;
        imports.set((specifier.local as Node).name as string, { source: (statement.source as Node).value as string, name: (imported?.name as string) ?? 'default' });
      }
    } else if ((statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') && statement.id) {
      declarations.set((statement.id as Node).name as string, statement);
    } else if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations as Node[]) {
        const id = declarator.id as Node;
        if (id.type === 'Identifier') declarations.set(id.name as string, declarator);
      }
    }
  }
  return { declarations, imports };
}

/** Names `node` reads: identifiers that are not property names, object keys or type annotations. */
function identifiers(node: Node): Set<string> {
  const names = new Set<string>();
  walk(node, (child, ancestors) => {
    if (child.type !== 'Identifier') return;
    const parent = ancestors.at(-1);
    if (parent && (parent.type === 'MemberExpression' || parent.type === 'OptionalMemberExpression') && parent.property === child && !parent.computed) return;
    if (parent && (parent.type === 'ObjectProperty' || parent.type === 'ObjectMethod') && parent.key === child && !parent.computed && !parent.shorthand) return;
    if (isTypePosition(ancestors)) return;
    names.add(child.name as string);
  });
  return names;
}

const IGNORED_KEYS = new Set(['start', 'end', 'loc', 'range', 'extra', 'leadingComments', 'trailingComments', 'innerComments', 'comments', 'tokens', 'raw']);

/** The node's syntax tree as text, without positions, comments or source formatting. */
function canonical(node: Node): string {
  return JSON.stringify(node, (key, value) => {
    if (IGNORED_KEYS.has(key)) return undefined;
    if (key === 'value' && value && typeof value === 'object' && 'cooked' in value) return value.cooked;
    return value;
  });
}

// ---------- Shared parsing helpers ----------

type Node = { type: string; start: number; end: number; [key: string]: unknown };

function parseScript(path: string, text: string): Node | null {
  try {
    return parse(text, {
      sourceType: 'module',
      plugins: path.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'],
    }) as unknown as Node;
  } catch {
    return null;
  }
}

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && typeof (value as Node).type === 'string';

/** Visits every node below `root` with its ancestors, outermost first. Comments are not nodes here. */
function walk(root: Node, visit: (node: Node, ancestors: readonly Node[]) => void, ancestors: Node[] = []): void {
  visit(root, ancestors);
  ancestors.push(root);
  for (const [key, value] of Object.entries(root)) {
    if (IGNORED_KEYS.has(key)) continue;
    if (Array.isArray(value)) for (const item of value) { if (isNode(item)) walk(item, visit, ancestors); }
    else if (isNode(value)) walk(value, visit, ancestors);
  }
  ancestors.pop();
}

/** Inside a type (annotation, alias, interface, literal type), where strings and names are not values. */
const isTypePosition = (ancestors: readonly Node[]) => ancestors.some((a) => /^TS\w*(Type|Interface)/.test(a.type));

function jsxName(element: Node): string {
  const name = element.name as Node;
  return name.type === 'JSXIdentifier' ? (name.name as string) : '';
}

function jsxAttributes(element: Node): Map<string, Node> {
  const attributes = new Map<string, Node>();
  for (const attribute of element.attributes as Node[]) {
    if (attribute.type !== 'JSXAttribute') continue;
    const name = attribute.name as Node;
    if (name.type === 'JSXIdentifier') attributes.set(name.name as string, (attribute.value as Node | null) ?? attribute);
  }
  return attributes;
}

/** Every string a JSX attribute value can produce: literals, branches of conditions, template text. */
function strings(value: Node): string[] {
  const found: string[] = [];
  walk(value, (node) => {
    if (node.type === 'StringLiteral') found.push(node.value as string);
    if (node.type === 'TemplateLiteral') found.push(((node.quasis as Node[])[0]?.value as { cooked?: string })?.cooked ?? '');
  });
  return found;
}

/** A `#word` string that is a CSS selector or a URL fragment, not a colour. */
function isSelectorOrFragment(node: Node, ancestors: readonly Node[]): boolean {
  const parent = ancestors.at(-1);
  if (!parent) return false;
  if (parent.type === 'CallExpression' && (parent.arguments as Node[]).includes(node)) {
    const callee = parent.callee as Node;
    const name = callee.type === 'MemberExpression' ? (callee.property as Node).name : callee.name;
    return SELECTOR_CALLS.has(name as string);
  }
  if (parent.type === 'JSXAttribute') return FRAGMENT_NAMES.has((parent.name as Node).name as string) || (parent.name as Node).name === 'id';
  if (parent.type === 'AssignmentExpression' && parent.right === node) {
    const left = parent.left as Node;
    return left.type === 'MemberExpression' && FRAGMENT_NAMES.has((left.property as Node).name as string);
  }
  if (parent.type === 'ObjectProperty' && parent.value === node) return FRAGMENT_NAMES.has((parent.key as Node).name as string);
  return false;
}

/** Replaces CSS or HTML comments with spaces, keeping newlines and every offset. CSS strings are kept. */
function mask(text: string, kind: 'css' | 'html'): string {
  const out = text.split('');
  const blank = (from: number, to: number) => { for (let i = from; i < to; i++) if (out[i] !== '\n') out[i] = ' '; };
  if (kind === 'html') {
    for (const m of text.matchAll(/<!--[\s\S]*?-->/g)) blank(m.index, m.index + m[0].length);
    return out.join('');
  }
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote || c === '\n') quote = null;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      blank(i, stop);
      i = stop - 1;
    } else if (c === '"' || c === "'") {
      quote = c;
    }
  }
  return out.join('');
}
