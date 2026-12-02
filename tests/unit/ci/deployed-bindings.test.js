/**
 * Deployed bindings match the declared ones (scripts/ci/deployed-bindings.mjs).
 *
 * Born red: each case plants the fault the check exists for (a declared binding
 * absent from the deployed script) and shows it fails, then that the real
 * wrangler.toml yields the bindings we rely on. Also locks the T1 wiring, so the
 * step cannot be dropped or made to swallow a failure. No request leaves this
 * machine.
 */
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const ROOT = path.join(__dirname, '..', '..', '..');
const WORKFLOW = '.github/workflows/oursharedevents-ci.yml';

let mod;
beforeAll(async () => {
  mod = await import('../../../scripts/ci/deployed-bindings.mjs');
});

const TOML = `
[env.staging]
name = "w-stg"
[[env.staging.d1_databases]]
binding = "DB"
database_id = "x"
[[env.staging.ratelimits]]
name = "PUBLIC_READ_EDGE_LIMITER"
namespace_id = "1"
simple = { limit = 60, period = 10 }
[[env.staging.queues.producers]]
binding = "SCAN_QUEUE"
queue = "q"
[[env.staging.queues.consumers]]
queue = "q"
`;

const ALL = [
  { name: 'DB', type: 'd1' },
  { name: 'PUBLIC_READ_EDGE_LIMITER', type: 'ratelimit' },
  { name: 'SCAN_QUEUE', type: 'queue' },
  { name: 'WORKER_ENV', type: 'plain_text' },
];

describe('declaredBindings', () => {
  test('reads the script name and binding names, not queue consumers', () => {
    const { script, declared } = mod.declaredBindings(TOML, 'staging');
    expect(script).toBe('w-stg');
    expect(declared.map((b) => b.name)).toEqual(['DB', 'PUBLIC_READ_EDGE_LIMITER', 'SCAN_QUEUE']);
  });
});

describe('compareBindings', () => {
  let decl;
  beforeAll(() => {
    decl = mod.declaredBindings(TOML, 'staging').declared;
  });

  test('passes when every declared binding is deployed', () => {
    const r = mod.compareBindings(decl, ALL);
    expect(r.ok).toBe(true);
    expect(r.missing).toEqual([]);
  });

  test('fails when a declared binding is missing from the deployed script', () => {
    const r = mod.compareBindings(
      decl,
      ALL.filter((b) => b.name !== 'PUBLIC_READ_EDGE_LIMITER')
    );
    expect(r.ok).toBe(false);
    expect(r.missing.map((b) => b.name)).toEqual(['PUBLIC_READ_EDGE_LIMITER']);
  });

  test('fails on an empty or unreadable deployed list', () => {
    expect(mod.compareBindings(decl, []).ok).toBe(false);
    expect(mod.compareBindings(decl, undefined).ok).toBe(false);
  });

  test('fails when nothing is declared (a parse that found nothing cannot pass)', () => {
    expect(mod.compareBindings([], ALL).ok).toBe(false);
  });
});

describe('the real wrangler.toml', () => {
  test('staging declares the three limiters and both databases', () => {
    const text = fs.readFileSync(path.join(ROOT, mod.WRANGLER_PATH), 'utf8');
    const { script, declared } = mod.declaredBindings(text, 'staging');
    expect(script).toBeTruthy();
    const names = declared.map((b) => b.name);
    for (const n of [
      'DB',
      'FORMS_DB',
      'PUBLIC_READ_EDGE_LIMITER',
      'FORM_EDGE_LIMITER',
      'VOTE_FLOOD_LIMITER',
    ]) {
      expect(names).toContain(n);
    }
  });
});

describe('T1 wiring', () => {
  const wf = yaml.load(fs.readFileSync(path.join(ROOT, WORKFLOW), 'utf8'));
  const job = Object.values(wf.jobs).find((j) => j.name === 'T1 Deploy → Staging');
  const steps = job.steps;
  const deployIdx = steps.findIndex((s) => s.name === 'Deploy');
  const checkIdx = steps.findIndex((s) =>
    String(s.run ?? '').includes('scripts/ci/deployed-bindings.mjs --env staging')
  );

  test('runs after Deploy, in the T1 job', () => {
    expect(deployIdx).toBeGreaterThanOrEqual(0);
    expect(checkIdx).toBeGreaterThan(deployIdx);
  });

  test('cannot be skipped or swallow a failure', () => {
    const step = steps[checkIdx];
    expect(step['continue-on-error']).toBeUndefined();
    expect(step.if).toBeUndefined();
    expect(String(step.run)).not.toMatch(/\|\|\s*true|;\s*true\b|exit 0/);
  });

  test('gets the deploy credential by name only', () => {
    const env = steps[checkIdx].env ?? {};
    expect(env.CLOUDFLARE_API_TOKEN).toBe('${{ secrets.CLOUDFLARE_API_TOKEN_OSE }}');
    expect(env.CLOUDFLARE_ACCOUNT_ID).toBe('${{ secrets.CLOUDFLARE_ACCOUNT_ID }}');
  });
});
