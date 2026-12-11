// vitest globals: true. The workflow that deploys the heartbeat Worker (Jon's six rules,
// 2026-12-11): dispatch only, read-only token, one protected environment, no ref input,
// one secret-bearing step each, no echo of config, pinned actions, stg targets only.
const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const FILE = path.join(__dirname, '../../.github/workflows/heartbeat-deploy.yml');
const text = existsSync(FILE) ? readFileSync(FILE, 'utf8') : '';
const wf = text ? yaml.load(text) : { on: {}, jobs: { deploy: { steps: [] } } };
const job = wf.jobs.deploy;
const steps = job.steps;
const step = (name) => steps.find((s) => s.name === name);

describe('heartbeat deploy workflow', () => {
  test('the file exists', () => {
    expect(existsSync(FILE)).toBe(true);
  });
  test('dispatch only: no pull_request, no schedule, no push, and no ref input', () => {
    expect(Object.keys(wf.on)).toEqual(['workflow_dispatch']);
    expect(wf.on.workflow_dispatch?.inputs?.confirm?.default).toBe('');
    const names = Object.keys(wf.on.workflow_dispatch?.inputs ?? {});
    expect(names).toEqual(['confirm']);
    expect(text).not.toMatch(/inputs\.(ref|branch|sha)/);
  });
  test('read-only repository token, at workflow and job level, one run at a time', () => {
    expect(wf.permissions).toEqual({ contents: 'read' });
    expect(job.permissions ?? { contents: 'read' }).toEqual({ contents: 'read' });
    expect(wf.concurrency).toEqual({ group: 'heartbeat-deploy', 'cancel-in-progress': false });
  });
  test('the job runs in the heartbeat-deploy environment, where approval and secrets live', () => {
    expect(job.environment).toBe('heartbeat-deploy');
  });
  test('it deploys the commit it was dispatched from, and only from main', () => {
    const check = step('Check the request');
    expect(steps[0].name).toBe('Check the request');
    expect(check.run).toContain('refs/heads/main');
    expect(check.run).toContain('"$CONFIRM" != "DEPLOY"');
    const co = steps.find((s) => (s.uses || '').startsWith('actions/checkout'));
    expect(co.with?.ref).toBeUndefined();
    expect(co.with['persist-credentials']).toBe(false);
  });
  test('inputs and context reach the shell through env, never written into a script', () => {
    for (const s of steps) {
      if (typeof s.run === 'string') expect(s.run, s.name).not.toContain('${{');
    }
  });
  test('secrets: the deploy token and alert address, each only in the step that uses it', () => {
    expect([...new Set(text.match(/secrets\.[A-Z0-9_]+/g))].sort()).toEqual([
      'secrets.ALERT_WEBHOOK_URL',
      'secrets.CLOUDFLARE_DEPLOY_TOKEN',
    ]);
    const bySecret = (n) =>
      steps.filter((s) => JSON.stringify(s.env ?? {}).includes(`secrets.${n}`)).map((s) => s.name);
    expect(bySecret('CLOUDFLARE_DEPLOY_TOKEN')).toEqual(['Deploy', 'Set the alert address']);
    expect(bySecret('ALERT_WEBHOOK_URL')).toEqual(['Set the alert address']);
  });
  test('no config value is echoed, set -x is never on, and the address goes in by stdin', () => {
    expect(text).not.toMatch(/set -x|echo .*\$(CLOUDFLARE|ALERT)|--var|ALERT_WEBHOOK_URL=/);
    expect(step('Set the alert address').run).toContain('secret put ALERT_WEBHOOK_URL');
    expect(step('Set the alert address').run).toMatch(/printf '%s' "\$ALERT_WEBHOOK_URL" \|/);
  });
  test('actions are pinned to a commit', () => {
    for (const s of steps.filter((x) => x.uses)) expect(s.uses).toMatch(/@[0-9a-f]{40}/);
  });
  test("wrangler comes from the Worker's own lockfile, at the version the main Worker uses", () => {
    const dir = path.join(__dirname, '../../workers/heartbeat');
    const main = JSON.parse(
      readFileSync(path.join(__dirname, '../../workers/oursharedevents/package.json'), 'utf8')
    ).devDependencies.wrangler;
    const own = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const lock = JSON.parse(readFileSync(path.join(dir, 'package-lock.json'), 'utf8'));
    expect(own.devDependencies).toEqual({ wrangler: main });
    expect(lock.packages['node_modules/wrangler'].version).toBe(main);
    expect(step('Install wrangler')['working-directory']).toBe('workers/heartbeat');
    expect(step('Install wrangler').run).toContain('npm ci --ignore-scripts');
    expect(text).not.toMatch(/wrangler@|workers\/oursharedevents/);
    for (const n of ['Deploy', 'Set the alert address']) {
      expect(step(n)['working-directory'], n).toBe('workers/heartbeat');
      expect(step(n).run, n).toContain('npx --no-install wrangler');
    }
  });
  test('it deploys only the heartbeat Worker, and that Worker names only staging hosts', () => {
    expect(step('Deploy').run).toContain('wrangler deploy');
    const probe = readFileSync(
      path.join(__dirname, '../../workers/heartbeat/src/probe.ts'),
      'utf8'
    );
    const urls = probe.match(/https:\/\/[a-z.]+\/health/g);
    expect(urls.sort()).toEqual([
      'https://stg.oursharedevents.com/health',
      'https://stg.ourwkrp.com/health',
    ]);
  });
});
