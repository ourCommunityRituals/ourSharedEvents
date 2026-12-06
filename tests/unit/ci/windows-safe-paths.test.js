/**
 * Every tracked file name must be one Windows can check out (OSE-2354,
 * scripts/ci/windows-safe-paths.mjs). The wiring is held too: the step runs in
 * the lint shard of OurSharedEvents CI/CD, self-test first.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

let w;

beforeAll(async () => {
  w = await import('../../../scripts/ci/windows-safe-paths.mjs');
});

describe('unsafeReason', () => {
  test.each([
    'bruno/ose-api/32. Access Pass and Online Pick (ADR-040 decision 13)/DEC13 - admin - 30 give an Access Pass - the link is this site.yml',
    'workers/oursharedevents/src/lib/street-map.ts',
    'docs/auxiliary-notes.md',
    '.github/workflows/ci.yml',
  ])('allowed: %s', (p) => {
    expect(w.unsafeReason(p)).toBeNull();
  });

  test.each([
    ['bruno/x/30 give an Access Pass: the link.yml', '":"'],
    ['docs/why?.md', '"?"'],
    ['docs/a*b.md', '"*"'],
    ['docs/<tag>.md', '"<"'],
    ['docs/pipe|name.md', '"|"'],
    ['docs/quote".md', 'holds """'],
    ['docs/tab\there.md', 'control character'],
    ['folder./file.md', 'dot'],
    ['folder /file.md', 'space'],
    ['src/con.ts', 'reserved'],
    ['src/LPT1', 'reserved'],
    ['src/nul.txt', 'reserved'],
  ])('refused: %s', (p, why) => {
    expect(w.unsafeReason(p)).toContain(why);
  });
});

describe('findUnsafe', () => {
  test('a case clash is one problem, on the second path', () => {
    const problems = w.findUnsafe(['docs/Readme.md', 'docs/README.md', 'docs/other.md']);
    expect(problems).toHaveLength(1);
    expect(problems[0].path).toBe('docs/README.md');
    expect(problems[0].reason).toContain('letter case');
  });

  test('a clean list has no problems', () => {
    expect(w.findUnsafe(['a/b.ts', 'a/c.ts'])).toEqual([]);
  });
});

describe('the real tree', () => {
  test('every tracked path can be checked out on Windows', () => {
    const out = execFileSync('git', ['ls-files', '-z'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    const problems = w.findUnsafe(out.split('\0').filter(Boolean));
    expect(problems).toEqual([]);
  });
});

describe('the wiring', () => {
  const wf = fs.readFileSync(
    path.join(__dirname, '../../../.github/workflows/oursharedevents-ci.yml'),
    'utf8'
  );

  test('the self-test and the check both run in the lint shard, self-test first', () => {
    const selfTest = wf.indexOf('node scripts/ci/windows-safe-paths.mjs --self-test');
    const check = wf.indexOf('node scripts/ci/windows-safe-paths.mjs\n');
    expect(selfTest).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(selfTest);
    for (const at of [selfTest, check]) {
      const before = wf.slice(Math.max(0, at - 300), at);
      expect(before).toContain("if: matrix.shard == 'lint'");
    }
  });
});
