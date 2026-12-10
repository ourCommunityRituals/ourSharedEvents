// vitest globals: true. The workflow that applies the CI skip rule from GitHub: dispatch only,
// stg only, writes only on a typed confirm, inputs through env, two secrets and only in the
// step that needs them, actions pinned to a commit.
const { readFileSync } = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const FILE = path.join(__dirname, '../../.github/workflows/stg-ci-edge-rule.yml');
const text = readFileSync(FILE, 'utf8');
const wf = yaml.load(text);
const steps = wf.jobs.rule.steps;
const step = (name) => steps.find((s) => s.name === name);

describe('stg ci edge rule workflow', () => {
  test('dispatch only, read-only repository token, one run at a time', () => {
    expect(Object.keys(wf.on)).toEqual(['workflow_dispatch']);
    expect(wf.permissions).toEqual({ contents: 'read' });
    expect(wf.concurrency).toEqual({ group: 'stg-ci-edge-rule', 'cancel-in-progress': false });
  });
  test('dry-run is the default and writing needs the typed confirm, checked first', () => {
    const { action, confirm } = wf.on.workflow_dispatch.inputs;
    expect(action.options).toEqual(['dry-run', 'apply', 'remove']);
    expect(action.default).toBe('dry-run');
    expect(confirm.default).toBe('');
    expect(steps[0].name).toBe('Check the request');
    expect(steps[0].run).toContain('"$CONFIRM" != "APPLY"');
  });
  test('inputs reach the shell through env, never written into a script', () => {
    for (const s of steps) {
      if (typeof s.run === 'string') expect(s.run, s.name).not.toContain('${{');
    }
  });
  test('stg only: production is never named as a target, and the script gets no --host flag', () => {
    expect(step('Rule').run).not.toMatch(/--host/);
    expect(step('Rule').run).toContain('cf-waf-stg-ci-skip.mjs');
  });
  test('carries exactly two secrets, only in the one step that uses them', () => {
    expect([...new Set(text.match(/secrets\.[A-Z0-9_]+/g))].sort()).toEqual([
      'secrets.CLOUDFLARE_WAF_EDIT_TOKEN',
      'secrets.OCR_CI_EDGE_TOKEN',
    ]);
    const withSecret = steps.filter((s) => JSON.stringify(s.env ?? {}).includes('secrets.'));
    expect(withSecret.map((s) => s.name)).toEqual(['Rule']);
    expect(text).not.toMatch(/ADMIN_KEY|wrangler|X_OCR_INTERNAL|OCR_CHECKER_EDGE_TOKEN/);
  });
  test('actions are pinned to a commit', () => {
    for (const s of steps.filter((x) => x.uses)) expect(s.uses).toMatch(/@[0-9a-f]{40}/);
  });
  test('the job runs in the stg-edge environment, where the secrets and the approval live', () => {
    expect(wf.jobs.rule.environment).toBe('stg-edge');
  });
});
