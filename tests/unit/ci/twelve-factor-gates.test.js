/**
 * Twelve-factor gates, unit layer (docs/governance/TWELVE-FACTOR.md).
 * Every rule has the fault that must turn it red next to the case that must stay green.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let rb;
let deps;
let lit;
let drift;

beforeAll(async () => {
  rb = await import('../../../scripts/ci/release-bundle.mjs');
  deps = await import('../../../scripts/ci/deps-resolved.mjs');
  lit = await import('../../../scripts/ci/config-literals.mjs');
  drift = await import('../../../scripts/ci/release-drift.mjs');
});

const H = (c) => c.repeat(64);
const SHA = 'a'.repeat(40);

describe('12F-V release-bundle', () => {
  const files = { 'index.js': H('1'), 'p.html': H('2') };

  test('a manifest needs a full commit and index.js', () => {
    expect(() => rb.makeManifest({ sha: 'abc', files })).toThrow(/40-hex/);
    expect(() => rb.makeManifest({ sha: SHA, files: { 'p.html': H('2') } })).toThrow(/index.js/);
    expect(rb.makeManifest({ sha: SHA, files }).sha).toBe(SHA);
  });

  test('the digest is order-independent and changes with any byte', () => {
    const d = rb.bundleDigest(files);
    expect(rb.bundleDigest({ 'p.html': H('2'), 'index.js': H('1') })).toBe(d);
    expect(rb.bundleDigest({ ...files, 'p.html': H('3') })).not.toBe(d);
    expect(rb.bundleDigest({ ...files, 'q.html': H('2') })).not.toBe(d);
    expect(() => rb.bundleDigest({})).toThrow();
  });

  test('compareFiles names missing, extra and changed files', () => {
    expect(rb.compareFiles(files, { ...files })).toEqual({ same: true, missing: [], extra: [], changed: [] });
    const r = rb.compareFiles(files, { 'index.js': H('9'), 'z.js': H('1') });
    expect(r).toEqual({ same: false, missing: ['p.html'], extra: ['z.js'], changed: ['index.js'] });
  });

  test.each([
    ['identical', (f) => f, SHA, true],
    ['a changed module', (f) => ({ ...f, 'p.html': H('3') }), SHA, false],
    ['a dropped module', (f) => ({ 'index.js': f['index.js'] }), SHA, false],
    ['an added module', (f) => ({ ...f, 'x.js': H('4') }), SHA, false],
    ['another commit', (f) => f, 'b'.repeat(40), false],
    ['an expected sha that is empty (unset env)', (f) => f, '', false],
  ])('verifyRelease: %s', (_n, mutate, expectSha, ok) => {
    const m = rb.makeManifest({ sha: SHA, files });
    expect(rb.verifyRelease(m, mutate({ ...files }), expectSha).ok).toBe(ok);
  });

  test('a manifest whose digest was edited fails even when the files match it', () => {
    const m = rb.makeManifest({ sha: SHA, files });
    expect(rb.verifyRelease({ ...m, bundleSha256: H('0') }, { ...files }).ok).toBe(false);
  });

  test('a manifest edited to match tampered files still fails on its digest', () => {
    const m = rb.makeManifest({ sha: SHA, files });
    const tampered = { ...files, 'index.js': H('7') };
    expect(rb.verifyRelease({ ...m, files: tampered }, tampered).ok).toBe(false);
  });

  test('the digest pin holds a release to the digest R0 built', () => {
    const m = rb.makeManifest({ sha: SHA, files });
    const other = { ...files, 'index.js': H('7') };
    const otherManifest = rb.makeManifest({ sha: SHA, files: other });
    expect(rb.verifyRelease(otherManifest, other, SHA, m.bundleSha256).ok).toBe(false);
    expect(rb.verifyRelease(m, { ...files }, SHA, m.bundleSha256).ok).toBe(true);
  });

  test.each([
    ['empty (unset job output)', ''],
    ['short', 'abc'],
    ['upper-case junk', 'Z'.repeat(64)],
  ])('verifyRelease: a digest pin that is %s fails', (_n, pin) => {
    const m = rb.makeManifest({ sha: SHA, files });
    expect(rb.verifyRelease(m, { ...files }, SHA, pin).ok).toBe(false);
  });

  test('README.md, source maps and the manifest are outside the release identity', () => {
    expect(rb.isDeployable('README.md')).toBe(false);
    expect(rb.isDeployable('index.js.map')).toBe(false);
    expect(rb.isDeployable(rb.MANIFEST)).toBe(false);
    expect(rb.isDeployable('index.js')).toBe(true);
    expect(rb.isDeployable('abc-admin.html')).toBe(true);
  });

  test('hashDir reads a real folder and skips what is not deployed', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-'));
    fs.writeFileSync(path.join(d, 'index.js'), 'x');
    fs.writeFileSync(path.join(d, 'index.js.map'), 'y');
    fs.writeFileSync(path.join(d, 'README.md'), 'z');
    expect(Object.keys(rb.hashDir(d))).toEqual(['index.js']);
    expect(rb.hashDir(d)['index.js']).toBe(rb.sha256(Buffer.from('x')));
  });

  test('the self-test passes', () => {
    expect(rb.selfTest()).toBe(0);
  });
});

describe('12F-II deps-resolved', () => {
  test('localDeps finds file: and link: specs in every dependency field, and only those', () => {
    const found = deps.localDeps({
      dependencies: { a: 'file:../a', b: '^1.0.0' },
      devDependencies: { c: 'link:./c' },
      optionalDependencies: { d: 'file:d' },
      peerDependencies: { e: 'file:e' },
    });
    expect(found.map((x) => x.name)).toEqual(['a', 'c', 'd', 'e']);
  });

  test('the self-test (missing, wrong name, unlinked, stale link) passes', () => {
    expect(deps.selfTest()).toBe(0);
  });

  test('a package.json that is not JSON is a problem, not a pass', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'deps-'));
    fs.writeFileSync(path.join(d, 'package.json'), '{nope');
    expect(deps.checkManifest(path.join(d, 'package.json'))[0].problem).toMatch(/not JSON/);
  });

  test.each([
    ['a hub package from the registry', { dependencies: { '@ocr/ui': '^1.0.0' } }, []],
    ['a hub package as an npm alias', { dependencies: { '@ocr/ui': 'npm:@ocr-other/ui@1' } }, []],
    ['another name aliased into the hub scope', { devDependencies: { ui: 'npm:@ocr/ui@1' } }, []],
    ['a hub package from git', { optionalDependencies: { '@ocr/flags': 'github:x/flags' } }, []],
    ['an expected hub package dropped', { dependencies: {} }, ['@ocr/flags']],
  ])('hub scope: %s is a problem', (_n, pkg, expected) => {
    expect(deps.hubScopeProblems(pkg, expected).length).toBeGreaterThan(0);
  });

  test('hub scope: the expected packages as local folders pass', () => {
    const pkg = { dependencies: { '@ocr/flags': 'file:../packages/flags', left: '^2.0.0' } };
    expect(deps.hubScopeProblems(pkg, ['@ocr/flags'])).toEqual([]);
  });

  test('both repo manifests are checked, and each expects its hub packages', () => {
    expect(deps.DEFAULT_MANIFESTS).toEqual(['package.json', 'workers/oursharedevents/package.json']);
    for (const m of deps.DEFAULT_MANIFESTS) expect(deps.EXPECTED_LOCAL[m]?.length).toBeGreaterThan(0);
    expect(deps.EXPECTED_LOCAL['workers/oursharedevents/package.json']).toEqual(
      expect.arrayContaining(['@ocr/ui', '@ocr/signals', '@ocr/flags', '@ocr/data-provider'])
    );
  });

  test('run() exits 1 on a registry hub package, a missing folder, and on no manifests', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'deps-run-'));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ dependencies: { '@ocr/ui': '^1.0.0' } }));
      expect(deps.run([path.join(d, 'package.json')], d)).toBe(1);
      fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ dependencies: { '@ocr/ui': 'file:./nope' } }));
      expect(deps.run([path.join(d, 'package.json')], d)).toBe(1);
      expect(deps.run([], d)).toBe(1);
      // At the root path the expected list applies, so dropping @ocr/flags fails there.
      fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ dependencies: {} }));
      expect(deps.run([path.join(d, 'package.json')], d)).toBe(1);
      fs.mkdirSync(path.join(d, 'app', 'ui'), { recursive: true });
      fs.writeFileSync(path.join(d, 'app', 'ui', 'package.json'), JSON.stringify({ name: '@ocr/ui' }));
      fs.writeFileSync(path.join(d, 'app', 'package.json'), JSON.stringify({ dependencies: { '@ocr/ui': 'file:./ui' } }));
      expect(deps.run([path.join(d, 'app', 'package.json')], d)).toBe(0);
    } finally {
      log.mockRestore();
    }
  });
});

describe('12F-III config-literals', () => {
  test('counts OCR domains, not others', () => {
    expect(lit.countHosts('https://stg.oursharedevents.com and oursharedevents.com')).toBe(2);
    expect(lit.countHosts('mail@ourwkrp.com')).toBe(1);
    expect(lit.countHosts('example.com workers.dev')).toBe(0);
  });

  test('the ratchet fails a new file and a raised count, and allows a lowered one', () => {
    expect(lit.ratchet({ 'n.ts': 1 }, {}).ok).toBe(false);
    expect(lit.ratchet({ 'a.ts': 3 }, { 'a.ts': 2 }).ok).toBe(false);
    const down = lit.ratchet({ 'a.ts': 1 }, { 'a.ts': 2 });
    expect(down.ok).toBe(true);
    expect(down.canLower).toEqual([{ file: 'a.ts', n: 1, max: 2 }]);
  });
});

describe('12F-X release-drift', () => {
  const now = new Date(Date.UTC(2026, 11, 1));
  const nov = (d) => new Date(Date.UTC(2026, 10, d));
  const base = {
    unapplied: { DB: 0, FORMS_DB: 0 },
    version: 'prod-abc1234-20261130',
    lag: { commits: 0, oldestUnshippedAt: null },
    now,
    maxMigrations: 0,
    maxDays: 14,
  };

  test('in sync is ok', () => {
    expect(drift.assessDrift(base)).toMatchObject({ ok: true, days: 0, total: 0 });
  });

  test('an environment on main\'s own commit has no lag, however long ago it deployed', () => {
    expect(drift.assessDrift({ ...base, version: 'prod-abc1234-20260922' })).toMatchObject({ ok: true, days: 0 });
  });

  test('redeploying an old commit today does not hide the lag', () => {
    const r = drift.assessDrift({ ...base, version: 'prod-abc1234-20261201', lag: { commits: 40, oldestUnshippedAt: nov(1) } });
    expect(r.ok).toBe(false);
    expect(r.days).toBe(30);
  });

  test.each([
    ['DB behind', { unapplied: { DB: 75, FORMS_DB: 0 } }],
    ['FORMS_DB behind', { unapplied: { DB: 0, FORMS_DB: 2 } }],
    ['a level that could not be read', { unapplied: { DB: null, FORMS_DB: 0 } }],
    ['a binding missing from the reading', { unapplied: { DB: 0 } }],
    ['main unshipped since Sep 22', { lag: { commits: 300, oldestUnshippedAt: new Date(Date.UTC(2026, 8, 22)) } }],
    ['a commit git cannot place on main', { lag: null }],
    ['a version that names no commit', { version: 'main' }],
    ['no version at all', { version: null }],
  ])('%s fails', (_n, over) => {
    expect(drift.assessDrift({ ...base, ...over }).ok).toBe(false);
  });

  test('exactly at the day limit passes, one day over fails', () => {
    expect(drift.assessDrift({ ...base, lag: { commits: 1, oldestUnshippedAt: nov(17) } }).ok).toBe(true);
    expect(drift.assessDrift({ ...base, lag: { commits: 1, oldestUnshippedAt: nov(16) } }).ok).toBe(false);
  });

  test('sourceLag places the deployed commit with git and starts the lag at the oldest unshipped commit', () => {
    const calls = [];
    const git = (args) => {
      calls.push(args[0]);
      if (args[0] === 'rev-parse') return { ok: true, out: 'abc1234aaaa\n' };
      if (args[0] === 'merge-base') return { ok: true, out: '' };
      return { ok: true, out: '1764000000\n1763000000\n' };
    };
    expect(drift.sourceLag('abc1234', git)).toEqual({ commits: 2, oldestUnshippedAt: new Date(1763000000 * 1000) });
    expect(calls).toEqual(['rev-parse', 'merge-base', 'log']);
  });

  test.each([
    ['no sha', null, () => ({ ok: true, out: '' })],
    ['an unknown commit', 'abc1234', (a) => ({ ok: a[0] !== 'rev-parse', out: '' })],
    ['a commit off main', 'abc1234', (a) => ({ ok: a[0] !== 'merge-base', out: 'x\n' })],
  ])('sourceLag is null for %s', (_n, sha, git) => {
    expect(drift.sourceLag(sha, git)).toBeNull();
  });

  test('sourceLag on a real repository: HEAD itself is zero commits behind', () => {
    const { spawnSync } = require('node:child_process');
    const git = (args) => {
      const r = spawnSync('git', args, { encoding: 'utf8' });
      return { ok: r.status === 0, out: r.stdout ?? '' };
    };
    const head = git(['rev-parse', 'HEAD']).out.trim();
    expect(drift.sourceLag(head.slice(0, 7), git)).toEqual({ commits: 0, oldestUnshippedAt: null });
  });

  test('wrangler output is read as a count, and an error is unknown, not zero', () => {
    expect(drift.unappliedCount('✅ No migrations to apply!')).toBe(0);
    expect(drift.unappliedCount('│ 0153_a.sql │\n│ 0154_b.sql │')).toBe(2);
    expect(drift.unappliedCount('✘ [ERROR] Authentication error [code: 10000]', 1)).toBeNull();
    expect(drift.unappliedCount('', 0)).toBeNull();
  });

  test('the self-test passes', () => {
    expect(drift.selfTest()).toBe(0);
  });
});
