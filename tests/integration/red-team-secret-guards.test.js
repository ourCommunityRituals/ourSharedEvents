/**
 * The adversarial workflow holds staging secrets, so every job in it must keep
 * all three ADR-012 0.2 guards, whatever its conclusion test says (2026-12-08).
 * T5 now runs after a red chain too, so the conclusion test is no longer a guard:
 * only these three keep PR code away from the secrets.
 * Rule W in scripts/check-pr-secret-exposure.mjs locks the first two; it did
 * not lock the same-repository guard, so this test does.
 */
const { readFileSync } = require('fs');
const { join } = require('path');
const yaml = require('js-yaml');

const GUARDS = [
  "github.event.workflow_run.event == 'push'",
  "github.event.workflow_run.head_branch == 'main'",
  'github.event.workflow_run.head_repository.full_name == github.repository',
];

const missingGuards = (wf) => {
  const out = [];
  for (const [job, def] of Object.entries(wf.jobs || {})) {
    const cond = String((def && def.if) ?? '');
    for (const g of GUARDS) if (!cond.includes(g)) out.push(`${job}: ${g}`);
  }
  return out;
};

const wfWith = (cond) => ({ jobs: { j: { if: cond } } });

describe('detector controls', () => {
  test('passes a job that has all three guards', () => {
    expect(missingGuards(wfWith(`x != 'cancelled' && ${GUARDS.join(' && ')}`))).toEqual([]);
  });
  test.each(GUARDS)('flags a job missing: %s', (g) => {
    const cond = GUARDS.filter((x) => x !== g).join(' && ');
    expect(missingGuards(wfWith(cond))).toEqual([`j: ${g}`]);
  });
});

test('every job in red-team-adversarial.yml keeps all three guards', () => {
  const wf = yaml.load(
    readFileSync(join(__dirname, '..', '..', '.github', 'workflows', 'red-team-adversarial.yml'), 'utf8')
  );
  expect(Object.keys(wf.jobs).length).toBeGreaterThan(0);
  expect(missingGuards(wf)).toEqual([]);
});

// Evaluate the T5 `if:` (an && chain of == / != tests on workflow_run fields)
// for a given source run, so the behaviour itself is tested, not its wording.
const runs = (cond, run) =>
  cond
    .replace(/\s+/g, ' ')
    .split(' && ')
    .every((term) => {
      const m = term.trim().match(/^github\.event\.workflow_run\.([\w.]+) (==|!=) (?:'([^']*)'|github\.repository)$/);
      if (!m) throw new Error(`unparsed term: ${term}`);
      const val = m[1] === 'head_repository.full_name' ? run.repo : run[m[1]];
      const want = m[3] === undefined ? 'o/r' : m[3];
      return m[2] === '==' ? val === want : val !== want;
    });

describe('T5 runs after every finished main push run, never after anything else', () => {
  const wf = yaml.load(
    readFileSync(join(__dirname, '..', '..', '.github', 'workflows', 'red-team-adversarial.yml'), 'utf8')
  );
  const cond = String(wf.jobs['red-team-staging'].if);
  const main = { event: 'push', head_branch: 'main', repo: 'o/r' };
  test.each([
    ['success', true],
    ['failure', true],
    ['skipped', true],
    ['timed_out', true],
    ['cancelled', false],
  ])('main push run, conclusion %s -> %s', (conclusion, expected) => {
    expect(runs(cond, { ...main, conclusion })).toBe(expected);
  });
  test.each([
    ['a pull_request run', { event: 'pull_request' }],
    ['another branch', { head_branch: 'full-pipeline/x' }],
    ['a fork', { repo: 'evil/fork' }],
  ])('%s never runs T5, even when it failed or succeeded', (_n, over) => {
    for (const conclusion of ['success', 'failure']) {
      expect(runs(cond, { ...main, ...over, conclusion })).toBe(false);
    }
  });
});
