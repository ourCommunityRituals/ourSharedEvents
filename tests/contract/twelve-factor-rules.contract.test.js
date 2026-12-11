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

/**
 * Honest records (CCR 2026-12-10, wave 4). The registry is the compliance record, so it must
 * say what 12factor.net asks next to what this repository enforces, name every deviation,
 * carry an owner, ticket and review date, and never claim "enforced" for a part no check covers.
 */
const ROLES = ['owner', 'platform', 'security'];
const UNCOVERED = /\b(not checked|unchecked|never (?:run|seen)|no (?:test|check)|opt-in|by hand|grandfathered)\b/i;
const today = () => new Date().toISOString().slice(0, 10);

/** Problems with one rule's record fields; pure so planted rules can be tested. */
function recordProblems(r, now = today()) {
  const p = [];
  if (typeof r.twelve_factor !== 'string' || r.twelve_factor.length < 20)
    p.push('twelve_factor missing');
  if (typeof r.deviation !== 'string' || !r.deviation.trim()) p.push('deviation missing');
  if (!ROLES.includes(r.owner)) p.push(`owner '${r.owner}' is not a role`);
  if (!/^OSE-\d+$/.test(r.ticket || '')) p.push('ticket missing');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.review_by || '') || Number.isNaN(Date.parse(r.review_by)))
    p.push('review_by missing');
  else if (r.review_by < now) p.push(`review_by ${r.review_by} has passed`);
  if (r.status === 'enforced' && r.gaps.some((g) => UNCOVERED.test(g)))
    p.push('enforced, but a gap names an uncovered part');
  return p;
}

/** The deviations table on the human page, as id -> row text. */
function deviationRows(doc) {
  const start = doc.indexOf('## How these rules differ from 12factor.net');
  if (start < 0) return new Map();
  const end = doc.indexOf('\n## ', start + 5);
  const section = doc.slice(start, end < 0 ? undefined : end);
  return new Map(
    section
      .split('\n')
      .filter((l) => /^\| (12F-[IVX]+|CCR) \|/.test(l))
      .map((l) => [l.split('|')[1].trim(), l])
  );
}

describe('twelve-factor registry is an honest record', () => {
  test.each(REG.rules.map((r) => [r.id, r]))(
    '%s has its record fields and an honest status',
    (_id, r) => {
      expect(recordProblems(r)).toEqual([]);
    }
  );

  test('every status in use is defined, and no rule uses a status that is gone', () => {
    expect(Object.keys(REG.statuses)).not.toContain('enforced-after-merge');
    for (const r of REG.rules) expect(Object.keys(REG.statuses)).toContain(r.status);
  });

  test('port binding (VII) and disposability (IX) are named as deviations', () => {
    for (const id of ['12F-VII', '12F-IX']) {
      expect(REG.rules.find((r) => r.id === id).deviation).toMatch(/^Deviation:/);
    }
  });

  test('every deviation is on the human page, word for word', () => {
    const rows = deviationRows(DOC);
    for (const r of REG.rules.filter((x) => x.deviation !== 'none')) {
      expect(rows.get(r.id), `${r.id} in the deviations table`).toBeTruthy();
      expect(rows.get(r.id)).toContain(r.deviation);
    }
  });

  test('the 12F-III literal count matches the baseline file', () => {
    const base = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'docs/governance/twelve-factor-baseline.json'), 'utf8')
    );
    const gap = REG.rules
      .find((r) => r.id === '12F-III')
      .gaps.find((g) => /twelve-factor-baseline\.json/.test(g));
    expect(gap).toBeTruthy();
    const counts = Object.values(base.hostLiterals);
    const total = counts.reduce((a, b) => a + b, 0);
    expect(gap).toContain(`(${total} in ${counts.length} files on `);
  });

  test('drift "block" mode is described as an alert, never as stopping a deploy', () => {
    const x = REG.rules.find((r) => r.id === '12F-X');
    const all = [x.rule, ...x.gaps].join(' ');
    expect(all).not.toMatch(/blocks only/);
    expect(all).toMatch(/alert, not a gate/);
    const section = DOC.slice(DOC.indexOf('## Dev/prod parity (12F-X)'));
    expect(section).toMatch(/does not stop a deploy or a merge/);
    expect(section).not.toMatch(/It blocks only when/);
  });

  test('the 2026-12-02 self-review is marked superseded', () => {
    const old = fs.readFileSync(
      path.join(ROOT, 'docs/governance/TWELVE-FACTOR-REVIEW-2026-12-02.md'),
      'utf8'
    );
    expect(old.split('\n').slice(0, 5).join('\n')).toMatch(/\*\*Superseded\.\*\*/);
  });
});

describe('honest-record checks catch planted faults', () => {
  const good = REG.rules.find((r) => r.id === '12F-II');
  const plant = (over) => ({ ...good, ...over });

  test.each([
    ['no 12factor.net text', { twelve_factor: '' }, /twelve_factor/],
    ['no deviation', { deviation: ' ' }, /deviation/],
    ['a person as owner', { owner: 'Jane Doe' }, /not a role/],
    ['no ticket', { ticket: 'TBD' }, /ticket/],
    ['a review date that has passed', { review_by: '2026-01-01' }, /has passed/],
    ['a review date that is not a date', { review_by: 'soon' }, /review_by missing/],
    [
      'enforced with an unchecked part',
      { status: 'enforced', gaps: ['Retention is not checked by any test.'] },
      /uncovered/,
    ],
    [
      'enforced with an opt-in part',
      { status: 'enforced', gaps: ['The dry run is opt-in.'] },
      /uncovered/,
    ],
  ])('planted: %s', (_name, over, re) => {
    expect(recordProblems(plant(over)).join('; ')).toMatch(re);
  });

  test.each(REG.rules.filter((r) => r.status === 'partial').map((r) => [r.id, r]))(
    'planted: %s marked enforced again is caught',
    (_id, r) => {
      expect(recordProblems({ ...r, status: 'enforced' }).join('; ')).toMatch(/uncovered/);
    }
  );

  test('planted: a partial rule may name an unchecked part', () => {
    expect(
      recordProblems(plant({ status: 'partial', gaps: ['Retention is not checked by any test.'] }))
    ).toEqual([]);
  });

  test('planted: a deviation missing from the page is caught', () => {
    const doc = DOC.replace(/^\| 12F-VII \|.*$/gm, '');
    expect(deviationRows(doc).has('12F-VII')).toBe(false);
    expect(deviationRows(DOC).has('12F-VII')).toBe(true);
  });
});
