// Every tracked file name must be one Windows can check out (OSE-2354).
//
// CI runs on Ubuntu, where a colon in a file name is legal. On Windows it is
// not: `git pull` stops with "invalid path" and main cannot be checked out at
// all. PR #1564 added one such Bruno file and the owner's machine sat 266
// commits behind main until it was renamed. Nothing in CI could see it.
//
// A path is refused when any part of it:
//   - holds a character Windows forbids: < > : " | ? * or a control character
//   - ends in a dot or a space
//   - is a reserved device name (CON, PRN, AUX, NUL, COM1-9, LPT1-9), with or
//     without an extension
// and two paths are refused together when they differ only in letter case,
// because Windows sees them as one file.
//
//   node scripts/ci/windows-safe-paths.mjs        checks `git ls-files`
//   node scripts/ci/windows-safe-paths.mjs --self-test
//
// tests/unit/ci/windows-safe-paths.test.js holds the cases and checks the real
// tree, and that this step runs in the lint shard of oursharedevents-ci.yml.

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const FORBIDDEN_CHARS = new Set(['<', '>', ':', '"', '|', '?', '*']);
const RESERVED = new Set(['con', 'prn', 'aux', 'nul']);
for (let i = 1; i <= 9; i++) RESERVED.add(`com${i}`).add(`lpt${i}`);

/** The first character Windows forbids in a file name, or null. */
function forbiddenChar(part) {
  for (const ch of part) {
    if (FORBIDDEN_CHARS.has(ch) || ch.charCodeAt(0) < 0x20) return ch;
  }
  return null;
}

/** Why Windows cannot hold this path, or null when it can. */
export function unsafeReason(path) {
  for (const part of String(path).split('/')) {
    const ch = forbiddenChar(part);
    if (ch) {
      const shown = ch < ' ' ? `control character 0x${ch.charCodeAt(0).toString(16)}` : `"${ch}"`;
      return `"${part}" holds ${shown}`;
    }
    if (/[. ]$/.test(part)) return `"${part}" ends in a ${part.endsWith('.') ? 'dot' : 'space'}`;
    if (RESERVED.has(part.split('.')[0].toLowerCase()))
      return `"${part}" is a reserved Windows device name`;
  }
  return null;
}

/** Every problem in a list of paths: one entry per bad path, one per case clash. */
export function findUnsafe(paths) {
  const problems = [];
  const seen = new Map();
  for (const p of paths) {
    const reason = unsafeReason(p);
    if (reason) problems.push({ path: p, reason });
    const key = p.toLowerCase();
    if (seen.has(key) && seen.get(key) !== p) {
      problems.push({ path: p, reason: `differs from "${seen.get(key)}" only in letter case` });
    } else {
      seen.set(key, p);
    }
  }
  return problems;
}

function trackedPaths() {
  const out = execFileSync('git', ['ls-files', '-z'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.split('\0').filter(Boolean);
}

function selfTest() {
  const cases = [
    ['bruno/a/b.yml', false],
    ['bruno/32. Access Pass/give a pass: the link.yml', true],
    ['docs/what?.md', true],
    ['src/aux.ts', true],
    ['src/auxiliary.ts', false],
    ['notes/trailing. /x', true],
    ['notes/trailing./x', true],
  ];
  for (const [p, bad] of cases) {
    if (Boolean(unsafeReason(p)) !== bad)
      throw new Error(`self-test: ${p} should be ${bad ? 'refused' : 'allowed'}`);
  }
  if (findUnsafe(['A.md', 'a.md']).length !== 1)
    throw new Error('self-test: a case clash must be refused');
  console.log(`windows-safe-paths self-test: ${cases.length + 1} cases pass`);
  return 0;
}

function main(argv) {
  if (argv.includes('--self-test')) return selfTest();
  const paths = trackedPaths();
  const problems = findUnsafe(paths);
  if (problems.length === 0) {
    console.log(
      `windows-safe-paths: ${paths.length} tracked paths, all safe to check out on Windows`
    );
    return 0;
  }
  for (const { path, reason } of problems) {
    console.log(`::error file=${path}::Windows cannot check this out: ${reason}`);
  }
  console.log(
    `${problems.length} path(s) would stop a Windows checkout. Rename them (a dash for a colon works).`
  );
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exitCode = main(process.argv.slice(2));
