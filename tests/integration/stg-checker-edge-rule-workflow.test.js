// vitest globals: true. The workflow that applies the checker edge rule from GitHub: dispatch
// only, stg only, writes only on a typed confirm, inputs through env, two secrets and only in
// the steps that need them, actions pinned to a commit.
const { readFileSync } = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const FILE = path.join(__dirname, '../../.github/workflows/stg-checker-edge-rule.yml');
const text = readFileSync(FILE, 'utf8');
const wf = yaml.load(text);
const steps = wf.jobs.rule.steps;
const step = (name) => steps.find((s) => s.name === name);

describe('stg checker edge rule workflow', () => {
  test('dispatch only, read-only repository token, one run at a time', () => {
    expect(Object.keys(wf.on)).toEqual(['workflow_dispatch']);
    expect(wf.permissions).toEqual({ contents: 'read' });
    expect(wf.concurrency).toEqual({ group: 'stg-checker-edge-rule', 'cancel-in-progress': false });
  });
  test('dry-run is the default and writing needs the typed confirm, checked first', () => {
    const { action, confirm } = wf.on.workflow_dispatch.inputs;
    expect(action.options).toEqual(['dry-run', 'apply', 'remove']);
    expect(action.default).toBe('dry-run');
    expect(confirm.default).toBe('');
    expect(steps[0].name).toBe('Check the request');
  });
  test('inputs reach the shell through env, never written into a script', () => {
    for (const s of steps) {
      if (typeof s.run === 'string') expect(s.run, s.name).not.toContain('${{');
    }
  });
  test('stg only: production is never named, and the script gets no --host flag', () => {
    expect(text).not.toMatch(/production/);
    expect(step('Rule').run).not.toMatch(/--host/);
  });
  test('carries exactly two secrets, only in the steps that use them', () => {
    expect([...new Set(text.match(/secrets\.[A-Z0-9_]+/g))].sort()).toEqual([
      'secrets.CLOUDFLARE_WAF_EDIT_TOKEN',
      'secrets.OCR_CHECKER_EDGE_TOKEN',
    ]);
    const withSecret = steps.filter((s) => JSON.stringify(s.env ?? {}).includes('secrets.'));
    expect(withSecret.map((s) => s.name)).toEqual(['Rule', 'Probe after apply']);
    expect(text).not.toMatch(/ADMIN_KEY|wrangler|X_OCR_INTERNAL|OCR_CI_EDGE_TOKEN/);
  });
  test('the probe runs only after an apply', () => {
    expect(step('Probe after apply').if).toBe("inputs.action == 'apply'");
  });
  test('actions are pinned to a commit', () => {
    for (const s of steps.filter((x) => x.uses)) expect(s.uses).toMatch(/@[0-9a-f]{40}/);
  });
  test('the job runs in the stg-edge environment, where the secrets and the approval live', () => {
    expect(wf.jobs.rule.environment).toBe('stg-edge');
  });
});
