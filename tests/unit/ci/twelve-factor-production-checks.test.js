/**
 * Twelve-factor production checks (CCR 2026-12-10, wave 5a): 12F-XI log lines and Workers
 * Logs settings, 12F-XII dry-run coverage, and 12F-IV deployed bindings on production.
 * Every check has the fault that must turn it red next to the case that must stay green.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');

const ROOT = path.join(__dirname, '..', '..', '..');
let logs;
let cov;

beforeAll(async () => {
  logs = await import('../../../scripts/ci/log-lines.mjs');
  cov = await import('../../../scripts/ci/migration-dry-run-coverage.mjs');
});

const GOOD_TOML =
  '[observability]\nenabled = true\n\n[observability.logs]\ninvocation_logs = false\n';

/** A throwaway repo tree with a Worker source folder and wrangler.toml. */
function tree({ toml = GOOD_TOML, src = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '12f-logs-'));
  fs.mkdirSync(path.join(root, logs.SRC, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(root, logs.WRANGLER), toml);
  for (const [name, text] of Object.entries(src))
    fs.writeFileSync(path.join(root, logs.SRC, name), text);
  return root;
}

describe('12F-XI log lines', () => {
  test('the self-test passes', () => {
    expect(logs.selfTest()).toBe(0);
  });

  test('the real Worker passes', () => {
    expect(logs.check()).toEqual([]);
  });

  test('a JSON line in a clean tree passes', () => {
    const root = tree({ src: { 'lib/a.ts': "console.warn(JSON.stringify({ event: 'x' }));\n" } });
    expect(logs.check(root)).toEqual([]);
  });

  test('planted: a plain-text line is caught with its file and line', () => {
    const root = tree({ src: { 'lib/a.ts': 'const a = 1;\nconsole.warn(`[A] ${a}`);\n' } });
    expect(logs.check(root)).toEqual([expect.stringMatching(/src\/lib\/a\.ts:2 logs plain text/)]);
  });

  test.each([
    ['logs switched off', GOOD_TOML.replace('enabled = true', 'enabled = false')],
    [
      'an environment that replaces the shared block',
      `${GOOD_TOML}\n[env.production.observability]\nenabled = true\n`,
    ],
    ['sampling that drops lines', `${GOOD_TOML}head_sampling_rate = 0.5\n`],
    ['no observability block', 'name = "w"\n'],
  ])('planted: %s is caught', (_name, toml) => {
    expect(logs.check(tree({ toml })).length).toBe(1);
  });

  test('the two lines the CCR named now log JSON', () => {
    for (const f of ['src/domain/event-phase.ts', 'src/domain/event-state.ts']) {
      const text = fs.readFileSync(path.join(ROOT, 'workers/oursharedevents', f), 'utf8');
      expect(logs.plainLines(text), f).toEqual([]);
    }
  });
});

describe('12F-XII dry-run coverage', () => {
  const DROP = 'CREATE TABLE b (x);\nINSERT INTO b SELECT * FROM a;\nDROP TABLE a;\n';

  /** A throwaway Worker folder with migrations, dry-run files and an exemptions file. */
  function worker({
    migrations = {},
    dryRuns = [],
    exemptions = { DB: { cutoff: '0001', exempt: {} } },
  }) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), '12f-dry-'));
    const w = path.join(root, 'w');
    for (const d of ['migrations', 'migrations-forms', 'scripts'])
      fs.mkdirSync(path.join(w, d), { recursive: true });
    for (const [name, sql] of Object.entries(migrations))
      fs.writeFileSync(path.join(w, 'migrations', name), sql);
    for (const name of dryRuns)
      fs.writeFileSync(path.join(w, 'scripts', name), 'SELECT COUNT(*) FROM a;\n');
    fs.mkdirSync(path.join(root, path.dirname(cov.EXEMPTIONS)), { recursive: true });
    fs.writeFileSync(path.join(root, cov.EXEMPTIONS), JSON.stringify(exemptions));
    return { root, workerDir: w, dryRunDir: path.join(w, 'scripts') };
  }

  test('the self-test passes', () => {
    expect(cov.selfTest()).toBe(0);
  });

  test('the real migrations pass', () => {
    expect(cov.main([])).toBe(0);
  });

  test('a data-losing migration with a dry-run file passes', () => {
    const t = worker({ migrations: { '0002_drop.sql': DROP }, dryRuns: ['dry-run-0002-drop.sql'] });
    expect(cov.main([], t)).toBe(0);
  });

  test('planted: a new data-losing migration with no dry run is caught', () => {
    const t = worker({ migrations: { '0002_drop.sql': DROP } });
    expect(cov.main([], t)).toBe(1);
  });

  test('planted: grandfathering a migration above the cutoff is caught', () => {
    const exempt = { '0002': 'grandfathered: merged before the check, no dry run written' };
    const t = worker({
      migrations: { '0002_drop.sql': DROP },
      exemptions: { DB: { cutoff: '0001', exempt } },
    });
    expect(cov.main([], t)).toBe(1);
  });

  test('a later exemption with its own reason passes', () => {
    const exempt = { '0002': 'drops an empty table created by mistake in 0001; nothing to count' };
    const t = worker({
      migrations: { '0002_drop.sql': DROP },
      exemptions: { DB: { cutoff: '0001', exempt } },
    });
    expect(cov.main([], t)).toBe(0);
  });

  test('planted: removing one grandfathered entry from the real list is caught', () => {
    const real = JSON.parse(fs.readFileSync(path.join(ROOT, cov.EXEMPTIONS), 'utf8'));
    const migrations = cov.readMigrations(path.join(ROOT, 'workers/oursharedevents/migrations'));
    const without = { ...real.DB, exempt: { ...real.DB.exempt } };
    delete without.exempt['0119'];
    expect(cov.coverage('DB', migrations, {}, real.DB)).toEqual([]);
    expect(cov.coverage('DB', migrations, {}, without)).toEqual([
      expect.stringMatching(/0119 deletes rows/),
    ]);
  });

  test('every grandfathered entry is at or under its cutoff, and the cutoff is the last migration today', () => {
    const real = JSON.parse(fs.readFileSync(path.join(ROOT, cov.EXEMPTIONS), 'utf8'));
    for (const [binding, folder] of Object.entries(cov.MIGRATION_DIRS)) {
      const numbers = Object.keys(
        cov.readMigrations(path.join(ROOT, 'workers/oursharedevents', folder))
      ).sort();
      expect(real[binding].cutoff <= numbers[numbers.length - 1]).toBe(true);
      for (const n of Object.keys(real[binding].exempt))
        expect(n <= real[binding].cutoff).toBe(true);
    }
  });
});

describe('wiring: the checks run in CI', () => {
  const wf = yaml.load(
    fs.readFileSync(path.join(ROOT, '.github/workflows/oursharedevents-ci.yml'), 'utf8')
  );
  const runs = (job) =>
    (wf.jobs[job].steps ?? []).map((s) => ({ name: s.name, run: s.run ?? '', s }));

  test.each([
    ['log-lines.mjs', /node scripts\/ci\/log-lines\.mjs\s*$/m],
    ['migration-dry-run-coverage.mjs', /node scripts\/ci\/migration-dry-run-coverage\.mjs\s*$/m],
  ])('R0 runs %s as a blocking step, and its self-test', (name, re) => {
    const steps = runs('build-release');
    const step = steps.find((x) => re.test(x.run));
    expect(step, name).toBeTruthy();
    expect(step.s['continue-on-error']).toBeFalsy();
    expect(step.s.if).toBeFalsy();
    expect(step.run).not.toMatch(/\|\|\s*true/);
    expect(steps.some((x) => x.run.includes(`${name} --self-test`))).toBe(true);
  });

  test('production checks its deployed bindings right after Deploy', () => {
    const steps = runs('deploy-production');
    const deploy = steps.findIndex((x) => x.name === 'Deploy');
    const gate = steps.findIndex((x) => /deployed-bindings\.mjs --env production\s*$/.test(x.run));
    expect(deploy).toBeGreaterThan(-1);
    expect(gate).toBe(deploy + 1);
    expect(steps[gate].s['continue-on-error']).toBeFalsy();
    expect(steps[gate].s.if).toBeFalsy();
  });
});
