/**
 * scripts/ci/scan-artifacts-for-secrets.sh (OSE-1470 / OSE-1499).
 *
 * CI runs this right before every upload of Playwright / Bruno results, so an
 * artifact that holds a credential is never uploaded. Behavioral and hermetic:
 * each case builds a temp dir with FAKE values, runs the real script, and
 * checks the exit code and that the output never contains the value.
 */

const { spawnSync, execFileSync } = require('child_process');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('fs');
const { tmpdir } = require('os');
const { join } = require('path');

const SCRIPT = join(__dirname, '..', '..', 'scripts', 'ci', 'scan-artifacts-for-secrets.sh');

// Fake values only. Never a real secret.
const FAKE_ADMIN_KEY = 'fake-admin-key-0123456789abcdef';
const FAKE_CF_SECRET = 'fakecfaccesssecret9876543210'; // pragma: allowlist secret (fake test value)

const HAS_ZIP = spawnSync('zip', ['-v'], { encoding: 'utf-8' }).status === 0;

function run(paths, env = {}) {
  const res = spawnSync('bash', [SCRIPT, ...paths], {
    encoding: 'utf-8',
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      ...env,
    },
  });
  return { code: res.status, out: `${res.stdout}${res.stderr}` };
}

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'artifact-scan-'));
  mkdirSync(join(dir, 'test-results'), { recursive: true });
  mkdirSync(join(dir, 'playwright-report'), { recursive: true });
  writeFileSync(join(dir, 'test-results', 'results.json'), '{"status":"passed"}\n');
  writeFileSync(join(dir, 'playwright-report', 'index.html'), '<html>ok</html>\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const paths = () => [join(dir, 'test-results'), join(dir, 'playwright-report')];
const secrets = { ADMIN_KEY: FAKE_ADMIN_KEY, CF_ACCESS_CLIENT_SECRET: FAKE_CF_SECRET };

describe('scan-artifacts-for-secrets.sh', () => {
  test('clean files → exit 0', () => {
    const r = run(paths(), secrets);
    expect(r.code).toBe(0);
    expect(r.out).toContain('clean');
  });

  test('missing paths → exit 0 (nothing to upload either)', () => {
    const r = run([join(dir, 'nope')], secrets);
    expect(r.code).toBe(0);
  });

  test('no paths → usage error', () => {
    expect(run([], secrets).code).toBe(2);
  });

  // OSE-2363: the ui-smoke browser now sends X-OCR-CI to staging, so the edge token can
  // reach a report file. The scan must refuse it, by name and never by value.
  test('planted OCR_CI_EDGE_TOKEN value → exit 1, names the var, never prints the value', () => {
    const FAKE_EDGE = 'fakeedgetoken0123456789abcdef'; // pragma: allowlist secret (fake test value)
    writeFileSync(
      join(dir, 'test-results', 'report.json'),
      `{"headers":{"x-ocr-ci":"${FAKE_EDGE}"}}`
    );
    const r = run(paths(), { ...secrets, OCR_CI_EDGE_TOKEN: FAKE_EDGE });
    expect(r.code).toBe(1);
    expect(r.out).toContain('secret:OCR_CI_EDGE_TOKEN');
    expect(r.out).not.toContain(FAKE_EDGE);
  });

  test('planted secret value → exit 1, names file + var, never prints the value', () => {
    const f = join(dir, 'test-results', 'trace.network');
    writeFileSync(
      f,
      `{"headers":[{"name":"cf-access-client-secret","value":"${FAKE_CF_SECRET}"}]}`
    );
    const r = run(paths(), secrets);
    expect(r.code).toBe(1);
    // On Windows the script prints `C:\…\test-results/trace.network` (grep joins
    // with `/`) while join() gives all backslashes; compare on forward slashes.
    const posix = (p) => p.replace(/\\/g, '/');
    expect(posix(r.out)).toContain(posix(f));
    expect(r.out).toContain('secret:CF_ACCESS_CLIENT_SECRET');
    expect(r.out).not.toContain(FAKE_CF_SECRET);
    expect(r.out).not.toContain(FAKE_ADMIN_KEY);
  });

  test.each([
    'ADMIN_TOKEN',
    'SMOKE_RPT_ADMIN_TOKEN',
    'SMOKE_RPT_LOCAL_TOKEN',
    'SMOKE_RPT_MID_TOKEN',
    'SMOKE_RPT_OTHER_EVENT_TOKEN',
  ])('credential %s is scanned by default (no Bearer prefix needed)', (name) => {
    const tok = 'fake.signed.report.link.0123456789';
    writeFileSync(join(dir, 'test-results', 'junit.xml'), `<failure>GET /r?t=${tok}</failure>\n`);
    const r = run(paths(), { [name]: tok });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`secret:${name}`);
    expect(r.out).not.toContain(tok);
  });

  test('a secret value starting with "-" is matched, not parsed as a grep option', () => {
    const dash = '-e-looks-like-an-option-12345';
    writeFileSync(join(dir, 'test-results', 'x.txt'), `token ${dash}\n`);
    const r = run(paths(), { X_OCR_INTERNAL: dash });
    expect(r.code).toBe(1);
    expect(r.out).toContain('secret:X_OCR_INTERNAL');
    expect(r.out).not.toContain(dash);
  });

  test('a secret value in a file NAME → exit 1, and the printed path is redacted', () => {
    const f = join(dir, 'test-results', `report-${FAKE_ADMIN_KEY}.txt`);
    writeFileSync(f, 'nothing secret inside\n');
    const r = run(paths(), secrets);
    expect(r.code).toBe(1);
    expect(r.out).toContain('secret:ADMIN_KEY (in the path name)');
    expect(r.out).toContain('report-[REDACTED].txt');
    expect(r.out).not.toContain(FAKE_ADMIN_KEY);
  });

  test('a secret value in a directory name → exit 1, path redacted', () => {
    const d = join(dir, 'playwright-report', `data-${FAKE_CF_SECRET}`);
    mkdirSync(d);
    writeFileSync(join(d, 'x.json'), '{}');
    const r = run(paths(), secrets);
    expect(r.code).toBe(1);
    expect(r.out).toContain('secret:CF_ACCESS_CLIENT_SECRET (in the path name)');
    expect(r.out).not.toContain(FAKE_CF_SECRET);
  });

  test('CF_Authorization cookie → exit 1 without the cookie value', () => {
    writeFileSync(
      join(dir, 'test-results', 'c.txt'),
      'cookie: CF_Authorization=eyJfakejwtvalue.part.sig\n'
    );
    const r = run(paths(), {});
    expect(r.code).toBe(1);
    expect(r.out).toContain('CF_Authorization cookie');
    expect(r.out).not.toContain('eyJfakejwtvalue');
  });

  test('a hit says WHERE it is (JSON key path + test title), never the value', () => {
    const report = {
      suites: [
        {
          title: 'security-smoke.spec.js',
          specs: [
            {
              title: 'XSS attempt',
              tests: [
                { results: [{ stdout: [{ text: 'CF_Authorization=eyJfakejwtvalue.p.s' }] }] },
              ],
            },
          ],
        },
      ],
    };
    writeFileSync(join(dir, 'test-results', 'results.json'), JSON.stringify(report));
    const r = run(paths(), secrets);
    expect(r.code).toBe(1);
    expect(r.out).toContain('at .suites[0].specs[0].tests[0].results[0].stdout[0].text');
    expect(r.out).toContain('(test: XSS attempt)');
    expect(r.out).not.toContain('eyJfakejwtvalue');
  });

  test('a secret value is located by key path too, and never printed', () => {
    writeFileSync(
      join(dir, 'test-results', 'results.json'),
      JSON.stringify({ errors: [{ message: `header ${FAKE_ADMIN_KEY}` }] })
    );
    const r = run(paths(), secrets);
    expect(r.code).toBe(1);
    expect(r.out).toContain('at .errors[0].message');
    expect(r.out).not.toContain(FAKE_ADMIN_KEY);
  });

  test('titles and keys printed by the locator are scrubbed of credentials', () => {
    const report = {
      suites: [
        {
          title: 'case CF_Authorization=eyJtitlecookie.x.y\u0007',
          'Bearer abcdefghijklmnopqrstuvwxyz0123': { text: 'CF_Authorization=eyJfakejwtvalue.p.s' },
        },
      ],
    };
    writeFileSync(join(dir, 'test-results', 'results.json'), JSON.stringify(report));
    const r = run(paths(), {});
    expect(r.code).toBe(1);
    expect(r.out).toContain('(test: [withheld: credential-shaped])');
    expect(r.out).toContain('.[withheld: credential-shaped].text');
    expect(r.out).not.toContain('eyJtitlecookie');
    expect(r.out).not.toContain('abcdefghijklmnopqrstuvwxyz0123');
    expect(r.out).not.toContain('\u0007');
  });

  test('a quoted cookie in a key is withheld; a plain title loses control characters', () => {
    const report = {
      suites: [
        {
          title: 'plain\u0007title',
          'CF_Authorization="eyJquotedcookie.x.y"': {
            text: 'CF_Authorization=eyJfakejwtvalue.p.s',
          },
        },
      ],
    };
    writeFileSync(join(dir, 'test-results', 'results.json'), JSON.stringify(report));
    const r = run(paths(), {});
    expect(r.code).toBe(1);
    expect(r.out).toContain('.[withheld: credential-shaped].text (test: plain title)');
    expect(r.out).not.toContain('eyJquotedcookie');
    expect(r.out).not.toContain('\u0007');
  });

  test('a hit in a non-JSON file is located by line number', () => {
    writeFileSync(join(dir, 'test-results', 'log.txt'), 'ok\nCF_Authorization=eyJfakejwtvalue\n');
    const r = run(paths(), {});
    expect(r.code).toBe(1);
    expect(r.out).toContain('at line(s) 2');
    expect(r.out).not.toContain('eyJfakejwtvalue');
  });

  test('Bearer + 20 token chars → exit 1; a short "Bearer x" is not a hit', () => {
    writeFileSync(join(dir, 'test-results', 'short.txt'), 'Authorization: Bearer x\n');
    expect(run(paths(), {}).code).toBe(0);
    writeFileSync(
      join(dir, 'test-results', 'long.txt'),
      'Authorization: Bearer abcDEF0123456789abcDEF\n'
    );
    const r = run(paths(), {});
    expect(r.code).toBe(1);
    expect(r.out).toContain('Bearer token');
    expect(r.out).not.toContain('abcDEF0123456789abcDEF');
  });

  test('unset or empty secret env vars are ignored', () => {
    const r = run(paths(), { ADMIN_KEY: '', CF_ACCESS_CLIENT_SECRET: '' });
    expect(r.code).toBe(0);
  });

  test.skipIf(!HAS_ZIP)('secret inside a zip (a Playwright trace) → exit 1, origin named', () => {
    const stage = join(dir, 'stage');
    mkdirSync(stage);
    writeFileSync(join(stage, 'trace.network'), `authorization: ${FAKE_ADMIN_KEY}\n`);
    const zip = join(dir, 'test-results', 'trace.zip');
    execFileSync('zip', ['-q', '-j', zip, join(stage, 'trace.network')]);
    rmSync(stage, { recursive: true });
    const r = run(paths(), secrets);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`${zip} (inside archive)`);
    expect(r.out).not.toContain(FAKE_ADMIN_KEY);
  });

  test.skipIf(!HAS_ZIP)(
    'secret inside the base64 zip a Playwright HTML report embeds → exit 1',
    () => {
      const stage = join(dir, 'stage');
      mkdirSync(stage);
      writeFileSync(
        join(stage, 'report.json'),
        `{"headers":{"x-ocr-internal":"${FAKE_ADMIN_KEY}"}}`
      );
      const zip = join(dir, 'embedded.zip');
      execFileSync('zip', ['-q', '-j', zip, join(stage, 'report.json')]);
      const b64 = require('fs').readFileSync(zip).toString('base64');
      rmSync(zip);
      rmSync(stage, { recursive: true });
      const html = join(dir, 'playwright-report', 'index.html');
      writeFileSync(
        html,
        `<html><template id="playwrightReportBase64">data:application/zip;base64,${b64}</template></html>\n`
      );
      const r = run(paths(), secrets);
      expect(r.code).toBe(1);
      expect(r.out).toContain(`${html} (inside archive)`);
      expect(r.out).not.toContain(FAKE_ADMIN_KEY);
    }
  );

  // Copilot review on #747: past the depth cap an archive would only be
  // searched as compressed bytes. The scan must refuse rather than pass.
  function nestedZip(levels, payload) {
    const stage = join(dir, 'stage');
    mkdirSync(stage);
    let inner = join(stage, 'note.txt');
    writeFileSync(inner, payload);
    for (let i = 1; i <= levels; i++) {
      const z = join(stage, `level${i}.zip`);
      execFileSync('zip', ['-q', '-j', z, inner]);
      inner = z;
    }
    const out = join(dir, 'test-results', 'nested.zip');
    execFileSync('cp', [inner, out]);
    rmSync(stage, { recursive: true });
    return out;
  }

  test.skipIf(!HAS_ZIP)('an archive nested deeper than the cap fails closed', () => {
    nestedZip(4, 'nothing secret here\n');
    const r = run(paths(), secrets);
    expect(r.code).toBe(1);
    expect(r.out).toContain('nested deeper than 3 levels');
  });

  test.skipIf(!HAS_ZIP)('archives within the cap are opened and pass when clean', () => {
    nestedZip(3, 'nothing secret here\n');
    const r = run(paths(), secrets);
    expect(r.code).toBe(0);
  });

  test('an archive that cannot be opened fails closed', () => {
    writeFileSync(join(dir, 'test-results', 'broken.zip'), 'not a zip at all');
    const r = run(paths(), secrets);
    expect(r.code).toBe(1);
    expect(r.out).toContain('cannot inspect archive');
  });
});

// Behavioral half of tests/integration/playwright-no-git-info.test.js (#751),
// which checks the config source. On GitHub Actions Playwright records the HEAD
// commit message (`metadata.gitCommit.body`) and, on PR runs, the PR diff
// (`metadata.gitDiff`) in every report unless captureGitInfo turns it off. A
// commit message that named the cookie literal failed T3's upload scan after
// #747. This runs the real T3 configs and the real scanner on that case.
describe('Playwright reports do not record git commit info', () => {
  const REPO = join(__dirname, '..', '..');
  const CLI = join(
    require('path').dirname(require.resolve('@playwright/test/package.json')),
    'cli.js'
  );
  const COMMIT_COOKIE = 'eyJfakecommitcookie.x.y';
  const HAS_GIT = spawnSync('git', ['--version'], { encoding: 'utf-8' }).status === 0;

  // End to end with the real T3 configs: a run on "GitHub Actions" whose HEAD
  // commit message names the cookie must produce a report the scanner passes.
  test.skipIf(!HAS_GIT).each(['playwright.smoke.config.ts', 'playwright.e2e-smoke.config.ts'])(
    '%s: a commit message naming the cookie does not reach the report',
    (config) => {
      const repo = join(dir, 'fakegit');
      mkdirSync(repo);
      const git = (...a) =>
        execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo });
      git('init', '-q');
      git(
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'subject',
        '-m',
        `body CF_Authorization=${COMMIT_COOKIE}`
      );
      const res = spawnSync(
        process.execPath,
        [
          CLI,
          'test',
          '--config',
          config,
          '--reporter=json',
          '--grep',
          'NO_SUCH_TEST_ZZZ',
          '--pass-with-no-tests',
        ],
        {
          cwd: REPO,
          encoding: 'utf-8',
          timeout: 60_000,
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            SystemRoot: process.env.SystemRoot,
            CI: '1',
            GITHUB_ACTIONS: 'true',
            GITHUB_EVENT_PATH: join(dir, 'no-event.json'),
            GIT_DIR: join(repo, '.git'),
          },
        }
      );
      const report = JSON.parse(res.stdout);
      // The run really reached the plugin stage (CI info is recorded)...
      expect(report.config.metadata.ci).toBeDefined();
      // ...the scanner passes the report, as T3 runs it...
      writeFileSync(join(dir, 'test-results', 'smoke-results.json'), res.stdout);
      const r = run(paths(), {});
      expect(r.out).not.toContain(COMMIT_COOKIE);
      expect(r.out).not.toContain('gitCommit');
      expect(r.code).toBe(0);
      // ...and no git info is recorded at all.
      expect(report.config.metadata.gitCommit).toBeUndefined();
      expect(report.config.metadata.gitDiff).toBeUndefined();
    },
    90_000
  );
});
