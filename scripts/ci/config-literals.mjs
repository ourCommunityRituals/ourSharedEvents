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
 * Lowering a count is always allowed, and the run says when the baseline can come down. On a pull
 * request CI also passes the base branch's copy of the baseline (--base-baseline): the baseline may
 * not allow more than that copy did, so a raise in the same PR is red. A deliberate raise (owner
 * decision) is an admin merge over this red step, as for the CI integrity ratchets.
 *
 *   node scripts/ci/config-literals.mjs
 *   node scripts/ci/config-literals.mjs --base-baseline base.json   # also hold the baseline to the base branch
 *   node scripts/ci/config-literals.mjs --write-baseline   # after a change that lowers counts
 *   node scripts/ci/config-literals.mjs --root <dir>       # another tree (tests)
 *   node scripts/ci/config-literals.mjs --self-test
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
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
    // One read per directory: the entry's own type, not a second look at the path.
    const entries = readdirSync(d, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      const full = join(d, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (EXT.test(ent.name)) {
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

/** Baseline entries that allow more than the base branch's copy did. Pure. */
export function baselineRaises(baseline, base) {
  const raises = [];
  for (const [file, max] of Object.entries(baseline ?? {})) {
    const was = base?.[file] ?? 0;
    if (Number(max) > Number(was)) raises.push({ file, max, was });
  }
  return raises;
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
    ['a baseline raised above the base copy fails', baselineRaises({ 'a.ts': 3 }, { 'a.ts': 2 }).length === 1],
    ['a baseline entry the base copy lacks fails', baselineRaises({ 'b.ts': 1 }, {}).length === 1],
    ['a lowered or equal baseline passes', baselineRaises({ 'a.ts': 1 }, { 'a.ts': 2, 'c.ts': 1 }).length === 0],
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
  const rootAt = argv.indexOf('--root');
  const root = rootAt === -1 ? ROOT : argv[rootAt + 1];
  const baselinePath = join(root, BASELINE);
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  const current = scan(root);
  if (argv.includes('--write-baseline')) {
    baseline.hostLiterals = current;
    writeFileSync(baselinePath, JSON.stringify(baseline, null, 2) + '\n');
    console.log(`wrote ${Object.keys(current).length} files to ${BASELINE}`);
    process.exit(0);
  }
  let raised = [];
  const baseAt = argv.indexOf('--base-baseline');
  if (baseAt !== -1) {
    const basePath = argv[baseAt + 1];
    if (!basePath) {
      console.log('::error title=12F-III baseline::--base-baseline needs a file');
      process.exit(1);
    }
    raised = baselineRaises(baseline.hostLiterals, JSON.parse(readFileSync(basePath, 'utf8')).hostLiterals);
    for (const r of raised) {
      console.log(`::error file=${BASELINE},title=12F-III baseline raised::${r.file} is allowed ${r.max}; the base branch allowed ${r.was}. Raising the baseline is an owner decision (admin merge), not a change a PR can make on its own.`);
    }
  }
  const res = ratchet(current, baseline.hostLiterals);
  for (const o of res.over) {
    console.log(`::error file=${o.file},title=12F-III hard-coded host::${o.file} names an OCR domain ${o.n} time(s); the baseline allows ${o.max}. Read the host from a wrangler var instead.`);
  }
  for (const l of res.canLower) console.log(`notice: ${l.file} is down to ${l.n} (baseline ${l.max}); run with --write-baseline to lock it in.`);
  const total = Object.values(current).reduce((a, b) => a + b, 0);
  const ok = res.ok && raised.length === 0;
  console.log(
    ok
      ? `12F-III: ${total} host literal(s) in Worker code, none new.`
      : `12F-III: ${res.over.length} file(s) over the baseline, ${raised.length} baseline entr${raised.length === 1 ? 'y' : 'ies'} raised.`
  );
  process.exit(ok ? 0 : 1);
}
