#!/usr/bin/env node
/**
 * How far is an environment behind main? (twelve-factor X, docs/governance/TWELVE-FACTOR.md rule 12F-X)
 *
 * The deploy jobs already refuse to ship a Worker ahead of its database (OSE-803). Nothing said how
 * far behind main an environment may sit between deploys, and production sat for months (AGENTS.md:
 * "the migration level of the two databases is not compared in CI"). This measures two things for
 * one environment and compares them with a limit:
 *
 *   migrations  how many migration files on this commit the environment's databases have not
 *               applied (`wrangler d1 migrations list <binding> --env <env> --remote`, read only);
 *   lag         how long main has held commits the environment does not run: the deployed commit
 *               (from /health's version, "<env>-<sha>-<YYYYMMDD>") is placed on main's history
 *               with git, and lag is the days since the oldest commit on main after it. An
 *               environment on main's own commit has zero lag however long ago it was deployed,
 *               and redeploying an old commit does not reset it. A commit git cannot place on
 *               main's history is unknown, not in sync. The workflow checks out full history.
 *
 * Mode `report` (the default) writes the numbers and the limit to the job summary and exits 0.
 * Mode `block` exits 1 over the limit, and also when a number cannot be read (unknown is not in
 * sync). The workflow reads the mode from the repository variable TWELVE_FACTOR_DRIFT_MODE, which
 * only the owner sets.
 *
 *   node scripts/ci/release-drift.mjs --env production --worker-dir workers/oursharedevents \
 *     --health-url https://oursharedevents.com/health --max-migrations 0 --max-days 14 --mode report
 *   node scripts/ci/release-drift.mjs --self-test
 *
 * Needs CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID for the list and CF_ACCESS_CLIENT_ID /
 * CF_ACCESS_CLIENT_SECRET for /health behind Access. It prints counts, names and dates only.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { namesIn } from './release-rollbackability.mjs';
import { parseSha } from '../assert-deploy-freshness.mjs';

export const BINDINGS = ['DB', 'FORMS_DB'];

/** Unapplied migration count from `wrangler d1 migrations list` output, or null if unreadable. Pure. */
export function unappliedCount(text, exitCode = 0) {
  if (exitCode !== 0) return null; // an error is not "in sync", whatever else it printed
  const t = String(text ?? '');
  const names = namesIn(t);
  const none = /No migrations to apply/i.test(t);
  if (none && names.length) return null; // says both: unreadable, not zero
  if (none) return 0;
  return names.length ? names.length : null;
}

/** Parse the CLI's limits and mode; throws on a value it cannot use. Pure. */
export function parseLimits({ mode = 'report', maxMigrations = '0', maxDays = '14' }) {
  if (!['report', 'block'].includes(mode)) throw new Error(`--mode must be report or block (got '${mode}')`);
  const whole = (name, v) => {
    const n = Number(v);
    if (String(v).trim() === '' || !Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number of 0 or more (got '${v}')`);
    return n;
  };
  return { mode, maxMigrations: whole('--max-migrations', maxMigrations), maxDays: whole('--max-days', maxDays) };
}

/**
 * How far a deployed commit is behind the reference (HEAD, main in the workflow). `git` runs one
 * git command and returns { ok, out }, so the logic is pure over it.
 * @returns {{ commits: number, oldestUnshippedAt: Date|null } | null} null when it cannot be placed
 */
export function sourceLag(deployedSha, git) {
  if (!deployedSha) return null;
  const rev = git(['rev-parse', '--verify', '--quiet', `${deployedSha}^{commit}`]);
  if (!rev.ok) return null;
  const full = rev.out.trim();
  if (!git(['merge-base', '--is-ancestor', full, 'HEAD']).ok) return null; // not on main's history
  const log = git(['log', '--format=%ct', `${full}..HEAD`]);
  if (!log.ok) return null;
  const times = log.out.split('\n').map((l) => l.trim()).filter(Boolean).map(Number);
  if (times.some((t) => !Number.isFinite(t))) return null;
  return { commits: times.length, oldestUnshippedAt: times.length ? new Date(Math.min(...times) * 1000) : null };
}

/**
 * Compare measured drift with the limits. Pure.
 * @param {{ unapplied: Record<string, number|null>, version: string|null,
 *           lag: { commits: number, oldestUnshippedAt: Date|null } | null, now: Date,
 *           maxMigrations: number, maxDays: number }} input
 * @returns {{ ok: boolean, problems: string[], days: number|null, total: number|null }}
 */
export function assessDrift({ unapplied, version, lag, now, maxMigrations, maxDays }) {
  const problems = [];
  let total = 0;
  for (const b of BINDINGS) {
    const n = unapplied?.[b];
    if (n === null || n === undefined) {
      problems.push(`${b}: migration level could not be read`);
      total = null;
    } else {
      if (total !== null) total += n;
      if (n > maxMigrations) problems.push(`${b}: ${n} migration(s) behind this commit (limit ${maxMigrations})`);
    }
  }
  let days = null;
  if (!parseSha(version)) problems.push(`deployed version '${version ?? ''}' names no commit`);
  else if (!lag) problems.push(`deployed commit ${parseSha(version)} could not be placed on main's history`);
  else {
    days = lag.commits === 0 || !lag.oldestUnshippedAt ? 0 : Math.max(0, Math.floor((now.getTime() - lag.oldestUnshippedAt.getTime()) / 86_400_000));
    if (days > maxDays) problems.push(`main has held ${lag.commits} undeployed commit(s) for ${days} days (limit ${maxDays})`);
  }
  return { ok: problems.length === 0, problems, days, total };
}

function gitRunner(cwd) {
  return (args) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
    return { ok: r.status === 0, out: r.stdout ?? '' };
  };
}

function listUnapplied(workerDir, binding, env) {
  const bin = join(workerDir, 'node_modules', '.bin', 'wrangler');
  const r = spawnSync(existsSync(bin) ? bin : 'wrangler', ['d1', 'migrations', 'list', binding, '--env', env, '--remote'], {
    cwd: workerDir,
    encoding: 'utf8',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  });
  return unappliedCount(`${r.stdout ?? ''}\n${r.stderr ?? ''}`, r.status ?? 1);
}

async function readVersion(url) {
  try {
    const headers = {};
    if (process.env.CF_ACCESS_CLIENT_ID) headers['CF-Access-Client-Id'] = process.env.CF_ACCESS_CLIENT_ID;
    if (process.env.CF_ACCESS_CLIENT_SECRET) headers['CF-Access-Client-Secret'] = process.env.CF_ACCESS_CLIENT_SECRET;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return null;
    const body = await res.json();
    return typeof body?.version === 'string' ? body.version : null;
  } catch {
    return null;
  }
}

export function selfTest() {
  const now = new Date(Date.UTC(2026, 11, 1));
  const day = (d) => new Date(Date.UTC(2026, 10, d));
  const base = {
    unapplied: { DB: 0, FORMS_DB: 0 }, version: 'prod-abc1234-20260922',
    lag: { commits: 0, oldestUnshippedAt: null }, now, maxMigrations: 0, maxDays: 14,
  };
  const fakeGit = (onMain, times) => (args) => {
    if (args[0] === 'rev-parse') return { ok: true, out: 'abc1234def\n' };
    if (args[0] === 'merge-base') return { ok: onMain, out: '' };
    return { ok: true, out: times.join('\n') };
  };
  const cases = [
    ['on main\'s commit passes, however old the deploy', assessDrift(base).ok],
    ['one migration behind fails', !assessDrift({ ...base, unapplied: { DB: 1, FORMS_DB: 0 } }).ok],
    ['an unreadable level fails', !assessDrift({ ...base, unapplied: { DB: 0, FORMS_DB: null } }).ok],
    ['main unshipped for 20 days fails', !assessDrift({ ...base, lag: { commits: 3, oldestUnshippedAt: day(11) } }).ok],
    ['main unshipped for 2 days passes', assessDrift({ ...base, lag: { commits: 3, oldestUnshippedAt: day(29) } }).ok],
    ['a commit not on main is unknown and fails', !assessDrift({ ...base, lag: null }).ok],
    ['a version with no commit fails', !assessDrift({ ...base, version: 'main' }).ok],
    ['"No migrations to apply" is zero', unappliedCount('✅ No migrations to apply!') === 0],
    ['a wrangler error is unknown, not zero', unappliedCount('✘ [ERROR] Authentication error', 1) === null],
    ['listed names are counted', unappliedCount('│ 0101_a.sql │\n│ 0102_b.sql │') === 2],
    ['"No migrations" with a failed exit is unknown', unappliedCount('No migrations to apply', 1) === null],
    ['"No migrations" next to listed names is unknown', unappliedCount('No migrations to apply\n0101_a.sql') === null],
    ['a mistyped mode is refused', (() => { try { parseLimits({ mode: 'Block' }); return false; } catch { return true; } })()],
    ['a limit that is not a number is refused', (() => { try { parseLimits({ maxDays: 'x' }); return false; } catch { return true; } })()],
    ['git: the oldest unshipped commit is the lag start', sourceLag('abc1234', fakeGit(true, ['1764500000', '1763000000']))?.oldestUnshippedAt?.getTime() === 1763000000000],
    ['git: a commit off main\'s history is null', sourceLag('abc1234', fakeGit(false, [])) === null],
  ];
  let bad = 0;
  for (const [name, ok] of cases) {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
    if (!ok) bad++;
  }
  return bad ? 1 : 0;
}

function arg(argv, name, dflt) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : dflt;
}

async function main(argv) {
  if (argv[0] === '--self-test') return selfTest();
  const env = arg(argv, '--env');
  const workerDir = resolve(arg(argv, '--worker-dir', 'workers/oursharedevents'));
  let limits;
  try {
    limits = parseLimits({
      mode: arg(argv, '--mode', 'report'),
      maxMigrations: arg(argv, '--max-migrations', '0'),
      maxDays: arg(argv, '--max-days', '14'),
    });
  } catch (e) {
    console.error(`::error title=12F-X drift::${e.message}`);
    return 2;
  }
  const { mode, maxMigrations, maxDays } = limits;
  if (!['staging', 'production'].includes(env)) {
    console.error('--env staging|production is required');
    return 2;
  }
  const unapplied = Object.fromEntries(BINDINGS.map((b) => [b, listUnapplied(workerDir, b, env)]));
  const version = await readVersion(arg(argv, '--health-url'));
  const lag = sourceLag(parseSha(version), gitRunner(process.cwd()));
  const res = assessDrift({ unapplied, version, lag, now: new Date(), maxMigrations, maxDays });
  const lines = [
    `### 12F-X drift: ${env} ${res.ok ? 'within limits' : 'OVER the limit'} (mode: ${mode})`,
    `- Unapplied migrations: DB ${unapplied.DB ?? 'unknown'}, FORMS_DB ${unapplied.FORMS_DB ?? 'unknown'} (limit ${maxMigrations} each)`,
    `- Deployed build: ${version ?? 'unknown'}${lag ? `, ${lag.commits} commit(s) behind main` : ''}${res.days !== null ? `, oldest undeployed for ${res.days} days` : ''} (limit ${maxDays} days)`,
    ...res.problems.map((p) => `- ${p}`),
  ];
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  if (!res.ok) {
    console.log(`::${mode === 'block' ? 'error' : 'warning'} title=12F-X ${env} drift::${res.problems.join('; ')}`);
  }
  return !res.ok && mode === 'block' ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then((c) => process.exit(c));
}
