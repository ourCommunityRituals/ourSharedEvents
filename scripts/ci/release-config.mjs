#!/usr/bin/env node
/**
 * The release records the configuration it ships with (twelve-factor V and III, rules 12F-V and
 * 12F-III in docs/governance/TWELVE-FACTOR.md).
 *
 * A twelve-factor release is a build plus the config of one deploy. release-bundle.mjs makes the
 * build a thing with a digest; this makes the config one too. Before this, nothing rendered the
 * production configuration until the production deploy itself, and the release said nothing about
 * the vars and bindings it would run with.
 *
 *   record   Render the configuration wrangler would deploy for each environment (wrangler's own
 *            reader, so inheritance between the top level and [env.X] is wrangler's, not ours),
 *            check it (render-problems below), and write it into the release manifest as
 *            `config`, with one digest over every environment. The digest is a job output, stored
 *            apart from the artifact, like the bundle digest.
 *   check    Render one environment again, right before it deploys, and fail unless it is the
 *            configuration the release recorded and the record is the one R0 published.
 *
 * What is recorded: the settings that change how the Worker runs (name, compatibility date and
 * flags, routes, crons, observability, limits, placement and the like), every var with its value,
 * and every binding of every kind. Paths on the build machine are left out. Vars the deploy job
 * stamps itself (STAMPED_AT_DEPLOY) are left out of the record and named in it instead, so the
 * stamp does not read as a change.
 *
 * Render problems, which fail `record`:
 *   - a var WORKER_ENV that is missing or does not name its own environment;
 *   - an environment with no route and workers.dev off (it would answer nowhere);
 *   - staging and production sharing a D1 database, a KV namespace, an R2 bucket or an
 *     Analytics Engine dataset, unless SHARED_ON_PURPOSE names it with a reason.
 *
 *   node scripts/ci/release-config.mjs record --worker-dir workers/oursharedevents --dir dist/release
 *   node scripts/ci/release-config.mjs check --worker-dir workers/oursharedevents --dir dist/release \
 *     --env production --expect-digest "$CONFIG_DIGEST"
 *   node scripts/ci/release-config.mjs --self-test
 *
 * No network, no credential: wrangler reads the file, nothing more.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { ENVS, MANIFEST, flagValue } from './release-bundle.mjs';

/** Vars the deploy job writes into wrangler.toml just before it ships, and why. */
export const STAMPED_AT_DEPLOY = {
  WORKER_BUILD_VERSION:
    'the deploy job stamps the commit and the day (Stamp build version), so /health names what runs',
};

/** Resources staging and production may share, and why. Key: kind:name. */
export const SHARED_ON_PURPOSE = {
  'r2:ose-map-tiles':
    'owner 2026-11-14: one street-map archive bucket, read by both (wrangler.toml, MAP_TILES)',
};

/** Settings that change how the Worker runs. Everything else in wrangler's config is a path or tooling. */
export const SETTING_KEYS = [
  'name',
  'compatibility_date',
  'compatibility_flags',
  'routes',
  'route',
  'workers_dev',
  'preview_urls',
  'triggers',
  'observability',
  'limits',
  'placement',
  'logpush',
  'tail_consumers',
  'upload_source_maps',
  'keep_vars',
  'rules',
  'find_additional_modules',
  'no_bundle',
  'migrations',
];

function isEmpty(v) {
  if (v === undefined || v === null) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') return Object.keys(v).length === 0;
  return false;
}

/** True when a value is, or directly holds, a binding (an object with a `binding` or `name` key). */
function holdsBinding(v) {
  const isBinding = (o) => o && typeof o === 'object' && !Array.isArray(o) && 'binding' in o;
  if (Array.isArray(v)) return v.some(isBinding);
  if (isBinding(v)) return true;
  if (v && typeof v === 'object') {
    return Object.values(v).some((x) => Array.isArray(x) && x.some(isBinding));
  }
  return false;
}

/** Sort object keys all the way down, drop empties, so equal configs serialise equally. Pure. */
export function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) {
      const c = canonical(v[k]);
      if (!isEmpty(c)) out[k] = c;
    }
    return out;
  }
  return v;
}

export function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * The part of a wrangler config that a release ships with: settings, vars (minus stamped ones) and
 * every binding. Any top-level key that holds a binding is kept, so a new kind of binding cannot
 * slip past a fixed list. Pure.
 */
export function renderEnv(config, root) {
  const settings = {};
  for (const k of SETTING_KEYS) if (!isEmpty(config[k])) settings[k] = config[k];
  const vars = {};
  for (const [k, v] of Object.entries(config.vars ?? {})) {
    if (!(k in STAMPED_AT_DEPLOY)) vars[k] = v;
  }
  const bindings = {};
  for (const [k, v] of Object.entries(config)) {
    if (k === 'vars' || SETTING_KEYS.includes(k)) continue;
    if (holdsBinding(v)) bindings[k] = v;
  }
  const out = canonical({ settings, vars, bindings });
  if (!root) return out;
  // A binding can carry a path on the build machine (an assets directory); keep it relative.
  return JSON.parse(JSON.stringify(out).split(JSON.stringify(root).slice(1, -1)).join('.'));
}

/** One digest over every environment's record. Pure. */
export function configDigest(envs) {
  return sha256(JSON.stringify(canonical(envs)));
}

function resourcesOf(rendered) {
  const b = rendered.bindings ?? {};
  const out = [];
  for (const d of b.d1_databases ?? []) out.push(`d1:${d.database_id ?? d.database_name}`);
  for (const k of b.kv_namespaces ?? []) out.push(`kv:${k.id}`);
  for (const r of b.r2_buckets ?? []) out.push(`r2:${r.bucket_name}`);
  for (const a of b.analytics_engine_datasets ?? []) out.push(`ae:${a.dataset ?? a.binding}`);
  return out;
}

/** What is wrong with the rendered environments. Pure. */
export function renderProblems(envs, shared = SHARED_ON_PURPOSE) {
  const problems = [];
  for (const [env, r] of Object.entries(envs)) {
    const named = r.vars?.WORKER_ENV;
    if (named === undefined) problems.push(`${env}: no WORKER_ENV var, so /health cannot name it`);
    else if (named !== env) problems.push(`${env}: WORKER_ENV is "${named}", not "${env}"`);
    const s = r.settings ?? {};
    const hasRoute = !isEmpty(s.routes) || !isEmpty(s.route);
    if (!hasRoute && s.workers_dev === false)
      problems.push(`${env}: no route and workers.dev is off`);
  }
  if (envs.staging && envs.production) {
    const stg = new Set(resourcesOf(envs.staging));
    for (const res of resourcesOf(envs.production)) {
      if (stg.has(res) && !(res in shared)) {
        problems.push(
          `production and staging share ${res}; name it in SHARED_ON_PURPOSE with a reason, or give production its own`
        );
      }
    }
  }
  return problems;
}

/** Where two rendered records differ, as dotted paths. Pure. */
export function diffPaths(a, b, at = '') {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  const objs =
    a &&
    b &&
    typeof a === 'object' &&
    typeof b === 'object' &&
    !Array.isArray(a) &&
    !Array.isArray(b);
  if (!objs) return [at || '(root)'];
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  return keys.flatMap((k) => diffPaths(a[k], b[k], at ? `${at}.${k}` : k));
}

/** wrangler's own reader for the Worker's config, resolved from the Worker's node_modules. */
export function wranglerReader(workerDir) {
  const wd = resolve(workerDir);
  const req = createRequire(join(wd, 'package.json'));
  const { unstable_readConfig } = req('wrangler');
  if (typeof unstable_readConfig !== 'function') {
    throw new Error(
      'this wrangler has no unstable_readConfig, so the configuration cannot be rendered'
    );
  }
  return (env) =>
    unstable_readConfig({ config: join(wd, 'wrangler.toml'), env }, { hideWarnings: true });
}

function report(lines) {
  const text = lines.join('\n') + '\n';
  process.stdout.write(text);
  if (process.env.GITHUB_STEP_SUMMARY)
    writeFileSync(process.env.GITHUB_STEP_SUMMARY, text, { flag: 'a' });
}

function readManifest(dir) {
  const path = join(resolve(dir), MANIFEST);
  if (!existsSync(path)) throw new Error(`${path} is missing; run release-bundle.mjs build first`);
  return { path, manifest: JSON.parse(readFileSync(path, 'utf8')) };
}

export function record({ workerDir, dir, read = wranglerReader(workerDir) }) {
  const envs = {};
  for (const env of ENVS) envs[env] = renderEnv(read(env), resolve(workerDir));
  const problems = renderProblems(envs);
  if (problems.length) {
    report(['### 12F release config: FAIL', ...problems.map((p) => `- ${p}`)]);
    return 1;
  }
  const { path, manifest } = readManifest(dir);
  const digest = configDigest(envs);
  manifest.config = { schema: 1, digest, stampedAtDeploy: Object.keys(STAMPED_AT_DEPLOY), envs };
  writeFileSync(path, JSON.stringify(manifest, null, 2) + '\n');
  if (process.env.GITHUB_OUTPUT)
    writeFileSync(process.env.GITHUB_OUTPUT, `config_digest=${digest}\n`, { flag: 'a' });
  report([
    '### 12F release config: recorded',
    ...ENVS.map((e) => {
      const r = envs[e];
      return `- ${e}: ${Object.keys(r.vars ?? {}).length} vars, ${Object.keys(r.bindings ?? {}).length} kinds of binding, ${(r.settings?.routes ?? []).length} routes`;
    }),
    `Config digest: \`${digest}\` (stamped at deploy, not recorded: ${Object.keys(STAMPED_AT_DEPLOY).join(', ')})`,
  ]);
  return 0;
}

export function check({ workerDir, dir, env, expectDigest, read = wranglerReader(workerDir) }) {
  if (!ENVS.includes(env))
    throw new Error(`--env must be one of ${ENVS.join(', ')} (got '${env}')`);
  const { manifest } = readManifest(dir);
  const rec = manifest.config;
  const problems = [];
  if (!rec || rec.schema !== 1 || !rec.envs) {
    problems.push('the release has no configuration record');
  } else {
    if (configDigest(rec.envs) !== rec.digest)
      problems.push('the configuration record does not match its own digest');
    if (expectDigest !== undefined) {
      const want = String(expectDigest ?? '')
        .trim()
        .toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(want))
        problems.push(`expected config digest is not a sha256 ('${expectDigest}')`);
      else if (rec.digest !== want)
        problems.push(`the config digest ${rec.digest} is not the one R0 recorded (${want})`);
    }
    const now = renderEnv(read(env), resolve(workerDir));
    for (const p of diffPaths(rec.envs[env], now))
      problems.push(`${env}: ${p} differs from what the release recorded`);
  }
  report(
    problems.length
      ? ['### 12F release config: FAIL', ...problems.map((p) => `- ${p}`)]
      : [`### 12F release config: ${env} matches the release`, `Config digest \`${rec.digest}\`.`]
  );
  return problems.length ? 1 : 0;
}

export function selfTest() {
  const stg = {
    name: 'w-stg',
    compatibility_date: '2026-01-01',
    main: '/build/machine/src/index.ts',
    routes: [{ pattern: 'stg.example.test/*' }],
    vars: { WORKER_ENV: 'staging', WORKER_BUILD_VERSION: 'stg-1', A: '1' },
    d1_databases: [{ binding: 'DB', database_name: 'db-stg', database_id: 'id-stg' }],
    kv_namespaces: [{ binding: 'KV', id: 'kv-stg' }],
  };
  const prod = {
    ...stg,
    name: 'w-prod',
    routes: [{ pattern: 'example.test/*' }],
    vars: { WORKER_ENV: 'production', WORKER_BUILD_VERSION: 'prod-1', A: '1' },
    d1_databases: [{ binding: 'DB', database_name: 'db-prod', database_id: 'id-prod' }],
    kv_namespaces: [{ binding: 'KV', id: 'kv-prod' }],
  };
  const envs = { staging: renderEnv(stg), production: renderEnv(prod) };
  const cases = [
    ['two separate environments pass', renderProblems(envs).length === 0],
    [
      'a production WORKER_ENV that says staging fails',
      renderProblems({
        ...envs,
        production: renderEnv({ ...prod, vars: { WORKER_ENV: 'staging' } }),
      }).length === 1,
    ],
    [
      'production on the staging database fails',
      renderProblems({
        ...envs,
        production: renderEnv({ ...prod, d1_databases: stg.d1_databases }),
      }).length === 1,
    ],
    [
      'production on the staging KV fails',
      renderProblems({
        ...envs,
        production: renderEnv({ ...prod, kv_namespaces: stg.kv_namespaces }),
      }).length === 1,
    ],
    [
      'a bucket shared on purpose passes',
      renderProblems(
        {
          staging: renderEnv({ ...stg, r2_buckets: [{ binding: 'M', bucket_name: 'b' }] }),
          production: renderEnv({ ...prod, r2_buckets: [{ binding: 'M', bucket_name: 'b' }] }),
        },
        { 'r2:b': 'reason' }
      ).length === 0,
    ],
    [
      'a bucket shared without a reason fails',
      renderProblems(
        {
          staging: renderEnv({ ...stg, r2_buckets: [{ binding: 'M', bucket_name: 'b' }] }),
          production: renderEnv({ ...prod, r2_buckets: [{ binding: 'M', bucket_name: 'b' }] }),
        },
        {}
      ).length === 1,
    ],
    [
      'no route and workers.dev off fails',
      renderProblems({ staging: renderEnv({ ...stg, routes: [], workers_dev: false }) }).length ===
        1,
    ],
    ['the build path is not recorded', !JSON.stringify(envs).includes('/build/machine')],
    [
      'a path inside the Worker is kept relative',
      !JSON.stringify(
        renderEnv({ ...stg, assets: { binding: 'ASSETS', directory: '/w/dir/public' } }, '/w/dir')
      ).includes('/w/dir'),
    ],
    ['the stamped version is not recorded', !JSON.stringify(envs).includes('stg-1')],
    [
      'a new kind of binding is recorded',
      'some_new_kind' in renderEnv({ ...stg, some_new_kind: [{ binding: 'X', id: 'y' }] }).bindings,
    ],
    [
      'a changed var changes the digest',
      configDigest(envs) !==
        configDigest({
          ...envs,
          production: renderEnv({ ...prod, vars: { ...prod.vars, A: '2' } }),
        }),
    ],
    [
      'key order does not change the digest',
      configDigest(envs) === configDigest({ production: envs.production, staging: envs.staging }),
    ],
    [
      'a changed var is named',
      diffPaths(envs.production, renderEnv({ ...prod, vars: { ...prod.vars, A: '2' } })).join() ===
        'vars.A',
    ],
    [
      'a dropped binding is named',
      diffPaths(envs.production, renderEnv({ ...prod, kv_namespaces: [] })).join() ===
        'bindings.kv_namespaces',
    ],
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

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  let code;
  try {
    if (cmd === '--self-test') code = selfTest();
    else if (cmd === 'record')
      code = record({ workerDir: arg(argv, '--worker-dir'), dir: arg(argv, '--dir') });
    else if (cmd === 'check') {
      code = check({
        workerDir: arg(argv, '--worker-dir'),
        dir: arg(argv, '--dir'),
        env: arg(argv, '--env'),
        expectDigest: argv.includes('--expect-digest')
          ? flagValue(argv, '--expect-digest')
          : undefined,
      });
    } else {
      console.error('usage: release-config.mjs record|check|--self-test (see header)');
      code = 2;
    }
  } catch (e) {
    console.error(`::error title=12F release config::${e.message}`);
    code = 1;
  }
  process.exit(code);
}
