// vitest globals: true. The workflow that applies the OSE-1509 rate-limit rule from GitHub:
// dispatch only, stg host only, writes only on a typed confirm, inputs through env, one secret
// and only in the step that needs it, actions pinned to a commit.
const { readFileSync } = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const FILE = path.join(__dirname, '../../.github/workflows/stg-rate-limit-rule.yml');
const text = readFileSync(FILE, 'utf8');
const wf = yaml.load(text);
const steps = wf.jobs.rule.steps;
const step = (name) => steps.find((s) => s.name === name);

describe('stg rate limit rule workflow', () => {
  test('dispatch only, read-only repository token, one run at a time', () => {
    expect(Object.keys(wf.on)).toEqual(['workflow_dispatch']);
    expect(wf.permissions).toEqual({ contents: 'read' });
    expect(wf.concurrency).toEqual({ group: 'stg-rate-limit-rule', 'cancel-in-progress': false });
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
  test('stg only: the one host is fixed, production is never a target', () => {
    const run = step('Rule').run;
    expect(run).toContain('cf-waf-rate-limit.mjs --host stg.oursharedevents.com');
    expect(run.match(/--host/g)).toHaveLength(1);
    expect(run).not.toMatch(/--host (www\.)?oursharedevents\.com/);
    expect(run).not.toContain('--ci-exempt');
  });
  test('carries exactly one secret, only in the one step that uses it', () => {
    expect([...new Set(text.match(/secrets\.[A-Z0-9_]+/g))]).toEqual([
      'secrets.CLOUDFLARE_WAF_EDIT_TOKEN',
    ]);
    const withSecret = steps.filter((s) => JSON.stringify(s.env ?? {}).includes('secrets.'));
    expect(withSecret.map((s) => s.name)).toEqual(['Rule']);
    expect(text).not.toMatch(/ADMIN_KEY|wrangler|X_OCR_INTERNAL/);
  });
  test('actions are pinned to a commit', () => {
    for (const s of steps.filter((x) => x.uses)) expect(s.uses).toMatch(/@[0-9a-f]{40}/);
  });
  test('the job runs in the stg-edge environment, where the secret and the approval live', () => {
    expect(wf.jobs.rule.environment).toBe('stg-edge');
  });
});
