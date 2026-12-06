#!/usr/bin/env node
/**
 * No new hard-coded hosts in Worker code (twelve-factor III, docs/governance/TWELVE-FACTOR.md rule 12F-III).
 *
 * Config that changes between deploys belongs in the environment (wrangler vars and bindings), not
 * in code. Today the Worker names its own domains in several files (the twelve-factor check of
 * 2026-12-01 counted them). Moving them all is its own piece of work; this ratchet stops the count
 * from growing while that happens:
 *
 *   - every file under workers/oursharedevents/src may hold at most the number of domain literals
 *     the baseline (docs/governance/twelve-factor-baseline.json, "hostLiterals") allows it;
 *   - a file that is not in the baseline may hold none.
 *
 * Lowering a count is always allowed, and the run says when the baseline can come down. Raising one
 * needs the baseline edited in the same PR, where review sees it.
 *
 *   node scripts/ci/config-literals.mjs
 *   node scripts/ci/config-literals.mjs --write-baseline   # after a change that lowers counts
 *   node scripts/ci/config-literals.mjs --self-test
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SRC = 'workers/oursharedevents/src';
export const BASELINE = 'docs/governance/twelve-factor-baseline.json';
export const HOST_RE = /\b(?:[a-z0-9-]+\.)*(?:oursharedevents|ourwkrp|ourairwaves|ourcommunityrituals)\.(?:com|org|net)\b/gi;
const EXT = /\.(ts|js|mjs|html|json)$/;

/** Number of domain literals in one text. Pure. */
export function countHosts(text) {
  return (String(text).match(HOST_RE) ?? []).length;
}

/** { file: count } for files with at least one literal. */
export function scan(root, srcDir = SRC) {
  const out = {};
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (EXT.test(name)) {
        const n = countHosts(readFileSync(full, 'utf8'));
        if (n) out[relative(root, full).split(sep).join('/')] = n;
      }
    }
  };
  walk(join(root, srcDir));
  return out;
}

/** Compare counts with the allowed baseline. Pure. */
export function ratchet(current, allowed) {
  const over = [];
  const canLower = [];
  for (const [file, n] of Object.entries(current)) {
    const max = allowed?.[file] ?? 0;
    if (n > max) over.push({ file, n, max });
  }
  for (const [file, max] of Object.entries(allowed ?? {})) {
    const n = current[file] ?? 0;
    if (n < max) canLower.push({ file, n, max });
  }
  return { ok: over.length === 0, over, canLower };
}

export function selfTest() {
  const cases = [
    ['finds a bare host', countHosts("const u = 'https://oursharedevents.com/x'") === 1],
    ['finds a subdomain once', countHosts('stg.oursharedevents.com') === 1],
    ['finds other OCR domains', countHosts('a.ourwkrp.com b.ourairwaves.com') === 2],
    ['ignores unrelated hosts', countHosts('example.com cloudflare.com') === 0],
    ['a new file with a host fails', !ratchet({ 'a.ts': 1 }, {}).ok],
    ['a file over its count fails', !ratchet({ 'a.ts': 3 }, { 'a.ts': 2 }).ok],
    ['at the count passes', ratchet({ 'a.ts': 2 }, { 'a.ts': 2 }).ok],
    ['below the count passes and says so', ratchet({}, { 'a.ts': 2 }).canLower.length === 1],
  ];
  let bad = 0;
  for (const [name, ok] of cases) {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
    if (!ok) bad++;
  }
  return bad ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const argv = process.argv.slice(2);
  if (argv[0] === '--self-test') process.exit(selfTest());
  const baselinePath = join(ROOT, BASELINE);
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  const current = scan(ROOT);
  if (argv[0] === '--write-baseline') {
    baseline.hostLiterals = current;
    writeFileSync(baselinePath, JSON.stringify(baseline, null, 2) + '\n');
    console.log(`wrote ${Object.keys(current).length} files to ${BASELINE}`);
    process.exit(0);
  }
  const res = ratchet(current, baseline.hostLiterals);
  for (const o of res.over) {
    console.log(`::error file=${o.file},title=12F-III hard-coded host::${o.file} names an OCR domain ${o.n} time(s); the baseline allows ${o.max}. Read the host from a wrangler var instead.`);
  }
  for (const l of res.canLower) console.log(`notice: ${l.file} is down to ${l.n} (baseline ${l.max}); run with --write-baseline to lock it in.`);
  const total = Object.values(current).reduce((a, b) => a + b, 0);
  console.log(res.ok ? `12F-III: ${total} host literal(s) in Worker code, none new.` : `12F-III: ${res.over.length} file(s) over the baseline.`);
  process.exit(res.ok ? 0 : 1);
}
