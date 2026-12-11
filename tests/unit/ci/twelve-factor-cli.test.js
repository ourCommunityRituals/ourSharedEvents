/**
 * Twelve-factor gates, CLI layer (docs/governance/TWELVE-FACTOR.md).
 *
 * The unit file tests each rule's logic. This one runs each script the way CI runs it, on a
 * planted-bad input, and asserts the exit code, so a change that makes a gate print an error
 * and still exit 0 is red here. wrangler is replaced by a fake on PATH order: each script looks
 * for <worker-dir>/node_modules/.bin/wrangler first, and the tests put the fake there.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '../../..');
const script = (name) => path.join(ROOT, 'scripts/ci', name);
const SHA = 'a'.repeat(40);

function run(name, args, { env = {}, input = '' } = {}) {
  const r = spawnSync(process.execPath, [script(name), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    input,
    env: { ...process.env, GITHUB_STEP_SUMMARY: '', GITHUB_OUTPUT: '', ...env },
  });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

/**
 * A worker folder whose wrangler is a fake. FAKE_WRANGLER holds JSON:
 * { staging: {file: text}, production: {file: text}, promote: {file: text},
 *   d1: { out: text, exit: n } }.
 */
function fakeWorker() {
  const dir = tmp('fake-worker-');
  fs.writeFileSync(path.join(dir, 'wrangler.toml'), 'name = "w"\n');
  const bin = path.join(dir, 'node_modules', '.bin');
  fs.mkdirSync(bin, { recursive: true });
  const fake = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const a = process.argv.slice(2);
const spec = JSON.parse(process.env.FAKE_WRANGLER || '{}');
const at = (k) => a[a.indexOf(k) + 1];
if (a[0] === 'd1') {
  process.stdout.write((spec.d1 && spec.d1.out) || '');
  process.exit((spec.d1 && spec.d1.exit) || 0);
}
if (a[0] === 'deploy') {
  const out = at('--outdir');
  const files = a.includes('--no-bundle') ? spec.promote : spec[at('--env')];
  fs.mkdirSync(out, { recursive: true });
  for (const [f, text] of Object.entries(files || {})) fs.writeFileSync(path.join(out, f), text);
  fs.writeFileSync(path.join(out, 'README.md'), 'not part of the release');
  process.exit(0);
}
process.exit(9);
`;
  fs.writeFileSync(path.join(bin, 'wrangler'), fake, { mode: 0o755 });
  return dir;
}

const SAME = { 'index.js': 'export default {}', 'page.html': '<p>x</p>' };

describe('12F-V release-bundle CLI', () => {
  let worker;
  let out;
  let digest;
  const wr = (spec) => ({ FAKE_WRANGLER: JSON.stringify(spec), RELEASE_SHA: SHA });

  beforeAll(() => {
    worker = fakeWorker();
    out = path.join(tmp('release-out-'), 'release');
    const r = run('release-bundle.mjs', ['build', '--worker-dir', worker, '--out', out], {
      env: wr({ staging: SAME, production: SAME }),
    });
    expect(r.code).toBe(0);
    digest = JSON.parse(
      fs.readFileSync(path.join(out, 'release-manifest.json'), 'utf8')
    ).bundleSha256;
  });

  test.each([
    ['a file that differs between environments', { ...SAME, 'page.html': '<p>y</p>' }],
    ['a file only production builds', { ...SAME, 'extra.js': '1' }],
    ['a file production does not build', { 'index.js': SAME['index.js'] }],
  ])('build exits 1 on %s', (_n, production) => {
    const dest = path.join(tmp('release-bad-'), 'release');
    const r = run('release-bundle.mjs', ['build', '--worker-dir', worker, '--out', dest], {
      env: wr({ staging: SAME, production }),
    });
    expect(r.code).toBe(1);
    expect(fs.existsSync(path.join(dest, 'release-manifest.json'))).toBe(false);
  });

  test('build leaves the README out and names the commit', () => {
    const m = JSON.parse(fs.readFileSync(path.join(out, 'release-manifest.json'), 'utf8'));
    expect(m.sha).toBe(SHA);
    expect(Object.keys(m.files).sort()).toEqual(['index.js', 'page.html']);
  });

  test('verify passes the release as built, pinned to its commit and digest', () => {
    expect(
      run('release-bundle.mjs', [
        'verify',
        '--dir',
        out,
        '--expect-sha',
        SHA,
        '--expect-digest',
        digest,
      ]).code
    ).toBe(0);
  });

  test.each([
    ['another commit', ['--expect-sha', 'b'.repeat(40)]],
    ['another digest', ['--expect-digest', 'c'.repeat(64)]],
    ['--expect-sha with no value', ['--expect-sha']],
    ['--expect-digest with no value', ['--expect-digest']],
    ['--expect-sha followed by another flag', ['--expect-sha', '--expect-digest', digest]],
    ['an empty digest', ['--expect-digest', '']],
  ])('verify exits 1 on %s', (_n, extra) => {
    expect(run('release-bundle.mjs', ['verify', '--dir', out, ...extra]).code).toBe(1);
  });

  test('verify exits 1 on a changed, added or removed file, and on a missing folder', () => {
    const copy = (mutate) => {
      const d = path.join(tmp('release-copy-'), 'r');
      fs.cpSync(out, d, { recursive: true });
      mutate(d);
      return d;
    };
    const changed = copy((d) => fs.appendFileSync(path.join(d, 'index.js'), '//x'));
    const added = copy((d) => fs.writeFileSync(path.join(d, 'more.js'), '1'));
    const removed = copy((d) => fs.rmSync(path.join(d, 'page.html')));
    for (const d of [changed, added, removed])
      expect(run('release-bundle.mjs', ['verify', '--dir', d]).code).toBe(1);
    expect(run('release-bundle.mjs', ['verify', '--dir', path.join(out, 'nope')]).code).toBe(1);
  });

  test('promote-check passes when the deploy uploads exactly the built files', () => {
    const r = run(
      'release-bundle.mjs',
      ['promote-check', '--worker-dir', worker, '--dir', out, '--env', 'production'],
      {
        env: wr({ promote: SAME }),
      }
    );
    expect(r.code).toBe(0);
  });

  test.each([
    ['a changed file', { ...SAME, 'index.js': 'export default 1' }],
    ['an extra file', { ...SAME, 'x.js': '1' }],
    ['a missing file', { 'index.js': SAME['index.js'] }],
  ])('promote-check exits 1 on %s', (_n, promote) => {
    const r = run(
      'release-bundle.mjs',
      ['promote-check', '--worker-dir', worker, '--dir', out, '--env', 'staging'],
      {
        env: wr({ promote }),
      }
    );
    expect(r.code).toBe(1);
  });

  test('promote-check exits 1 on an environment it does not know', () => {
    const r = run(
      'release-bundle.mjs',
      ['promote-check', '--worker-dir', worker, '--dir', out, '--env', 'prod'],
      {
        env: wr({ promote: SAME }),
      }
    );
    expect(r.code).toBe(1);
  });

  test('an unknown command exits non-zero', () => {
    expect(run('release-bundle.mjs', ['deploy']).code).not.toBe(0);
  });
});

describe('12F-II deps-resolved CLI', () => {
  test('exits 1 on a hub package from the registry and on a missing folder; 0 on a good one', () => {
    const d = tmp('deps-cli-');
    const write = (o) => fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify(o));
    write({ dependencies: { '@ocr/ui': '^1.0.0' } });
    expect(run('deps-resolved.mjs', [path.join(d, 'package.json')]).code).toBe(1);
    write({ dependencies: { left: 'file:./left' } });
    expect(run('deps-resolved.mjs', [path.join(d, 'package.json')]).code).toBe(1);
    fs.mkdirSync(path.join(d, 'left'));
    fs.writeFileSync(path.join(d, 'left', 'package.json'), JSON.stringify({ name: 'left' }));
    expect(run('deps-resolved.mjs', [path.join(d, 'package.json')]).code).toBe(0);
  });
});

describe('12F-III config-literals CLI', () => {
  const SRC = 'workers/oursharedevents/src';
  function tree(files, hostLiterals) {
    const d = tmp('literals-');
    for (const [f, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(d, SRC, f)), { recursive: true });
      fs.writeFileSync(path.join(d, SRC, f), text);
    }
    fs.mkdirSync(path.join(d, 'docs/governance'), { recursive: true });
    fs.writeFileSync(
      path.join(d, 'docs/governance/twelve-factor-baseline.json'),
      JSON.stringify({ hostLiterals })
    );
    return d;
  }
  const two = "const a = 'https://oursharedevents.com'; const b = 'stg.oursharedevents.com';";
  const key = (f) => `${SRC}/${f}`;

  test('a file at its count passes; over its count or new fails', () => {
    expect(
      run('config-literals.mjs', ['--root', tree({ 'a.ts': two }, { [key('a.ts')]: 2 })]).code
    ).toBe(0);
    expect(
      run('config-literals.mjs', ['--root', tree({ 'a.ts': two }, { [key('a.ts')]: 1 })]).code
    ).toBe(1);
    expect(run('config-literals.mjs', ['--root', tree({ 'deep/new.ts': two }, {})]).code).toBe(1);
  });

  test('the scan reads nested folders and every listed extension, and skips others', () => {
    const d = tree({ 'x/y/a.json': two, 'b.html': two, 'c.md': two, 'd.mjs': two }, {});
    const lit = run('config-literals.mjs', ['--root', d]);
    expect(lit.code).toBe(1);
    for (const f of ['x/y/a.json', 'b.html', 'd.mjs']) expect(lit.out).toContain(key(f));
    expect(lit.out).not.toContain(key('c.md'));
  });

  test('a baseline raised above the base branch copy fails even when the tree matches it', () => {
    const d = tree({ 'a.ts': two }, { [key('a.ts')]: 2 });
    const base = path.join(d, 'base.json');
    fs.writeFileSync(base, JSON.stringify({ hostLiterals: { [key('a.ts')]: 1 } }));
    expect(run('config-literals.mjs', ['--root', d, '--base-baseline', base]).code).toBe(1);
    fs.writeFileSync(base, JSON.stringify({ hostLiterals: { [key('a.ts')]: 2 } }));
    expect(run('config-literals.mjs', ['--root', d, '--base-baseline', base]).code).toBe(0);
    expect(run('config-literals.mjs', ['--root', d, '--base-baseline']).code).toBe(1);
  });

  test('--write-baseline writes exactly the current counts, dropping files that are clean', () => {
    const d = tree({ 'a.ts': two }, { [key('a.ts')]: 5, [key('gone.ts')]: 3 });
    expect(run('config-literals.mjs', ['--root', d, '--write-baseline']).code).toBe(0);
    const b = JSON.parse(
      fs.readFileSync(path.join(d, 'docs/governance/twelve-factor-baseline.json'), 'utf8')
    );
    expect(b.hostLiterals).toEqual({ [key('a.ts')]: 2 });
  });
});

describe('12F-X release-drift CLI', () => {
  const worker = fakeWorker();
  const env = (d1) => ({ FAKE_WRANGLER: JSON.stringify({ d1 }) });
  const args = (mode) => ['--env', 'staging', '--worker-dir', worker, '--mode', mode];

  test('an unreadable deployed version exits 1 in block mode and 0 in report mode', () => {
    const ok = { out: 'No migrations to apply!', exit: 0 };
    expect(run('release-drift.mjs', args('block'), { env: env(ok) }).code).toBe(1);
    expect(run('release-drift.mjs', args('report'), { env: env(ok) }).code).toBe(0);
  });

  test('a failed migration list is unknown even when it says "No migrations"', () => {
    const r = run('release-drift.mjs', args('report'), {
      env: env({ out: 'No migrations to apply', exit: 1 }),
    });
    expect(r.out).toMatch(/DB unknown/);
  });

  test.each([
    ['a mistyped mode', ['--mode', 'Block']],
    ['a limit that is not a number', ['--max-days', 'fourteen']],
    ['a negative limit', ['--max-migrations', '-1']],
    ['no environment', []],
  ])('%s exits 2', (_n, extra) => {
    const base = ['--worker-dir', worker, ...(extra.length ? ['--env', 'staging'] : []), ...extra];
    expect(
      run('release-drift.mjs', base, { env: env({ out: 'No migrations to apply', exit: 0 }) }).code
    ).toBe(2);
  });
});

describe('12F-IX release-rollbackability CLI', () => {
  const dir = tmp('migrations-');
  fs.writeFileSync(path.join(dir, '0001_add.sql'), 'ALTER TABLE t ADD COLUMN c TEXT;');
  fs.writeFileSync(path.join(dir, '0002_drop.sql'), 'ALTER TABLE t DROP COLUMN c;');

  test('wrangler output it cannot read is unknown, never an all-clear', () => {
    const r = run('release-rollbackability.mjs', ['--dir', dir, '--label', 'DB'], {
      input: '✘ [ERROR] Authentication error',
    });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/UNKNOWN/);
    expect(r.out).not.toMatch(/a rollback is possible|No unapplied migrations/);
  });

  test('"No migrations to apply" is the all-clear; a dropping migration is named', () => {
    expect(
      run('release-rollbackability.mjs', ['--dir', dir], { input: '✅ No migrations to apply!' })
        .out
    ).toMatch(/No unapplied migrations/);
    expect(
      run('release-rollbackability.mjs', ['--dir', dir], { input: '│ 0002_drop.sql │' }).out
    ).toMatch(/NOT ROLL-BACK-ABLE/);
  });

  test('with --names-only an empty list means nothing to apply', () => {
    expect(
      run('release-rollbackability.mjs', ['--dir', dir, '--names-only'], { input: '' }).out
    ).toMatch(/No unapplied migrations/);
  });
});

describe('12F-X env-parity CLI', () => {
  test('the default run passes on the real file, and --strict fails while items are undecided', () => {
    expect(run('env-parity.mjs', []).code).toBe(0);
    expect(run('env-parity.mjs', ['--strict']).code).toBe(1);
  });
});
