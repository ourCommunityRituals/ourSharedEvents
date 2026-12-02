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
 *   age         days since the deployed build, from the date in /health's version
 *               ("<env>-<sha>-<YYYYMMDD>", stamped by the deploy job).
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
  const t = String(text ?? '');
  if (/No migrations to apply/i.test(t)) return 0;
  const names = namesIn(t);
  if (exitCode !== 0 || names.length === 0) return null; // an error is not "in sync"
  return names.length;
}

/** The deploy date in a build version ("prod-abc1234-20260922"), or null. Pure. */
export function versionDate(version) {
  if (!parseSha(version)) return null;
  const m = /-(\d{4})(\d{2})(\d{2})$/.exec(String(version ?? ''));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return Number.isNaN(d.getTime()) || d.getUTCDate() !== +m[3] ? null : d;
}

/**
 * Compare measured drift with the limits. Pure.
 * @param {{ unapplied: Record<string, number|null>, version: string|null, now: Date,
 *           maxMigrations: number, maxDays: number }} input
 * @returns {{ ok: boolean, problems: string[], days: number|null, total: number|null }}
 */
export function assessDrift({ unapplied, version, now, maxMigrations, maxDays }) {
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
  const date = versionDate(version);
  let days = null;
  if (!date) problems.push(`deployed version '${version ?? ''}' carries no build date`);
  else {
    days = Math.floor((now.getTime() - date.getTime()) / 86_400_000);
    if (days > maxDays) problems.push(`deployed build is ${days} days old (limit ${maxDays})`);
  }
  return { ok: problems.length === 0, problems, days, total };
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
  const base = { unapplied: { DB: 0, FORMS_DB: 0 }, version: 'prod-abc1234-20261130', now, maxMigrations: 0, maxDays: 14 };
  const cases = [
    ['in sync passes', assessDrift(base).ok],
    ['one migration behind fails', !assessDrift({ ...base, unapplied: { DB: 1, FORMS_DB: 0 } }).ok],
    ['an unreadable level fails', !assessDrift({ ...base, unapplied: { DB: 0, FORMS_DB: null } }).ok],
    ['an old build fails', !assessDrift({ ...base, version: 'prod-abc1234-20260922' }).ok],
    ['a version with no date fails', !assessDrift({ ...base, version: 'main' }).ok],
    ['"No migrations to apply" is zero', unappliedCount('✅ No migrations to apply!') === 0],
    ['a wrangler error is unknown, not zero', unappliedCount('✘ [ERROR] Authentication error', 1) === null],
    ['listed names are counted', unappliedCount('│ 0101_a.sql │\n│ 0102_b.sql │') === 2],
    ['an impossible date is no date', versionDate('prod-abc1234-20261340') === null],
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
  const mode = arg(argv, '--mode', 'report') === 'block' ? 'block' : 'report';
  const maxMigrations = Number(arg(argv, '--max-migrations', '0'));
  const maxDays = Number(arg(argv, '--max-days', '14'));
  if (!['staging', 'production'].includes(env)) {
    console.error('--env staging|production is required');
    return 2;
  }
  const unapplied = Object.fromEntries(BINDINGS.map((b) => [b, listUnapplied(workerDir, b, env)]));
  const version = await readVersion(arg(argv, '--health-url'));
  const res = assessDrift({ unapplied, version, now: new Date(), maxMigrations, maxDays });
  const lines = [
    `### 12F-X drift: ${env} ${res.ok ? 'within limits' : 'OVER the limit'} (mode: ${mode})`,
    `- Unapplied migrations: DB ${unapplied.DB ?? 'unknown'}, FORMS_DB ${unapplied.FORMS_DB ?? 'unknown'} (limit ${maxMigrations} each)`,
    `- Deployed build: ${version ?? 'unknown'}${res.days !== null ? `, ${res.days} days old` : ''} (limit ${maxDays} days)`,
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
