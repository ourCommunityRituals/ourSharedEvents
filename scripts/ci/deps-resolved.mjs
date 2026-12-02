#!/usr/bin/env node
/**
 * Every declared dependency resolves (twelve-factor II, docs/governance/TWELVE-FACTOR.md rule 12F-II).
 *
 * @ocr/ui, @ocr/signals and @ocr/flags are `file:` dependencies on folders the hub staging script
 * (scripts/ci-stage-ocr-*.sh) fills from the pinned hub commit. npm does not check that a
 * `file:` folder exists the way it checks a registry package, and @ocr/flags used to be staged
 * best-effort, so a build could run without it and nobody would know.
 *
 * For every package.json named below, this reads each `file:` / `link:` dependency in
 * dependencies, devDependencies, optionalDependencies and peerDependencies, and fails unless
 *   1. the folder it points to exists and has a package.json,
 *   2. that package.json's name is the dependency's name (no stand-in under the right path), and
 *   3. when node_modules exists next to the package.json, node_modules/<name> resolves to that
 *      same folder (npm linked what was declared, not a stale copy).
 *
 * Registry dependencies are npm's job (package-lock.json + `npm ci` already fail on a mismatch).
 *
 *   node scripts/ci/deps-resolved.mjs                       # the repo's package.json files
 *   node scripts/ci/deps-resolved.mjs path/to/package.json  # named ones
 *   node scripts/ci/deps-resolved.mjs --self-test
 */
import { readFileSync, existsSync, realpathSync, mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_MANIFESTS = ['package.json', 'workers/oursharedevents/package.json'];
const FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

/** The local-path dependencies one package.json declares. Pure. */
export function localDeps(pkg) {
  const out = [];
  for (const field of FIELDS) {
    for (const [name, spec] of Object.entries(pkg?.[field] ?? {})) {
      const m = /^(file|link):(.+)$/.exec(String(spec));
      if (m) out.push({ field, name, spec, path: m[2] });
    }
  }
  return out;
}

const readJson = (p) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
};

const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};

/**
 * Check one package.json on disk.
 * @returns {Array<{name: string, problem: string|null, target: string}>}
 */
export function checkManifest(manifestPath) {
  const dir = dirname(resolve(manifestPath));
  const pkg = readJson(manifestPath);
  if (!pkg) return [{ name: manifestPath, problem: 'package.json is missing or not JSON', target: manifestPath }];
  return localDeps(pkg).map(({ name, path }) => {
    const target = resolve(dir, path);
    const depPkg = readJson(join(target, 'package.json'));
    let problem = null;
    if (!existsSync(target)) problem = `folder ${path} does not exist`;
    else if (!depPkg) problem = `folder ${path} has no package.json`;
    else if (depPkg.name !== name) problem = `folder ${path} holds '${depPkg.name}', not '${name}'`;
    else if (existsSync(join(dir, 'node_modules'))) {
      const linked = real(join(dir, 'node_modules', ...name.split('/')));
      if (!linked) problem = `node_modules/${name} is missing (run npm ci after staging)`;
      else if (linked !== real(target)) problem = `node_modules/${name} is not the declared folder ${path}`;
    }
    return { name, problem, target };
  });
}

export function run(manifests) {
  let bad = 0;
  for (const m of manifests) {
    for (const r of checkManifest(m)) {
      if (r.problem) {
        bad++;
        console.log(`::error title=12F-II dependency does not resolve::${m}: ${r.name}: ${r.problem}`);
      } else console.log(`ok    ${m}: ${r.name}`);
    }
  }
  console.log(bad ? `12F-II: ${bad} declared dependenc${bad === 1 ? 'y does' : 'ies do'} not resolve.` : '12F-II: every local dependency resolves.');
  return bad ? 1 : 0;
}

/** Born-red cases on a throwaway tree. */
export function selfTest() {
  const t = mkdtempSync(join(tmpdir(), 'deps-'));
  const write = (p, o) => {
    mkdirSync(dirname(join(t, p)), { recursive: true });
    writeFileSync(join(t, p), JSON.stringify(o));
  };
  write('app/package.json', { name: 'app', dependencies: { '@ocr/flags': 'file:../packages/flags' } });
  const problemOf = () => checkManifest(join(t, 'app/package.json'))[0].problem;
  const cases = [];
  cases.push(['a missing folder fails', problemOf() !== null]);
  write('packages/flags/package.json', { name: '@ocr/other' });
  cases.push(['a folder holding another package fails', /holds/.test(problemOf() ?? '')]);
  write('packages/flags/package.json', { name: '@ocr/flags' });
  cases.push(['the right folder passes before install', problemOf() === null]);
  mkdirSync(join(t, 'app/node_modules/@ocr'), { recursive: true });
  cases.push(['installed but not linked fails', /missing/.test(problemOf() ?? '')]);
  write('stale/package.json', { name: '@ocr/flags' });
  symlinkSync(join(t, 'stale'), join(t, 'app/node_modules/@ocr/flags'));
  cases.push(['linked to another copy fails', /not the declared/.test(problemOf() ?? '')]);
  rmSync(join(t, 'app/node_modules/@ocr/flags'));
  symlinkSync(join(t, 'packages/flags'), join(t, 'app/node_modules/@ocr/flags'));
  cases.push(['linked to the declared folder passes', problemOf() === null]);
  rmSync(t, { recursive: true, force: true });
  let bad = 0;
  for (const [name, ok] of cases) {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
    if (!ok) bad++;
  }
  return bad ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const argv = process.argv.slice(2);
  if (argv[0] === '--self-test') process.exit(selfTest());
  const manifests = argv.length ? argv : DEFAULT_MANIFESTS.map((m) => join(ROOT, m));
  process.exit(run(manifests));
}
