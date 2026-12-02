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
const yaml = require('js-yaml');
const WF_DIR = path.join(ROOT, '.github/workflows');
const WF_FILES = fs.readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f));

/**
 * The commands workflows really execute: every step's `run:` from the parsed YAML, with
 * comment lines dropped. A check named only in a comment, a name: or an env value is not run.
 */
function runCommands(texts) {
  const lines = [];
  for (const text of texts) {
    const wf = yaml.load(text) || {};
    for (const job of Object.values(wf.jobs || {})) {
      for (const step of job.steps || []) {
        if (typeof step.run !== 'string') continue;
        for (const l of step.run.split('\n')) {
          const t = l.trim();
          if (t && !t.startsWith('#')) lines.push(t);
        }
      }
    }
  }
  return lines.join('\n');
}
const WF_TEXTS = WF_FILES.map((f) => fs.readFileSync(path.join(WF_DIR, f), 'utf8'));
const RUN = runCommands(WF_TEXTS);

const FACTORS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'].map((n) => `12F-${n}`);
const ids = REG.rules.map((r) => r.id);

/** A check counts as run when a step's command runs it (worker scripts run from the worker folder as scripts/<name>). */
function runByWorkflow(check, run = RUN) {
  if (run.includes(check)) return true;
  const base = path.basename(check);
  if (check.startsWith('workers/oursharedevents/scripts/')) return run.includes(`scripts/${base}`);
  return new RegExp(`scripts/(ci/)?${base.replace(/[.]/g, '[.]')}\\b`).test(run);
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

describe('a check counts as run only when a step executes it', () => {
  const ccrFile = WF_FILES.find((f) => f === 'ccr-gate.yml');
  const others = WF_FILES.filter((f) => f !== ccrFile).map((f) => fs.readFileSync(path.join(WF_DIR, f), 'utf8'));
  const ccrText = fs.readFileSync(path.join(WF_DIR, ccrFile), 'utf8');

  test('the real ccr-gate workflow runs the CCR gate', () => {
    expect(runByWorkflow('scripts/ci/ccr-gate.mjs', runCommands([ccrText, ...others]))).toBe(true);
  });

  test('planted: the CCR invocation removed, its comment kept, is caught', () => {
    const wf = yaml.load(ccrText);
    for (const job of Object.values(wf.jobs)) {
      for (const step of job.steps || []) {
        if (typeof step.run === 'string' && step.run.includes('ccr-gate.mjs')) step.run = 'echo skipped';
      }
    }
    const planted = yaml.dump(wf);
    expect(ccrText).toMatch(/#.*ccr-gate\.mjs/); // the comment that used to satisfy this contract
    expect(runByWorkflow('scripts/ci/ccr-gate.mjs', runCommands([planted, ...others]))).toBe(false);
  });

  test('planted: a check named only in a commented run line is caught', () => {
    const text = 'jobs:\n  a:\n    steps:\n      - run: |\n          # node scripts/ci/config-literals.mjs\n          echo hi\n';
    expect(runByWorkflow('scripts/ci/config-literals.mjs', runCommands([text]))).toBe(false);
  });
});
