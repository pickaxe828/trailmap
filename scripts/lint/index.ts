/**
 * `bun run lint`: the mechanical AGENTS.md rules (see rules.ts).
 * `bun run lint --record-db-versions`: record a new Dexie version block in versions.lock.json.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkDbVersions, DB_LOCK_PATH, DB_PATH, type DbVersionLock, type Finding, lintFileSet, lintSource, type ReadFile, recordDbVersions } from './rules';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read: ReadFile = (path) => (existsSync(root + path) ? readFileSync(root + path, 'utf8') : undefined);

const listed = Bun.spawnSync(['git', 'ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root });
if (listed.exitCode !== 0) throw new Error(`git ls-files failed: ${listed.stderr.toString()}`);
const paths = listed.stdout.toString().split('\n').filter((path) => path && existsSync(root + path));

const recorded: DbVersionLock = JSON.parse(read(DB_LOCK_PATH) ?? '{}');
const db = read(DB_PATH) ?? '';
let lock = recorded;
if (process.argv.includes('--record-db-versions')) {
  lock = recordDbVersions(db, recorded, read);
  await Bun.write(root + DB_LOCK_PATH, `${JSON.stringify(lock, null, 2)}\n`);
  const added = Object.keys(lock).filter((version) => !(version in recorded));
  console.log(added.length ? `Recorded version(${added.join('), version(')}).` : 'No new version blocks.');
}

const SCANNED = /\.(tsx?|html|css|ya?ml)$|(^|\/)package\.json$/;
const findings: Finding[] = [...lintFileSet(paths), ...checkDbVersions(db, lock, read)];
for (const path of paths.filter((p) => SCANNED.test(p))) findings.push(...lintSource(path, read(path) ?? ''));

for (const { file, line, rule, message } of findings) console.error(`${file}:${line}  ${rule}  ${message}`);
if (findings.length) {
  console.error(`\n${findings.length} lint finding${findings.length === 1 ? '' : 's'}. Rules and the lint-allow escape: scripts/lint/rules.ts.`);
  process.exit(1);
}
console.log('lint ok');
