#!/usr/bin/env node
// Runs knip in report-only mode and writes a readable report. It reads the
// repository and writes only into the output folder; it never changes source
// files. Exit codes: 0 report written, 2 knip itself broke (no usable report).
//
//   node tools/knip/run-report.mjs [outDir]      (run from the repo root)
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const outDir = process.argv[2] || 'knip-report';
mkdirSync(outDir, { recursive: true });

const bin = 'tools/knip/node_modules/.bin/knip';
const run = spawnSync(
  bin,
  ['--no-progress', '--config', 'tools/knip/knip.config.mjs', '--reporter', 'json'],
  { encoding: 'utf-8', maxBuffer: 256 * 1024 * 1024 }
);

// knip exits 0 when clean and 1 when it found something. Anything else is a broken run.
const knipStatus = run.status;
if (knipStatus === null || knipStatus > 1) {
  console.error(`knip failed to run (status ${knipStatus})\n${run.stderr}`);
  process.exit(2);
}
let report;
try {
  report = JSON.parse(run.stdout);
} catch {
  console.error(`knip did not print JSON\n${run.stderr}`);
  process.exit(2);
}

const KINDS = [
  ['files', 'Unused files'],
  ['dependencies', 'Unused dependencies'],
  ['devDependencies', 'Unused devDependencies'],
  ['unlisted', 'Imported but not listed in package.json'],
  ['unresolved', 'Imports that do not resolve'],
  ['binaries', 'Binaries not found'],
  ['exports', 'Unused exports'],
  ['types', 'Unused exported types'],
  ['duplicates', 'Duplicate exports'],
];
const names = (e) =>
  (Array.isArray(e) ? e : [e]).map((x) => x.name || x.symbol || '').filter(Boolean);

const found = Object.fromEntries(KINDS.map(([k]) => [k, []]));
for (const issue of report.issues || []) {
  for (const [k] of KINDS) {
    const v = issue[k];
    if (!Array.isArray(v) || v.length === 0) continue;
    if (k === 'files') found.files.push(issue.file);
    else {
      const rows = k === 'duplicates' ? v.flatMap((d) => names(d)) : names(v);
      for (const name of rows) found[k].push(`${issue.file}: ${name}`);
    }
  }
}

// To speed up the hand check: for each unused file, count other tracked files that
// mention its name (workflows, tests, docs reach scripts in ways knip cannot follow).
// The name without its extension, because imports often leave the extension off.
const mentions = (file) => {
  const stem = basename(file).replace(/\.[^.]+$/, '');
  const r = spawnSync('git', ['grep', '-l', '-F', '--', stem], { encoding: 'utf-8' });
  const hits = (r.stdout || '').split('\n').filter((f) => f && f !== file);
  return hits;
};

const lines = ['# Dead-code report (knip, report only)', ''];
lines.push(
  'Nothing here is a delete order. Check each flag by hand; a delete goes in a separate reviewed PR with tests.',
  ''
);
lines.push('| Kind | Count |', '| --- | ---: |');
for (const [k, label] of KINDS) lines.push(`| ${label} | ${found[k].length} |`);
lines.push('');
for (const [k, label] of KINDS) {
  if (!found[k].length) continue;
  lines.push(`## ${label} (${found[k].length})`, '');
  if (k === 'files') {
    for (const f of found.files.sort()) {
      const hits = mentions(f);
      const note = hits.length
        ? `mentioned in ${hits.length} other file(s), e.g. ${hits.slice(0, 2).join(', ')}`
        : 'no other file mentions this name';
      lines.push(`- \`${f}\`: ${note}`);
    }
  } else {
    for (const row of found[k].sort()) lines.push(`- \`${row}\``);
  }
  lines.push('');
}
const md = lines.join('\n');
writeFileSync(join(outDir, 'dead-code-report.md'), md);
writeFileSync(join(outDir, 'knip.json'), JSON.stringify(report, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
console.log(md.split('\n').slice(0, 16).join('\n'));
