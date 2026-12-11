#!/usr/bin/env node
/**
 * Every data-losing migration has a read-only dry run (twelve-factor XII,
 * docs/governance/TWELVE-FACTOR.md rule 12F-XII; CCR 2026-12-10 finding H10).
 *
 * The deploy jobs run the dry-run file of each pending migration before applying it
 * (migration-dry-run.mjs --pending). A migration without a file was let through with a
 * line in the log, so the dry run was opt-in. This check runs on every pull request and
 * fails when a migration removes or renames a table or column, or deletes rows, and has
 * neither a dry-run file (workers/oursharedevents/scripts/dry-run[-forms]-NNNN-*.sql)
 * nor an entry in docs/governance/migration-dry-run-exemptions.json with a reason.
 *
 * Migrations merged before this check are listed there as grandfathered, by number, up
 * to the cutoff the file records. A migration above the cutoff cannot be grandfathered;
 * its exemption needs a reason of its own.
 *
 *   node scripts/ci/migration-dry-run-coverage.mjs
 *   node scripts/ci/migration-dry-run-coverage.mjs --self-test
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { hazardsOf, stripComments } from './release-rollbackability.mjs';
import { dryRunFiles, DRY_RUN_DIR, WORKER_DIR } from './migration-dry-run.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const EXEMPTIONS = 'docs/governance/migration-dry-run-exemptions.json';
/** binding -> its migrations folder under the Worker (wrangler.toml migrations_dir). */
export const MIGRATION_DIRS = { DB: 'migrations', FORMS_DB: 'migrations-forms' };
const GRANDFATHERED = /^grandfathered\b/i;

/** What one migration does that loses data or breaks the old Worker; empty when nothing. Pure. */
export function dataLoss(sql) {
  const found = hazardsOf(sql);
  if (/\bDELETE\s+FROM\b/i.test(stripComments(sql))) found.push('deletes rows');
  return found;
}

/**
 * Problems for one binding. Pure.
 * @param {Record<string, string>} migrations number (NNNN) -> SQL
 * @param {Record<string, string[]>} dryRuns number -> dry-run file names
 * @param {{ cutoff?: string, exempt?: Record<string, string> }} exemptions
 */
export function coverage(binding, migrations, dryRuns, exemptions = {}) {
  const problems = [];
  const exempt = exemptions.exempt ?? {};
  const cutoff = exemptions.cutoff ?? '0000';
  for (const [number, sql] of Object.entries(migrations).sort()) {
    const loss = dataLoss(sql);
    if (!loss.length || (dryRuns[number] ?? []).length) continue;
    const reason = exempt[number];
    if (typeof reason !== 'string' || reason.trim().length < 20) {
      problems.push(`${binding} migration ${number} ${loss.join(', ')} and has no dry-run file`);
    } else if (GRANDFATHERED.test(reason) && number > cutoff) {
      problems.push(
        `${binding} migration ${number} is above the cutoff ${cutoff}, so it cannot be grandfathered`
      );
    }
  }
  for (const number of Object.keys(exempt)) {
    if (!(number in migrations)) problems.push(`${binding} exemption ${number} names no migration`);
    else if (!dataLoss(migrations[number]).length)
      problems.push(`${binding} exemption ${number} is not needed: the migration loses no data`);
  }
  return problems;
}

/** number -> SQL for one migrations folder. */
export function readMigrations(dir) {
  const out = {};
  for (const name of readdirSync(dir)) {
    const m = name.match(/^(\d{4})_.+\.sql$/);
    if (m) out[m[1]] = (out[m[1]] ?? '') + readFileSync(join(dir, name), 'utf8');
  }
  return out;
}

export function selfTest() {
  const drop = 'CREATE TABLE b (x);\nDROP TABLE a;';
  const add = 'ALTER TABLE a ADD COLUMN x TEXT;';
  const reason = 'grandfathered: merged before this check, no dry run written';
  const cases = [
    ['a dropped table is data loss', dataLoss(drop).length === 1],
    ['deleted rows are data loss', dataLoss('DELETE FROM a WHERE x = 1;').includes('deletes rows')],
    ['a word in a comment is not', dataLoss('-- DROP TABLE a\nSELECT 1;').length === 0],
    ['an added column is not', dataLoss(add).length === 0],
    ['data loss with no dry run fails', coverage('DB', { '0200': drop }, {}).length === 1],
    [
      'data loss with a dry run passes',
      coverage('DB', { '0200': drop }, { '0200': ['dry-run-0200-x.sql'] }).length === 0,
    ],
    [
      'grandfathered at or under the cutoff passes',
      coverage('DB', { '0100': drop }, {}, { cutoff: '0135', exempt: { '0100': reason } })
        .length === 0,
    ],
    [
      'grandfathered above the cutoff fails',
      coverage('DB', { '0200': drop }, {}, { cutoff: '0135', exempt: { '0200': reason } })
        .length === 1,
    ],
    [
      'an exemption with no real reason fails',
      coverage('DB', { '0200': drop }, {}, { cutoff: '0135', exempt: { '0200': 'ok' } }).length ===
        1,
    ],
    [
      'an exemption for a safe migration fails',
      coverage('DB', { '0100': add }, {}, { cutoff: '0135', exempt: { '0100': reason } }).length ===
        1,
    ],
    [
      'an exemption for a missing migration fails',
      coverage('DB', {}, {}, { cutoff: '0135', exempt: { '0100': reason } }).length === 1,
    ],
    ['a safe migration needs nothing', coverage('DB', { '0200': add }, {}).length === 0],
  ];
  let bad = 0;
  for (const [name, ok] of cases) {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
    if (!ok) bad++;
  }
  return bad ? 1 : 0;
}

export function main(argv, { workerDir = WORKER_DIR, dryRunDir = DRY_RUN_DIR, root = ROOT } = {}) {
  if (argv[0] === '--self-test') return selfTest();
  const exemptions = JSON.parse(readFileSync(join(root, EXEMPTIONS), 'utf8'));
  const problems = [];
  for (const [binding, folder] of Object.entries(MIGRATION_DIRS)) {
    problems.push(
      ...coverage(
        binding,
        readMigrations(join(workerDir, folder)),
        dryRunFiles(binding, dryRunDir),
        exemptions[binding] ?? {}
      )
    );
  }
  for (const p of problems) console.log(`::error title=12F-XII dry-run coverage::${p}`);
  if (problems.length) {
    console.log(
      `\n${problems.length} problem(s). Add a read-only dry-run file (see docs/adr/ADR-037) or an exemption with a reason in ${EXEMPTIONS}.`
    );
    return 1;
  }
  console.log('12F-XII: every data-losing migration has a dry-run file or a reasoned exemption.');
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit(main(process.argv.slice(2)));
}
