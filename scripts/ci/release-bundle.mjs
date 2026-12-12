#!/usr/bin/env node
/**
 * Build once, promote the same bundle (twelve-factor V, docs/governance/TWELVE-FACTOR.md rule 12F-V).
 *
 * Before this, T1 Deploy → Staging and T1 Deploy → Production each ran npm ci, staged the hub and
 * ran `wrangler deploy`, so production got a rebuild of the SHA staging tested, not the bundle
 * staging tested. A registry or hub hiccup between the two jobs could ship something different.
 *
 * This script makes the release a thing with a digest:
 *
 *   build    Bundle the Worker once per environment with `wrangler deploy --dry-run --outdir`,
 *            fail unless the deployable files are byte-identical for staging and production (the
 *            build must not depend on the environment), then keep one copy plus a manifest
 *            (release-manifest.json: commit, each file's sha256, one bundle digest).
 *   verify   Recompute every file's sha256 in a release folder and fail unless it matches the
 *            manifest exactly (no file missing, added or changed) and, with --expect-sha, unless
 *            the manifest names that commit, and, with --expect-digest, unless its digest is the
 *            one R0 published as a job output. Deploy jobs run this on the downloaded artifact.
 *            The pin ties what ships to what R0 built, through a job output that is stored apart
 *            from the artifact.
 *   promote-check
 *            Dry-run the exact deploy command the deploy jobs use (`wrangler deploy <release>/
 *            index.js --no-bundle --env <env>`) and fail unless what wrangler would upload is the
 *            manifest's files, byte for byte. Proves the promote path ships the built bundle.
 *
 * Only index.js and the modules wrangler uploads count. README.md (wrangler writes the worker name
 * and a time into it) and *.map (it carries the output path; not uploaded, upload_source_maps is
 * unset) are kept out of the comparison and the digest.
 *
 *   node scripts/ci/release-bundle.mjs build --worker-dir workers/oursharedevents --out dist/release
 *   node scripts/ci/release-bundle.mjs verify --dir dist/release --expect-sha "$GITHUB_SHA" \
 *     --expect-digest "$RELEASE_DIGEST"
 *   node scripts/ci/release-bundle.mjs promote-check --worker-dir workers/oursharedevents \
 *     --dir dist/release --env production
 *   node scripts/ci/release-bundle.mjs --self-test
 *
 * No network, no credential: a dry run needs neither.
 */
import { createHash } from 'node:crypto';
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  mkdirSync,
  rmSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
} from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync, execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const MANIFEST = 'release-manifest.json';
export const ENVS = ['staging', 'production'];

/** Files that are not part of what wrangler uploads, so not part of the release identity. */
export function isDeployable(relPath) {
  const p = relPath.split(sep).join('/');
  if (p === MANIFEST) return false;
  if (p === 'README.md') return false;
  if (p.endsWith('.map')) return false;
  return true;
}

export function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/** { 'index.js': '<sha256>', ... } for every deployable file under dir, sorted by name. */
export function hashDir(dir) {
  const out = {};
  const walk = (d) => {
    // One read per directory: the entry's own type, not a second look at the path.
    const entries = readdirSync(d, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      const full = join(d, ent.name);
      if (ent.isDirectory()) walk(full);
      else {
        const rel = relative(dir, full).split(sep).join('/');
        if (isDeployable(rel)) out[rel] = sha256(readFileSync(full));
      }
    }
  };
  walk(dir);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** One digest for a file map: sha256 over "name  hash\n" lines in name order. Pure. */
export function bundleDigest(files) {
  const names = Object.keys(files).sort();
  if (names.length === 0) throw new Error('an empty release has no digest');
  return sha256(names.map((n) => `${n}  ${files[n]}\n`).join(''));
}

/**
 * Differences between two file maps. Pure.
 * @returns {{ same: boolean, missing: string[], extra: string[], changed: string[] }}
 *   missing: in `want` not in `got`; extra: in `got` not in `want`; changed: in both, other hash.
 */
export function compareFiles(want, got) {
  const w = want ?? {};
  const g = got ?? {};
  const missing = Object.keys(w).filter((k) => !(k in g)).sort();
  const extra = Object.keys(g).filter((k) => !(k in w)).sort();
  const changed = Object.keys(w).filter((k) => k in g && w[k] !== g[k]).sort();
  return { same: !missing.length && !extra.length && !changed.length, missing, extra, changed };
}

/** The manifest for a release. Pure. */
export function makeManifest({ sha, files }) {
  if (!/^[0-9a-f]{40}$/.test(String(sha ?? ''))) {
    throw new Error(`a release names a full 40-hex commit (got '${sha}')`);
  }
  if (!files || !('index.js' in files)) throw new Error('a release has index.js');
  return { schema: 1, sha, envs: [...ENVS], bundleSha256: bundleDigest(files), files };
}

/**
 * Check a release folder's files against its manifest. Pure.
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function verifyRelease(manifest, files, expectSha, expectDigest) {
  const problems = [];
  if (!manifest || manifest.schema !== 1 || !manifest.files) {
    return { ok: false, problems: ['the manifest is missing or not schema 1'] };
  }
  const diff = compareFiles(manifest.files, files);
  for (const f of diff.missing) problems.push(`missing from the release: ${f}`);
  for (const f of diff.extra) problems.push(`not in the manifest: ${f}`);
  for (const f of diff.changed) problems.push(`changed since the build: ${f}`);
  let digest = null;
  try {
    digest = bundleDigest(manifest.files);
  } catch (e) {
    problems.push(e.message);
  }
  if (digest && digest !== manifest.bundleSha256) {
    problems.push('the manifest digest does not match its own file list');
  }
  if (expectSha !== undefined) {
    const want = String(expectSha ?? '').trim().toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(want)) problems.push(`expected commit is not a full sha ('${expectSha}')`);
    else if (manifest.sha !== want) {
      problems.push(`the release was built from ${manifest.sha}, this run is ${want}`);
    }
  }
  if (expectDigest !== undefined) {
    const want = String(expectDigest ?? '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(want)) problems.push(`expected digest is not a sha256 ('${expectDigest}')`);
    else if (manifest.bundleSha256 !== want) {
      problems.push(`the release digest ${manifest.bundleSha256} is not the one R0 built (${want})`);
    }
  }
  return { ok: problems.length === 0, problems };
}

function wranglerBin(workerDir) {
  const local = join(workerDir, 'node_modules', '.bin', 'wrangler');
  return existsSync(local) ? local : 'wrangler';
}

function dryRun(workerDir, env, outdir, entry) {
  rmSync(outdir, { recursive: true, force: true });
  const args = ['deploy'];
  if (entry) args.push(entry, '--no-bundle');
  args.push('--config', join(workerDir, 'wrangler.toml'), '--dry-run', '--env', env, '--outdir', outdir);
  const r = spawnSync(wranglerBin(workerDir), args, {
    cwd: workerDir,
    encoding: 'utf8',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: process.env.CI ?? '1' },
  });
  if (r.status !== 0) {
    process.stderr.write(r.stdout ?? '');
    process.stderr.write(r.stderr ?? '');
    throw new Error(`wrangler dry run failed for ${env} (exit ${r.status})`);
  }
}

function report(lines) {
  const text = lines.join('\n') + '\n';
  process.stdout.write(text);
  if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, text, { flag: 'a' });
}

function headSha(cwd) {
  if (process.env.RELEASE_SHA) return process.env.RELEASE_SHA;
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
}

export function build({ workerDir, out }) {
  const wd = resolve(workerDir);
  const scratch = mkdtempSync(join(tmpdir(), 'release-'));
  const maps = {};
  for (const env of ENVS) {
    dryRun(wd, env, join(scratch, env));
    maps[env] = hashDir(join(scratch, env));
  }
  const diff = compareFiles(maps.staging, maps.production);
  if (!diff.same) {
    report([
      '### 12F-V build once: FAIL',
      'The bundle differs between staging and production, so one build cannot be promoted.',
      ...diff.missing.map((f) => `- only in staging: ${f}`),
      ...diff.extra.map((f) => `- only in production: ${f}`),
      ...diff.changed.map((f) => `- differs: ${f}`),
      'Something environment-specific reached the bundle (a per-env `define`, `main` or `alias`). Move it to a binding or var.',
    ]);
    return 1;
  }
  const dest = resolve(out);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  const src = join(scratch, 'staging');
  for (const name of readdirSync(src)) {
    if (name === 'README.md') continue; // names one worker and a time; not part of the release
    copyFileSync(join(src, name), join(dest, name));
  }
  const manifest = makeManifest({ sha: headSha(wd), files: maps.staging });
  writeFileSync(join(dest, MANIFEST), JSON.stringify(manifest, null, 2) + '\n');
  rmSync(scratch, { recursive: true, force: true });
  if (process.env.GITHUB_OUTPUT) {
    writeFileSync(process.env.GITHUB_OUTPUT, `digest=${manifest.bundleSha256}\n`, { flag: 'a' });
  }
  report([
    '### 12F-V build once: OK',
    `Built ${Object.keys(manifest.files).length} files from ${manifest.sha}, identical for ${ENVS.join(' and ')}.`,
    `Bundle digest: \`${manifest.bundleSha256}\``,
  ]);
  return 0;
}

export function verify({ dir, expectSha, expectDigest }) {
  const d = resolve(dir);
  const path = join(d, MANIFEST);
  const manifest = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
  const res = verifyRelease(manifest, existsSync(d) ? hashDir(d) : {}, expectSha, expectDigest);
  report(
    res.ok
      ? ['### 12F-V release verified', `Digest \`${manifest.bundleSha256}\` from ${manifest.sha}.`]
      : ['### 12F-V release NOT verified', ...res.problems.map((p) => `- ${p}`)]
  );
  return res.ok ? 0 : 1;
}

export function promoteCheck({ workerDir, dir, env }) {
  if (!ENVS.includes(env)) throw new Error(`--env must be one of ${ENVS.join(', ')}`);
  const d = resolve(dir);
  const manifest = JSON.parse(readFileSync(join(d, MANIFEST), 'utf8'));
  const scratch = mkdtempSync(join(tmpdir(), 'promote-'));
  dryRun(resolve(workerDir), env, scratch, join(d, 'index.js'));
  const diff = compareFiles(manifest.files, hashDir(scratch));
  rmSync(scratch, { recursive: true, force: true });
  report(
    diff.same
      ? [`### 12F-V promote check (${env}): OK`, 'The deploy command uploads exactly the built files.']
      : [
          `### 12F-V promote check (${env}): FAIL`,
          ...diff.missing.map((f) => `- would not upload: ${f}`),
          ...diff.extra.map((f) => `- would upload a file the build did not make: ${f}`),
          ...diff.changed.map((f) => `- would upload a different ${f}`),
        ]
  );
  return diff.same ? 0 : 1;
}

/** Born-red cases: each rule has the fault that must turn it red. */
export function selfTest() {
  const a = { 'index.js': 'a'.repeat(64), 'x.html': 'b'.repeat(64) };
  const sha = 'f'.repeat(40);
  const m = makeManifest({ sha, files: a });
  const cases = [
    ['identical release passes', verifyRelease(m, { ...a }, sha).ok === true],
    ['a changed file fails', verifyRelease(m, { ...a, 'x.html': 'c'.repeat(64) }, sha).ok === false],
    ['a missing file fails', verifyRelease(m, { 'index.js': a['index.js'] }, sha).ok === false],
    ['an added file fails', verifyRelease(m, { ...a, 'y.js': 'd'.repeat(64) }, sha).ok === false],
    ['another commit fails', verifyRelease(m, { ...a }, 'e'.repeat(40)).ok === false],
    ['a tampered digest fails', verifyRelease({ ...m, bundleSha256: '0'.repeat(64) }, { ...a }).ok === false],
    ['no manifest fails', verifyRelease(null, a).ok === false],
    ['another release fails the digest pin', (() => {
      const evil = { ...a, 'index.js': '9'.repeat(64) };
      return verifyRelease(makeManifest({ sha, files: evil }), evil, sha, m.bundleSha256).ok === false;
    })()],
    ['the pinned digest passes', verifyRelease(m, { ...a }, sha, m.bundleSha256).ok === true],
    ['an empty digest pin fails', verifyRelease(m, { ...a }, sha, '').ok === false],
    ['README and maps are not deployable', !isDeployable('README.md') && !isDeployable('index.js.map')],
  ];
  let bad = 0;
  for (const [name, ok] of cases) {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
    if (!ok) bad++;
  }
  return bad ? 1 : 0;
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

/**
 * The value after a flag that is present. A flag given with no value, or followed by another flag,
 * reads as '' so the check it asks for fails instead of being skipped. Pure.
 */
export function flagValue(argv, name) {
  const v = arg(argv, name);
  return v === undefined || v.startsWith('--') ? '' : v;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  let code;
  try {
    if (cmd === '--self-test') code = selfTest();
    else if (cmd === 'build') code = build({ workerDir: arg(argv, '--worker-dir'), out: arg(argv, '--out') });
    else if (cmd === 'verify') {
      code = verify({
        dir: arg(argv, '--dir'),
        expectSha: argv.includes('--expect-sha') ? flagValue(argv, '--expect-sha') : undefined,
        expectDigest: argv.includes('--expect-digest') ? flagValue(argv, '--expect-digest') : undefined,
      });
    } else if (cmd === 'promote-check') {
      code = promoteCheck({ workerDir: arg(argv, '--worker-dir'), dir: arg(argv, '--dir'), env: arg(argv, '--env') });
    } else {
      console.error('usage: release-bundle.mjs build|verify|promote-check|--self-test (see header)');
      code = 2;
    }
  } catch (e) {
    console.error(`::error title=12F-V release bundle::${e.message}`);
    code = 1;
  }
  process.exit(code);
}
