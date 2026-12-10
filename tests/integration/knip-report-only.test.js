/**
 * Dead-code report (knip), report only. Part of the Jon conditions for adding it:
 * 1 exact pin + lockfile + install without scripts; 2 never fixes or deletes;
 * 3 its own job, contents:read, no secrets/environment, actions pinned by SHA,
 * never on a fork PR; 4 output only to a job summary or artifact, nothing commits;
 * 5 the config (executed code) is owned by CODEOWNERS; 8 ignore entries carry a reason.
 */

const { readFileSync, existsSync } = require('fs');
const { join } = require('path');
const yaml = require('js-yaml');

const ROOT = join(__dirname, '..', '..');
// eslint-disable-next-line security/detect-non-literal-fs-filename -- fixed repo-relative paths
const read = (p) => readFileSync(join(ROOT, p), 'utf-8');
const WORKFLOW = '.github/workflows/dead-code-report.yml';

describe('knip: pin and lockfile (condition 1)', () => {
  const pkg = () => JSON.parse(read('tools/knip/package.json'));

  test('knip is the only dependency and its version is exact', () => {
    const p = pkg();
    expect(Object.keys(p.dependencies || {})).toEqual(['knip']);
    expect(p.dependencies.knip).toMatch(/^\d+\.\d+\.\d+$/);
    expect(p.devDependencies || {}).toEqual({});
  });

  test('the lockfile resolves knip to that exact version, with integrity hashes', () => {
    const lock = JSON.parse(read('tools/knip/package-lock.json'));
    expect(lock.packages['node_modules/knip'].version).toBe(pkg().dependencies.knip);
    for (const [name, entry] of Object.entries(lock.packages)) {
      if (!name) continue;
      expect(entry.integrity, `${name} has no integrity hash`).toMatch(/^sha512-/);
    }
  });

  test('every package resolves from the npm registry and none has an install script', () => {
    const lock = JSON.parse(read('tools/knip/package-lock.json'));
    for (const [name, entry] of Object.entries(lock.packages)) {
      if (!name) continue;
      expect(entry.resolved, `${name} resolved from outside the registry`).toMatch(
        /^https:\/\/registry\.npmjs\.org\//
      );
      expect(entry.hasInstallScript, `${name} has an install script`).toBeUndefined();
    }
  });

  test('no dependabot or automatic bump touches tools/knip', () => {
    const cfg = existsSync(join(ROOT, '.github/dependabot.yml'))
      ? read('.github/dependabot.yml')
      : '';
    expect(cfg).not.toMatch(/tools\/knip/);
  });
});

describe('knip: workflow is locked down (conditions 2, 3, 4)', () => {
  const text = () => read(WORKFLOW);
  const wf = () => yaml.load(text());

  test('it has one job, contents:read only, no environment', () => {
    const w = wf();
    expect(w.permissions).toEqual({ contents: 'read' });
    const jobs = Object.values(w.jobs);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].environment).toBeUndefined();
    expect(
      jobs[0].permissions === undefined ||
        JSON.stringify(jobs[0].permissions) === '{"contents":"read"}'
    ).toBe(true);
    expect(jobs[0]['runs-on']).toBe('ubuntu-24.04');
  });

  test('no secret, token or hub-read reference anywhere', () => {
    expect(text()).not.toMatch(/secrets\./);
    expect(text()).not.toMatch(/OCR_HUB_READ|GITHUB_TOKEN|DOPPLER|CLOUDFLARE/);
  });

  test('it never runs on a fork PR or on a trigger that carries secrets', () => {
    const w = wf();
    const on = w.on;
    expect(Object.keys(on).sort()).toEqual(['pull_request', 'schedule', 'workflow_dispatch']);
    expect(on.pull_request.paths.every((p) => p.startsWith('tools/knip/') || p === WORKFLOW)).toBe(
      true
    );
    const job = Object.values(w.jobs)[0];
    expect(job.if).toContain('github.event.pull_request.head.repo.full_name');
  });

  test('every action is pinned by a full commit SHA', () => {
    const uses = [...text().matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map((m) => m[1]);
    expect(uses.length).toBeGreaterThan(0);
    for (const u of uses) expect(u, u).toMatch(/@[0-9a-f]{40}$/);
  });

  test('checkout keeps no credentials; installs run without scripts', () => {
    const t = text();
    expect(t).toMatch(/persist-credentials:\s*false/);
    const installs = [...t.matchAll(/^\s*run:.*npm (?:ci|install)[^\n]*/gm)].map((m) => m[0]);
    expect(installs.length).toBeGreaterThan(0);
    for (const i of installs) expect(i).toContain('--ignore-scripts');
    expect(t).not.toMatch(/npm install\b/);
  });

  test('report only: no fix, no file removal, no commit, no push, no PR', () => {
    const t = text();
    expect(t).not.toMatch(/--fix|--allow-remove-files|--format\b/);
    expect(t).not.toMatch(/git (?:add|commit|push)|gh pr|gh api|create-pull-request/);
  });

  test('output goes to the job summary and an artifact', () => {
    const t = text();
    expect(read('tools/knip/run-report.mjs')).toContain('GITHUB_STEP_SUMMARY');
    expect(t).toMatch(/actions\/upload-artifact@[0-9a-f]{40}/);
  });

  test('a flag does not fail the job, but a broken run does (knip exit codes 0 and 1 only)', () => {
    expect(text()).toContain('node tools/knip/run-report.mjs');
    const script = read('tools/knip/run-report.mjs');
    expect(script).toMatch(/knipStatus > 1/);
    expect(script).toMatch(/process\.exit\(2\)/);
  });
});

describe('knip: config is owned and explained (conditions 5, 8)', () => {
  test('CODEOWNERS routes tools/knip to the owner', () => {
    expect(read('.github/CODEOWNERS')).toMatch(/^\/tools\/knip\/\s+@bereasonable13/m);
  });

  test('the config is a plain object with a reason beside every ignore entry', () => {
    const cfg = read('tools/knip/knip.config.mjs');
    expect(cfg).toMatch(/export default/);
    expect(cfg).not.toMatch(/\bimport\b[^\n]*from/);
    expect(cfg).not.toMatch(/\bprocess\.env\b|child_process|fetch\(/);
    const lines = cfg.split('\n');
    let inIgnore = false;
    let checked = 0;
    lines.forEach((l, i) => {
      if (/^\s*ignore\w*:\s*\[\s*$/.test(l)) inIgnore = true;
      else if (inIgnore && /^\s*\],?\s*$/.test(l)) inIgnore = false;
      else if (inIgnore && /^\s*'/.test(l)) {
        checked += 1;
        const reason = /\/\/\s*\S/.test(l) || /^\s*\/\/\s*\S/.test(lines[i - 1] || '');
        expect(reason, `no reason beside: ${l.trim()}`).toBe(true);
      }
    });
    expect(checked).toBeGreaterThan(0);
  });

  test('the report script never deletes: it only reads and writes the report', () => {
    const s = read('tools/knip/run-report.mjs');
    expect(s).not.toMatch(/unlink|rmSync|rm\(|--fix|--allow-remove-files/);
  });
});
