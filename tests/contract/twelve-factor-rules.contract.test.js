/**
 * Twelve-factor rules, contract layer (docs/governance/twelve-factor-rules.json).
 *
 * The registry is the contract between the written rules and CI:
 *   - all twelve factors and the CCR gate are present, once each, with a known status;
 *   - every check a rule names exists, and is run by at least one workflow (a check no
 *     workflow runs is not enforcement: "coverage is what CI runs", AGENTS.md);
 *   - a rule that claims to be enforced names a check, and a rule that is not fully
 *     enforced names its gap (gaps are never left out);
 *   - the human page (TWELVE-FACTOR.md) lists the same ids with the same status words.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const REG = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/governance/twelve-factor-rules.json'), 'utf8'));
const DOC = fs.readFileSync(path.join(ROOT, 'docs/governance/TWELVE-FACTOR.md'), 'utf8');
const WF_DIR = path.join(ROOT, '.github/workflows');
const WORKFLOWS = fs
  .readdirSync(WF_DIR)
  .filter((f) => /\.ya?ml$/.test(f))
  .map((f) => fs.readFileSync(path.join(WF_DIR, f), 'utf8'))
  .join('\n');

const FACTORS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'].map((n) => `12F-${n}`);
const ids = REG.rules.map((r) => r.id);

/** A check counts as run when a workflow names it (worker scripts run from the worker folder as scripts/<name>). */
function runByWorkflow(check) {
  if (WORKFLOWS.includes(check)) return true;
  const base = path.basename(check);
  if (check.startsWith('workers/oursharedevents/scripts/')) return WORKFLOWS.includes(`scripts/${base}`);
  return new RegExp(`scripts/(ci/)?${base.replace(/[.]/g, '[.]')}\\b`).test(WORKFLOWS);
}

describe('twelve-factor rule registry', () => {
  test('every factor and the CCR gate appear exactly once', () => {
    expect([...ids].sort()).toEqual([...FACTORS, 'CCR'].sort());
    expect(new Set(ids).size).toBe(ids.length);
  });

  test.each(REG.rules.map((r) => [r.id, r]))('%s has a known status and a rule sentence', (_id, r) => {
    expect(Object.keys(REG.statuses)).toContain(r.status);
    expect(r.rule.length).toBeGreaterThan(20);
    expect(Array.isArray(r.gaps)).toBe(true);
  });

  test.each(REG.rules.filter((r) => r.status !== 'platform').map((r) => [r.id, r]))(
    '%s names at least one check, and each exists and is run by a workflow',
    (_id, r) => {
      expect(r.checks.length).toBeGreaterThan(0);
      for (const c of r.checks) {
        expect(fs.existsSync(path.join(ROOT, c)), `${c} exists`).toBe(true);
        expect(runByWorkflow(c), `${c} is run by a workflow`).toBe(true);
      }
    }
  );

  test.each(REG.rules.filter((r) => r.status !== 'enforced').map((r) => [r.id, r]))(
    '%s is not fully enforced, so it names its gap',
    (_id, r) => {
      if (r.status === 'platform' && r.id === '12F-VII') return; // nothing in this repo to break
      expect(r.gaps.length).toBeGreaterThan(0);
    }
  );

  test('12F-X says plainly that it is not met today', () => {
    const x = REG.rules.find((r) => r.id === '12F-X');
    expect(x.status).toBe('report-only');
    expect(x.gaps.join(' ')).toMatch(/Not met today/);
  });

  test.each(REG.rules.map((r) => [r.id, r]))('%s is on the human page with its status', (id, r) => {
    const row = DOC.split('\n').find((l) => l.startsWith(`| ${id} |`));
    expect(row, `${id} row in TWELVE-FACTOR.md`).toBeTruthy();
    const word = { 'enforced-after-merge': 'enforced after merge', 'report-only': 'report-only' }[r.status] ?? r.status;
    expect(row).toContain(word);
  });
});
