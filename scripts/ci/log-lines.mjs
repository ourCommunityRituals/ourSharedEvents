#!/usr/bin/env node
/**
 * Logs are JSON lines, and Workers Logs keeps them (twelve-factor XI,
 * docs/governance/TWELVE-FACTOR.md rule 12F-XI; CCR 2026-12-10 finding H9).
 *
 * The log-redaction invariant checks what a line may contain. This checks the two other
 * parts of the rule, from the source alone:
 *
 *   - every console call in Worker code starts with JSON.stringify(...), an object or a
 *     variable, never a string or template literal (a plain-text line cannot be queried
 *     as fields in Workers Logs);
 *   - wrangler.toml keeps Workers Logs on for every environment: [observability] enabled
 *     = true, logs not switched off, no sampling below 1, and no [env.*.observability]
 *     block that would replace the shared one.
 *
 *   node scripts/ci/log-lines.mjs
 *   node scripts/ci/log-lines.mjs --self-test
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseToml } from '../prod-preflight.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SRC = 'workers/oursharedevents/src';
export const WRANGLER = 'workers/oursharedevents/wrangler.toml';
const CONSOLE_CALL = /\bconsole\.(log|warn|error|info|debug|trace)\(\s*/g;
const EXT = /\.(ts|js|mjs)$/;

/** Line numbers of console calls whose first argument is a string or template literal. Pure. */
export function plainLines(text) {
  const out = [];
  const src = String(text);
  for (const m of src.matchAll(CONSOLE_CALL)) {
    const first = src[m.index + m[0].length];
    if (first === "'" || first === '"' || first === '`')
      out.push(src.slice(0, m.index).split('\n').length);
  }
  return out;
}

/** Problems with the Workers Logs settings in wrangler.toml. Pure. */
export function observabilityProblems(tomlText) {
  const sections = parseToml(tomlText);
  const find = (h) => sections.find((s) => s.header === h && !s.array);
  const problems = [];
  const obs = find('observability');
  if (!obs) problems.push('wrangler.toml has no [observability] block');
  else if (String(obs.values.enabled) !== 'true')
    problems.push('[observability] enabled is not true');
  for (const s of [obs, find('observability.logs')]) {
    if (!s) continue;
    if (s !== obs && 'enabled' in s.values && String(s.values.enabled) !== 'true') {
      problems.push(`[${s.header}] enabled is ${s.values.enabled}`);
    }
    if ('head_sampling_rate' in s.values && Number(s.values.head_sampling_rate) !== 1) {
      problems.push(
        `[${s.header}] head_sampling_rate is ${s.values.head_sampling_rate}, so some lines are dropped`
      );
    }
  }
  for (const s of sections) {
    if (/^env\.[^.]+\.observability(\.|$)/.test(s.header)) {
      problems.push(`[${s.header}] replaces the shared [observability] block for that environment`);
    }
  }
  return problems;
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) yield* walk(abs);
    else if (EXT.test(name)) yield abs;
  }
}

export function check(root = ROOT) {
  const problems = observabilityProblems(readFileSync(join(root, WRANGLER), 'utf8'));
  for (const abs of walk(join(root, SRC))) {
    for (const line of plainLines(readFileSync(abs, 'utf8'))) {
      problems.push(
        `${relative(root, abs)}:${line} logs plain text; log one JSON line (JSON.stringify({ event: ... }))`
      );
    }
  }
  return problems;
}

export function selfTest() {
  const good = '[observability]\nenabled = true\n\n[observability.logs]\ninvocation_logs = false\n';
  const cases = [
    ['a template literal line is plain', plainLines('console.warn(`[X] ${a}`);').length === 1],
    ['a quoted line is plain', plainLines("console.log('hello');").length === 1],
    ['a JSON line is not', plainLines("console.log(JSON.stringify({ event: 'x' }));").length === 0],
    [
      'an object or a variable is not',
      plainLines('console.error({ a });\nconsole.log(line);').length === 0,
    ],
    [
      'a multi-line JSON call is not',
      plainLines('console.error(\n  JSON.stringify({ a })\n);').length === 0,
    ],
    ['the line number is reported', plainLines('a;\nb;\nconsole.info("x");')[0] === 3],
    ['the shared block passes', observabilityProblems(good).length === 0],
    [
      'logs switched off fail',
      observabilityProblems(good.replace('enabled = true', 'enabled = false')).length === 1,
    ],
    ['no block fails', observabilityProblems('name = "x"\n').length === 1],
    [
      'sampling below 1 fails',
      observabilityProblems(`${good}head_sampling_rate = 0.1\n`).length === 1,
    ],
    ['logs.enabled false fails', observabilityProblems(`${good}enabled = false\n`).length === 1],
    [
      'an env block fails',
      observabilityProblems(`${good}\n[env.production.observability]\nenabled = true\n`).length ===
        1,
    ],
  ];
  let bad = 0;
  for (const [name, ok] of cases) {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
    if (!ok) bad++;
  }
  return bad ? 1 : 0;
}

export function main(argv, root = ROOT) {
  if (argv[0] === '--self-test') return selfTest();
  const problems = check(root);
  for (const p of problems) console.log(`::error title=12F-XI log lines::${p}`);
  if (problems.length) return 1;
  console.log('12F-XI: every log line is JSON, and Workers Logs is on for every environment.');
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit(main(process.argv.slice(2)));
}
