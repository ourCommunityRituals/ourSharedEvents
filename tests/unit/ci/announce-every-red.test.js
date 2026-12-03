/* eslint-disable security/detect-non-literal-fs-filename -- reads the repo's own workflow files */
/**
 * [Claude] Every scheduled workflow either announces its own red run or is on a
 * named list with a reason, and that list may only shrink.
 *
 * Why: a red scheduled run only reaches whoever last edited its cron. "Stock data
 * (stg)" failed every day from 2026-11-07 unseen, and the rate-limit nightly has gone
 * 60 nights without a pass. scripts/ci/announce-run.mjs opens one issue per check and
 * closes it on the next green run; this test keeps that wired in, and makes a NEW
 * scheduled workflow choose: announce, or be listed here with a reason.
 *
 * Born red: the detector is run on planted workflow texts below (no announce job, a job
 * the announce job does not wait for, a wrong permission, a reused key), so it cannot
 * pass vacuously. The repo's own workflows are then held to it.
 */
const { readdirSync, readFileSync } = require('fs');
const { join } = require('path');
const yaml = require('js-yaml');

const DIR = join(__dirname, '..', '..', '..', '.github', 'workflows');
const KEY_RE = /^[a-z0-9][a-z0-9-]{0,48}$/;

// Scheduled workflows that do not announce yet, with the reason. This list may only
// shrink: a workflow that starts announcing must be removed from it (checked below).
const EXEMPT = {
  // Private by design: a red security run is reported through the private red-runs
  // status with a named owner, never as a public issue.
  'advanced-security-scan.yml': 'security: private red-runs status',
  'branch-protection-drift.yml': 'security: private red-runs status',
  'codeql.yml': 'security: private red-runs status',
  'dast-zap-baseline.yml': 'security: private red-runs status',
  'hub-read-token-check.yml': 'security: private red-runs status',
  'security-monitoring.yml': 'security: opens its own Linear issues',
  'security-regression.yml': 'security: private red-runs status',
  'security-scan.yml': 'security: private red-runs status',
  'security-sla-enforcement.yml': 'security: private red-runs status',
  // The main chain: a red main push is visible as the red status on main itself.
  'oursharedevents-ci.yml': 'the main chain; red shows on main',
  // Not yet done. Each is a follow-up; take the entry out when it announces.
  'ci-cost-collector.yml': 'follow-up: not yet announcing',
  'client-test-site.yml': 'follow-up: not yet announcing',
  'conformance-report.yml': 'follow-up: not yet announcing',
  'mobile-workability-audit.yml': 'follow-up: not yet announcing',
  'premature-close-detector.yml': 'follow-up: not yet announcing',
  // A pull_request workflow: an issues: write job here widens the reviewed list in
  // tests/integration/workflow-token-hardening.test.js, which is a security decision.
  'mutation-testing.yml': 'pull_request workflow: needs a reviewed token decision',
  'review-canary.yml': 'follow-up: not yet announcing',
  'staging-event-lifecycle.yml': 'follow-up: not yet announcing',
  'wcag-audit.yml': 'follow-up: not yet announcing',
};

// Evaluate a deliberately small expression grammar for schedule. Unknown inputs can
// be true or false; a condition is accepted only when schedule makes it surely true.
function scheduleCondition(text) {
  const tokens = [];
  let rest = text;
  while (rest.trim()) {
    rest = rest.trimStart();
    const m = /^(?:&&|\|\||==|\(|\)|'(?:[^']|'')*'|[A-Za-z_][A-Za-z0-9_.]*)/.exec(rest);
    if (!m) return false;
    tokens.push(m[0]);
    rest = rest.slice(m[0].length);
  }
  let pos = 0;
  const and = (a, b) =>
    a === false || b === false ? false : a === true && b === true ? true : null;
  const or = (a, b) =>
    a === true || b === true ? true : a === false && b === false ? false : null;
  function expression(depth) {
    let value = conjunction(depth);
    while (tokens[pos] === '||') {
      if (depth === 0) throw new Error('top-level or');
      pos++;
      value = or(value, conjunction(depth));
    }
    return value;
  }
  function conjunction(depth) {
    let value = atom(depth);
    while (tokens[pos] === '&&') {
      pos++;
      value = and(value, atom(depth));
    }
    return value;
  }
  function atom(depth) {
    if (tokens[pos] === '(') {
      pos++;
      const value = expression(depth + 1);
      if (tokens[pos++] !== ')') throw new Error('missing close');
      return value;
    }
    const name = tokens[pos++];
    if (
      !name ||
      !/^(?:github\.event_name|inputs\.[A-Za-z_][A-Za-z0-9_-]*|github\.event\.inputs\.[A-Za-z_][A-Za-z0-9_-]*)$/.test(
        name
      ) ||
      tokens[pos++] !== '=='
    ) {
      throw new Error('unsupported condition');
    }
    const literal = tokens[pos++];
    if (!literal || !/^'(?:[^']|'')*'$/.test(literal)) throw new Error('expected string');
    return name === 'github.event_name'
      ? literal.slice(1, -1).replace(/''/g, "'").toLowerCase() === 'schedule'
      : null;
  }
  try {
    const result = expression(0);
    return pos === tokens.length && result === true;
  } catch {
    return false;
  }
}

/** The announce condition must be: always() && main-only [&& schedule-safe condition]. */
function conditionProblem(raw) {
  const c = String(raw || '')
    .replace(/^\s*\$\{\{|\}\}\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!/^always\(\) && /.test(c)) return 'announce must start with always() &&';
  if (!/^always\(\) && github\.ref == 'refs\/heads\/main'( && |$)/.test(c)) {
    return 'announce must be limited to main, as the second leading condition';
  }
  if (/success\(\)|failure\(\)|cancelled\(\)|!=|needs\s*[.[]/.test(c)) {
    return 'announce condition may not depend on a result or exclude main';
  }
  const prefix = "always() && github.ref == 'refs/heads/main'";
  const rest = c.slice(prefix.length);
  if (rest && (!rest.startsWith(' && ') || !scheduleCondition(rest.slice(4)))) {
    return 'announce condition must allow scheduled runs';
  }
  return '';
}

/** Problems with one workflow's announce wiring, as short strings. [] when sound. */
function problems(text, seenKeys = new Set()) {
  const out = [];
  let doc;
  try {
    doc = yaml.load(text);
  } catch {
    return ['workflow is not valid YAML'];
  }
  const jobs = doc && doc.jobs ? doc.jobs : {};
  const ann = jobs.announce;
  if (!ann) {
    return ['no `announce` job'];
  }
  const others = Object.keys(jobs).filter((j) => j !== 'announce');
  const needs = [].concat(ann.needs || []);
  for (const j of others) if (!needs.includes(j)) out.push(`announce does not wait for job "${j}"`);
  const cond = conditionProblem(ann.if);
  if (cond) out.push(cond);
  const perms = ann.permissions || {};
  if (perms.issues !== 'write') out.push('announce needs issues: write');
  if (perms.contents !== 'read') out.push('announce must have contents: read only');
  const extra = Object.keys(perms).filter(
    (k) =>
      !['contents', 'issues', 'actions'].includes(k) || (k === 'actions' && perms[k] !== 'read')
  );
  if (extra.length) out.push(`announce has a permission it may not: ${extra.join(', ')}`);
  const grants = (perms) =>
    perms === 'write-all' || (perms && typeof perms === 'object' && perms.issues === 'write');
  if (grants(doc.permissions)) out.push('issues: write must be on the announce job only');
  for (const j of others) {
    if (grants(jobs[j] && jobs[j].permissions)) {
      out.push(`issues: write must be on the announce job only, not "${j}"`);
    }
  }
  if (ann.permissions === 'write-all') out.push('announce may not use write-all');
  for (const s of ann.steps || []) {
    if (s && s.if !== undefined) out.push('announce steps may not carry an if: keep it on the job');
  }
  const step = (ann.steps || []).find((s) => /announce-run\.mjs/.test(String(s.run || '')));
  if (!step) out.push('announce job does not run scripts/ci/announce-run.mjs');
  else {
    const key = step.env && step.env.ANNOUNCE_KEY;
    if (!key || !KEY_RE.test(String(key))) out.push('ANNOUNCE_KEY missing or not a plain key');
    else if (seenKeys.has(key)) out.push(`ANNOUNCE_KEY "${key}" is used by another workflow`);
    else seenKeys.add(key);
    if (!(step.env && step.env.ANNOUNCE_TITLE)) out.push('ANNOUNCE_TITLE missing');
    if (!/^\s*\$\{\{\s*toJSON\(\s*needs\s*\)\s*\}\}\s*$/.test(String(step.env && step.env.NEEDS))) {
      out.push('NEEDS must be ${{ toJSON(needs) }}');
    }
    if (
      !/^\s*\$\{\{\s*(?:github\.token|secrets\.GITHUB_TOKEN)\s*\}\}\s*$/.test(
        String(step.env && step.env.GITHUB_TOKEN)
      )
    ) {
      out.push('GITHUB_TOKEN must be set from github.token');
    }
  }
  return out;
}

const GOOD = `
on: { schedule: [{ cron: '1 2 * * *' }] }
permissions: { contents: read }
jobs:
  work:
    runs-on: ubuntu-24.04
    steps: [{ run: echo hi }]
  announce:
    needs: [work]
    if: \${{ always() && github.ref == 'refs/heads/main' }}
    permissions: { contents: read, issues: write }
    steps:
      - run: node scripts/ci/announce-run.mjs
        env: { ANNOUNCE_KEY: planted-check, ANNOUNCE_TITLE: x, NEEDS: '\${{ toJSON(needs) }}', GITHUB_TOKEN: '\${{ github.token }}' }
`;

describe('announce wiring detector (planted faults)', () => {
  test('a sound workflow has no problems', () => {
    expect(problems(GOOD)).toEqual([]);
  });
  test('no announce job is caught', () => {
    expect(problems(GOOD.replace('announce:', 'other:'))).toContain('no `announce` job');
  });
  test('a job the announce job does not wait for is caught', () => {
    const t = GOOD.replace(
      'steps: [{ run: echo hi }]',
      'steps: [{ run: echo hi }]\n  extra:\n    runs-on: ubuntu-24.04\n    steps: [{ run: echo hi }]'
    );
    expect(problems(t).join()).toMatch(/does not wait for job "extra"/);
  });
  test('a missing always() is caught', () => {
    expect(problems(GOOD.replace('always() && ', '')).join()).toMatch(/always\(\)/);
  });
  test('a success-only, non-main or bypassable condition is caught', () => {
    expect(problems(GOOD.replace('always() &&', 'always() && success() &&')).join()).toMatch(
      /main|result/
    );
    expect(problems(GOOD.replace("== 'refs/heads/main'", "!= 'refs/heads/main'")).join()).toMatch(
      /main/
    );
    expect(
      problems(GOOD.replace("'refs/heads/main' }}", "'refs/heads/main' || true }}")).join()
    ).toMatch(/main/);
  });
  test('a missing NEEDS or GITHUB_TOKEN binding is caught', () => {
    expect(problems(GOOD.replace("NEEDS: '${{ toJSON(needs) }}', ", '')).join()).toMatch(/NEEDS/);
    expect(problems(GOOD.replace(", GITHUB_TOKEN: '${{ github.token }}'", '')).join()).toMatch(
      /GITHUB_TOKEN/
    );
  });
  test('a write permission beyond issues is caught', () => {
    expect(problems(GOOD.replace('issues: write', 'issues: write, actions: write')).join()).toMatch(
      /may not/
    );
    expect(problems(GOOD.replace('issues: write', 'issues: write, checks: read')).join()).toMatch(
      /may not/
    );
  });
  test('a bypassing disjunction or a result-dependent condition is caught', () => {
    const bad =
      "always() && (github.event_name == 'workflow_dispatch' || github.ref == 'refs/heads/main')";
    expect(
      problems(GOOD.replace("always() && github.ref == 'refs/heads/main'", bad)).join()
    ).toMatch(/main/);
    expect(
      problems(GOOD.replace('always() &&', "always() && needs.work.result == 'failure' &&")).join()
    ).toMatch(/main|result/);
  });
  test('indexed needs access, a dispatch-only condition and a step if are caught', () => {
    expect(
      problems(
        GOOD.replace('always() &&', "always() && needs['work'].result == 'failure' &&")
      ).join()
    ).toMatch(/main|result/);
    expect(
      problems(
        GOOD.replace(
          "github.ref == 'refs/heads/main'",
          "github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch'"
        )
      ).join()
    ).toMatch(/scheduled/);
    expect(
      problems(
        GOOD.replace(
          '- run: node scripts',
          "- if: needs.work.result == 'success'\n        run: node scripts"
        )
      ).join()
    ).toMatch(/step/);
  });
  test('schedule must satisfy the whole condition, not just a substring', () => {
    const base = "always() && github.ref == 'refs/heads/main'";
    const conditions = [
      `${base} && github.event_name == 'schedule' && false`,
      `${base} && (github.event_name == 'schedule' && github.event.inputs.runs == '50000' || github.event_name == 'workflow_dispatch')`,
      `${base} && github.event_name == 'workflow_dispatch' && 'github.event_name == ''schedule'''`,
      `${base} && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch') && false`,
      `${base} && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch') || true`,
      `${base} && contains('schedule', github.event_name)`,
      `${base} && github.event['name'] == 'workflow_dispatch'`,
    ];
    for (const condition of conditions) {
      expect(problems(GOOD.replace(base, condition)), condition).not.toEqual([]);
    }
    const accepted = `${base} && (github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && github.event.inputs.runs == '50000'))`;
    expect(problems(GOOD.replace(base, accepted))).toEqual([]);
  });
  test('mutually exclusive schedule and dispatch conditions are caught', () => {
    const base = "always() && github.ref == 'refs/heads/main'";
    const condition = `${base} && github.event_name == 'schedule' && github.event_name == 'workflow_dispatch'`;
    expect(problems(GOOD.replace(base, condition)).join()).toMatch(/scheduled/);
  });
  test('NEEDS and token bindings must be complete expressions, not substrings', () => {
    for (const value of [
      'toJSON(needs)',
      '${{ toJSON(needs) }} trailing',
      '${{ toJSON(needs) || null }}',
      'prefix ${{ toJSON(needs) }}',
    ]) {
      expect(problems(GOOD.replace('${{ toJSON(needs) }}', value)).join(), value).toMatch(/NEEDS/);
    }
    for (const value of [
      'github.token',
      '${{ github.token }} trailing',
      '${{ github.token || secrets.OTHER }}',
      'prefix ${{ secrets.GITHUB_TOKEN }}',
    ]) {
      expect(problems(GOOD.replace('${{ github.token }}', value)).join(), value).toMatch(
        /GITHUB_TOKEN/
      );
    }
    expect(problems(GOOD.replace('${{ github.token }}', '${{ secrets.GITHUB_TOKEN }}'))).toEqual(
      []
    );
  });
  test('issues: write on another job or write-all is caught', () => {
    const other = GOOD.replace(
      'steps: [{ run: echo hi }]',
      'permissions: { issues: write }\n    steps: [{ run: echo hi }]'
    );
    expect(problems(other).join()).toMatch(/not "work"/);
    expect(
      problems(
        GOOD.replace('permissions: { contents: read }\njobs', 'permissions: write-all\njobs')
      ).join()
    ).toMatch(/announce job only/);
    expect(
      problems(
        GOOD.replace('permissions: { contents: read, issues: write }', 'permissions: write-all')
      ).join()
    ).toMatch(/write-all/);
  });
  test('a wrong permission is caught', () => {
    expect(problems(GOOD.replace('issues: write', 'issues: read')).join()).toMatch(/issues: write/);
    expect(
      problems(
        GOOD.replace(
          'permissions: { contents: read }\njobs',
          'permissions: { contents: read, issues: write }\njobs'
        )
      ).join()
    ).toMatch(/announce job only/);
  });
  test('a reused key is caught', () => {
    const seen = new Set(['planted-check']);
    expect(problems(GOOD, seen).join()).toMatch(/used by another workflow/);
  });
});

describe('scheduled workflows announce their red runs', () => {
  const files = readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f));
  const scheduled = files.filter((f) => {
    const doc = yaml.load(readFileSync(join(DIR, f), 'utf8'));
    return doc && doc.on && doc.on.schedule;
  });
  const announcing = scheduled.filter((f) => !EXEMPT[f]);

  test('the scan finds the scheduled workflows', () => {
    expect(scheduled.length).toBeGreaterThanOrEqual(20);
    expect(announcing.length).toBeGreaterThanOrEqual(5);
  });

  test('every scheduled workflow not on the list announces, soundly', () => {
    const seen = new Set();
    const bad = {};
    for (const f of announcing) {
      const p = problems(readFileSync(join(DIR, f), 'utf8'), seen);
      if (p.length) bad[f] = p;
    }
    expect(bad).toEqual({});
  });

  test('a listed workflow does not announce yet (take it off the list when it does)', () => {
    const stale = Object.keys(EXEMPT).filter(
      (f) => scheduled.includes(f) && problems(readFileSync(join(DIR, f), 'utf8')).length === 0
    );
    expect(stale).toEqual([]);
  });

  test('every listed workflow still exists and is still scheduled', () => {
    const gone = Object.keys(EXEMPT).filter((f) => !scheduled.includes(f));
    expect(gone).toEqual([]);
  });
});
