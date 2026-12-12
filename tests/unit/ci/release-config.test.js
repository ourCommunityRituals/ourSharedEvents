/**
 * Twelve-factor V and III, the configuration the release ships with (docs/governance/TWELVE-FACTOR.md,
 * scripts/ci/release-config.mjs), plus two pieces of the same wave:
 *   - release-smoke.sh boots the release under a named environment's configuration;
 *   - the CodeQL gate covers the scripts that gate, not only the code that ships (I5).
 *
 * Every rule has the fault that must turn it red next to the case that must stay green. The CLI
 * cases run the script the way CI runs it, with wrangler replaced by a fake package in the
 * worker's node_modules, and assert the exit code.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '../../..');
const SCRIPT = path.join(ROOT, 'scripts/ci/release-config.mjs');

let rc;
let cq;
beforeAll(async () => {
  rc = await import('../../../scripts/ci/release-config.mjs');
  cq = await import('../../../scripts/check-codeql-sarif.mjs');
});

const STG = {
  name: 'w-stg',
  compatibility_date: '2026-01-01',
  main: '/runner/work/src/index.ts',
  routes: [{ pattern: 'stg.example.test/*' }],
  vars: { WORKER_ENV: 'staging', WORKER_BUILD_VERSION: 'stg-1', A: '1' },
  d1_databases: [{ binding: 'DB', database_name: 'db-stg', database_id: 'id-stg' }],
  kv_namespaces: [{ binding: 'KV', id: 'kv-stg' }],
};
const PROD = {
  ...STG,
  name: 'w-prod',
  routes: [{ pattern: 'example.test/*' }],
  vars: { WORKER_ENV: 'production', WORKER_BUILD_VERSION: 'prod-1', A: '1' },
  d1_databases: [{ binding: 'DB', database_name: 'db-prod', database_id: 'id-prod' }],
  kv_namespaces: [{ binding: 'KV', id: 'kv-prod' }],
};

describe('12F-V release-config: rendering', () => {
  test('the self-test passes', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(rc.selfTest()).toBe(0);
    } finally {
      log.mockRestore();
    }
  });

  test('the stamped version is left out, and named', () => {
    const r = rc.renderEnv(STG);
    expect(r.vars).toEqual({ WORKER_ENV: 'staging', A: '1' });
    expect(Object.keys(rc.STAMPED_AT_DEPLOY)).toEqual(['WORKER_BUILD_VERSION']);
  });

  test('build-machine paths are not recorded; paths inside the worker are kept relative', () => {
    expect(JSON.stringify(rc.renderEnv(STG))).not.toContain('/runner/work');
    const r = rc.renderEnv({ ...STG, assets: { binding: 'A', directory: '/w/x/public' } }, '/w/x');
    expect(JSON.stringify(r)).not.toContain('/w/x');
  });

  test('every kind of binding is recorded, including one wrangler adds later', () => {
    const r = rc.renderEnv({ ...STG, some_new_kind: [{ binding: 'N', id: 'n' }] });
    expect(Object.keys(r.bindings).sort()).toEqual([
      'd1_databases',
      'kv_namespaces',
      'some_new_kind',
    ]);
  });

  test('the digest ignores key order and changes with any setting, var or binding', () => {
    const envs = { staging: rc.renderEnv(STG), production: rc.renderEnv(PROD) };
    const d = rc.configDigest(envs);
    expect(rc.configDigest({ production: envs.production, staging: envs.staging })).toBe(d);
    for (const changed of [
      { ...PROD, vars: { ...PROD.vars, A: '2' } },
      { ...PROD, compatibility_date: '2026-02-01' },
      { ...PROD, routes: [{ pattern: 'other.example.test/*' }] },
      { ...PROD, kv_namespaces: [{ binding: 'KV', id: 'kv-other' }] },
    ]) {
      expect(rc.configDigest({ ...envs, production: rc.renderEnv(changed) })).not.toBe(d);
    }
    // The stamp alone does not change it.
    const stamped = { ...PROD, vars: { ...PROD.vars, WORKER_BUILD_VERSION: 'prod-2' } };
    expect(rc.configDigest({ ...envs, production: rc.renderEnv(stamped) })).toBe(d);
  });
});

describe('12F-III release-config: render problems', () => {
  const envs = () => ({ staging: rc.renderEnv(STG), production: rc.renderEnv(PROD) });

  test('two separate environments pass', () => {
    expect(rc.renderProblems(envs())).toEqual([]);
  });

  test.each([
    ['production says staging', { ...PROD, vars: { ...PROD.vars, WORKER_ENV: 'staging' } }],
    ['production has no WORKER_ENV', { ...PROD, vars: { A: '1' } }],
    ['production on the staging database', { ...PROD, d1_databases: STG.d1_databases }],
    ['production on the staging KV', { ...PROD, kv_namespaces: STG.kv_namespaces }],
    ['production answers nowhere', { ...PROD, routes: [], workers_dev: false }],
  ])('%s fails', (_name, prod) => {
    expect(rc.renderProblems({ ...envs(), production: rc.renderEnv(prod) }).length).toBe(1);
  });

  test('a shared bucket passes only when named with a reason', () => {
    const r2 = [{ binding: 'M', bucket_name: 'b' }];
    const both = {
      staging: rc.renderEnv({ ...STG, r2_buckets: r2 }),
      production: rc.renderEnv({ ...PROD, r2_buckets: r2 }),
    };
    expect(rc.renderProblems(both, { 'r2:b': 'reason' })).toEqual([]);
    expect(rc.renderProblems(both, {}).length).toBe(1);
  });

  test('the one bucket shared today is named with a reason', () => {
    for (const [k, why] of Object.entries(rc.SHARED_ON_PURPOSE)) {
      expect(k).toMatch(/^(d1|kv|r2|ae):/);
      expect(why.length).toBeGreaterThan(20);
    }
  });
});

/** A release folder with a manifest, and a worker folder whose wrangler is a fake package. */
function fixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-config-'));
  const worker = path.join(tmp, 'worker');
  const rel = path.join(tmp, 'release');
  const pkg = path.join(worker, 'node_modules', 'wrangler');
  fs.mkdirSync(pkg, { recursive: true });
  fs.mkdirSync(rel);
  fs.writeFileSync(path.join(worker, 'package.json'), '{"name":"w","private":true}\n');
  fs.writeFileSync(path.join(worker, 'wrangler.toml'), 'name = "w"\n');
  fs.writeFileSync(path.join(pkg, 'package.json'), '{"name":"wrangler","main":"index.js"}\n');
  fs.writeFileSync(
    path.join(pkg, 'index.js'),
    `exports.unstable_readConfig = ({ env }) => JSON.parse(process.env.FAKE_CONFIG)[env];\n`
  );
  fs.writeFileSync(
    path.join(rel, 'release-manifest.json'),
    JSON.stringify({ sha: 'a'.repeat(40), files: { 'index.js': 'b'.repeat(64) } })
  );
  return { worker, rel, out: path.join(tmp, 'github-output') };
}

function cli(args, config, out = '') {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      FAKE_CONFIG: JSON.stringify(config),
      GITHUB_OUTPUT: out,
      GITHUB_STEP_SUMMARY: '',
    },
  });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}

describe('12F-V release-config CLI', () => {
  const CONFIG = { staging: STG, production: PROD };
  let f;
  let digest;

  beforeAll(() => {
    f = fixture();
    const r = cli(['record', '--worker-dir', f.worker, '--dir', f.rel], CONFIG, f.out);
    expect(r.code).toBe(0);
    digest = /config_digest=([0-9a-f]{64})/.exec(fs.readFileSync(f.out, 'utf8'))[1];
  });

  const check = (env, config, pin = digest) =>
    cli(
      ['check', '--worker-dir', f.worker, '--dir', f.rel, '--env', env, '--expect-digest', pin],
      config
    );

  test('record writes the configuration into the manifest and publishes its digest', () => {
    const m = JSON.parse(fs.readFileSync(path.join(f.rel, 'release-manifest.json'), 'utf8'));
    expect(m.sha).toBe('a'.repeat(40));
    expect(m.config.digest).toBe(digest);
    expect(Object.keys(m.config.envs)).toEqual(['staging', 'production']);
    expect(m.config.stampedAtDeploy).toEqual(['WORKER_BUILD_VERSION']);
  });

  test('check passes on the same configuration, after the version stamp', () => {
    const stamped = { ...PROD, vars: { ...PROD.vars, WORKER_BUILD_VERSION: 'prod-abc-20261211' } };
    expect(check('production', { ...CONFIG, production: stamped }).code).toBe(0);
    expect(check('staging', CONFIG).code).toBe(0);
  });

  test('check fails on a changed var and names it', () => {
    const r = check('production', {
      ...CONFIG,
      production: { ...PROD, vars: { ...PROD.vars, A: '2' } },
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/production: vars\.A differs/);
  });

  test('check fails on a changed binding', () => {
    const r = check('staging', { ...CONFIG, staging: { ...STG, kv_namespaces: [] } });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/bindings\.kv_namespaces/);
  });

  test.each([
    ['another digest', 'c'.repeat(64)],
    ['an empty pin', ''],
    ['a pin that is not a sha256', 'abc'],
  ])('check fails on %s', (_name, pin) => {
    expect(check('production', CONFIG, pin).code).toBe(1);
  });

  test('check fails on a record edited after R0', () => {
    const p = path.join(f.rel, 'release-manifest.json');
    const keep = fs.readFileSync(p, 'utf8');
    try {
      const m = JSON.parse(keep);
      m.config.envs.production.vars.A = '2';
      fs.writeFileSync(p, JSON.stringify(m));
      expect(check('production', CONFIG).code).toBe(1);
    } finally {
      fs.writeFileSync(p, keep);
    }
  });

  test('check fails on a release with no record', () => {
    const g = fixture();
    const r = cli(
      ['check', '--worker-dir', g.worker, '--dir', g.rel, '--env', 'production'],
      CONFIG
    );
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/no configuration record/);
  });

  test('check refuses an environment it does not know', () => {
    expect(check('preview', CONFIG).code).toBe(1);
  });

  test('record fails, and writes nothing, on a production that says staging', () => {
    const g = fixture();
    const bad = { ...CONFIG, production: { ...PROD, vars: { WORKER_ENV: 'staging' } } };
    const r = cli(['record', '--worker-dir', g.worker, '--dir', g.rel], bad, g.out);
    expect(r.code).toBe(1);
    expect(fs.existsSync(g.out)).toBe(false);
    const m = JSON.parse(fs.readFileSync(path.join(g.rel, 'release-manifest.json'), 'utf8'));
    expect(m.config).toBeUndefined();
  });

  test('record fails on a release that was never built', () => {
    const g = fixture();
    fs.rmSync(path.join(g.rel, 'release-manifest.json'));
    expect(cli(['record', '--worker-dir', g.worker, '--dir', g.rel], CONFIG).code).toBe(1);
  });
});

describe('12F-V release-smoke.sh boots under a named environment', () => {
  const SH = fs.readFileSync(path.join(ROOT, 'scripts/ci/release-smoke.sh'), 'utf8');

  test('an environment argument runs wrangler dev under that environment', () => {
    expect(SH).toMatch(/--env "\$ENV_NAME" --local-protocol https/);
  });

  test('/health must name the environment it booted under', () => {
    expect(SH).toContain('grep -q "\\"env\\":\\"$ENV_NAME\\"" "$OUT"');
  });

  test('only staging and production are accepted', () => {
    expect(SH).toMatch(/staging\|production/);
  });

  test('wrangler dev runs in its own process group and the group is killed on exit', () => {
    expect(SH).toMatch(/setsid npx wrangler dev/);
    expect(SH).toMatch(/kill -- -"\$PID"/);
  });

  test('the smoke stays local: no remote bindings', () => {
    expect(SH).not.toMatch(/--remote\b/);
  });
});

describe('I5: the CodeQL gate covers the scripts that gate', () => {
  const sarif = (uri, security = true) => ({
    runs: [
      {
        tool: {
          driver: {
            rules: [{ id: 'r', properties: { tags: security ? ['security'] : [] } }],
          },
        },
        results: [
          {
            ruleId: 'r',
            message: { text: 'x' },
            locations: [{ physicalLocation: { artifactLocation: { uri } } }],
          },
        ],
      },
    ],
  });

  test.each([
    '.github/workflows/oursharedevents-ci.yml',
    '.github/actions/x/action.yml',
    'scripts/ci/release-config.mjs',
    'scripts/ci-stage-ocr-workspace.sh',
    'scripts/check-codeql-sarif.mjs',
    'scripts/prod-preflight.mjs',
    'workers/oursharedevents/scripts/check-bindings.mjs',
  ])('a security finding in %s is gated', (uri) => {
    expect(cq.isGatePath(uri)).toBe(true);
    expect(cq.evaluate(sarif(uri)).gated).toHaveLength(1);
  });

  test.each(['scripts/ci/release-config.mjs', 'tests/unit/ci/x.test.js', 'docs/a.md'])(
    'a non-security finding in %s is only reported',
    (uri) => {
      expect(cq.evaluate(sarif(uri, false)).gated).toHaveLength(0);
    }
  );

  test.each([
    'tests/unit/ci/release-config.test.js',
    'docs/governance/x.md',
    'scripts/dev-tool.mjs',
  ])('%s is not gate code', (uri) => {
    expect(cq.isGatePath(uri)).toBe(false);
  });

  test('a finding message cannot end its table cell early', () => {
    // A backslash before a pipe would otherwise escape the escape and let the pipe close the cell.
    expect(cq.cell('a\\|b|c')).toBe('a\\\\\\|b\\|c');
    expect(cq.cell('plain')).toBe('plain');
  });

  test('every check the twelve-factor rules name is gate code', () => {
    const reg = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'docs/governance/twelve-factor-rules.json'), 'utf8')
    );
    const checks = reg.rules.flatMap((r) => r.checks ?? []).filter((c) => /\.(m?js|sh)$/.test(c));
    expect(checks.length).toBeGreaterThan(0);
    for (const c of checks) expect([c, cq.isGatePath(c)]).toEqual([c, true]);
  });
});
