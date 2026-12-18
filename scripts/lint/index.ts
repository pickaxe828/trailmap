/**
 * `bun run lint`: the mechanical AGENTS.md rules (see rules.ts).
 * `bun run lint --record-db-versions`: record a new Dexie version block in versions.lock.json.
 */
import { checkDbVersions, DB_LOCK_PATH, DB_PATH, type DbVersionLock, type Finding, lintFileSet, lintSource, recordDbVersions } from './rules';

const root = new URL('../../', import.meta.url).pathname;
const read = (path: string) => Bun.file(root + path).text();

const listed = Bun.spawnSync(['git', 'ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root });
if (listed.exitCode !== 0) throw new Error(`git ls-files failed: ${listed.stderr.toString()}`);
const paths = listed.stdout.toString().split('\n').filter(Boolean);
const existing = (await Promise.all(paths.map(async (path) => (await Bun.file(root + path).exists()) ? path : null))).filter((p) => p !== null);

const lockFile = Bun.file(root + DB_LOCK_PATH);
const lock: DbVersionLock = (await lockFile.exists()) ? await lockFile.json() : {};
const db = await read(DB_PATH);

if (process.argv.includes('--record-db-versions')) {
  const next = recordDbVersions(db, lock);
  await Bun.write(lockFile, `${JSON.stringify(next, null, 2)}\n`);
  const added = Object.keys(next).filter((version) => !(version in lock));
  console.log(added.length ? `Recorded version(${added.join('), version(')}).` : 'No new version blocks.');
}

const SCANNED = /\.(tsx?|html|css|ya?ml)$|(^|\/)package\.json$/;
const findings: Finding[] = [...lintFileSet(existing), ...checkDbVersions(db, recordedLock())];
for (const path of existing.filter((p) => SCANNED.test(p))) findings.push(...lintSource(path, await read(path)));

function recordedLock(): DbVersionLock {
  return process.argv.includes('--record-db-versions') ? recordDbVersions(db, lock) : lock;
}

for (const { file, line, rule, message } of findings) console.error(`${file}:${line}  ${rule}  ${message}`);
if (findings.length) {
  console.error(`\n${findings.length} lint finding${findings.length === 1 ? '' : 's'}. Rules and the lint-allow escape: scripts/lint/rules.ts.`);
  process.exit(1);
}
console.log('lint ok');
