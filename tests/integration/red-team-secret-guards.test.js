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
