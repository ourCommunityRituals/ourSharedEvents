#!/usr/bin/env node
/**
 * Deployed bindings match the declared ones (post-deploy, staging).
 *
 * wrangler.toml says which bindings the staging Worker has. A green Deploy step
 * says the upload went through. Neither shows what the running script carries.
 * A binding the code treats as optional (a rate limiter, for one) is skipped
 * without a word when it is absent, so nothing else would notice.
 *
 * This reads the deployed script's settings from the Cloudflare API, after the
 * deploy, and fails when a binding declared under [env.<env>] is not on it.
 *
 * It prints binding names and types only. It never prints ids, values or the
 * API response, and it reads no secret value (the API returns none).
 *
 *   node scripts/ci/deployed-bindings.mjs --env staging
 *   node scripts/ci/deployed-bindings.mjs --env staging --json
 *
 * Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (the deploy credential
 * T1 already holds; reading script settings needs no new permission).
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseToml } from '../prod-preflight.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const WRANGLER_PATH = 'workers/oursharedevents/wrangler.toml';

/** Array tables under [env.X] that are not bindings on the script. */
const NOT_BINDINGS = new Set(['queues.consumers', 'routes']);

/**
 * The script name and the binding names declared for one environment.
 * Pure: takes wrangler.toml text.
 * @returns {{ script: string | null, declared: Array<{kind: string, name: string}> }}
 */
export function declaredBindings(tomlText, env) {
  const sections = parseToml(tomlText);
  const prefix = `env.${env}.`;
  const script = sections.find((s) => s.header === `env.${env}`)?.values.name ?? null;
  const declared = sections
    .filter((s) => s.array && s.header.startsWith(prefix))
    .map((s) => ({
      kind: s.header.slice(prefix.length),
      name: s.values.binding ?? s.values.name ?? null,
    }))
    .filter((b) => !NOT_BINDINGS.has(b.kind) && b.name);
  return { script, declared };
}

/**
 * Compare declared bindings with the deployed script's. Pure.
 * @param {Array<{kind: string, name: string}>} declared
 * @param {Array<{name: string, type: string}>} deployed  from the settings API
 * @returns {{ ok: boolean, missing: Array<{kind: string, name: string}>, present: string[] }}
 */
export function compareBindings(declared, deployed) {
  const names = new Set((deployed ?? []).map((b) => b?.name).filter(Boolean));
  const missing = declared.filter((b) => !names.has(b.name));
  const present = declared.filter((b) => names.has(b.name)).map((b) => b.name);
  return { ok: missing.length === 0 && declared.length > 0, missing, present };
}

async function fetchDeployed(script) {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !account) {
    throw new Error('CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required');
  }
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
    account
  )}/workers/scripts/${encodeURIComponent(script)}/settings`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  let body = null;
  try {
    body = await res.json();
  } catch {
    // fall through: reported as an unreadable answer below
  }
  if (!res.ok || !body?.success || !Array.isArray(body?.result?.bindings)) {
    // Status only: the body could echo request details.
    throw new Error(`could not read the deployed script's settings (HTTP ${res.status})`);
  }
  // Keep name and type only, so nothing else can reach a log by accident.
  return body.result.bindings.map((b) => ({ name: b.name, type: b.type }));
}

async function main(argv) {
  const envIdx = argv.indexOf('--env');
  const env = envIdx >= 0 ? argv[envIdx + 1] : null;
  const json = argv.includes('--json');
  if (!env) {
    console.error('usage: deployed-bindings.mjs --env <staging|production> [--json]');
    return 2;
  }
  const { script, declared } = declaredBindings(
    readFileSync(join(ROOT, WRANGLER_PATH), 'utf8'),
    env
  );
  if (!script) {
    console.error(`::error::no name under [env.${env}] in ${WRANGLER_PATH}`);
    return 1;
  }
  let deployed;
  try {
    deployed = await fetchDeployed(script);
  } catch (err) {
    console.error(`::error::${err.message}`);
    return 1;
  }
  const result = compareBindings(declared, deployed);
  if (json) {
    console.log(JSON.stringify({ env, script, ...result }, null, 2));
  } else {
    console.log(`Deployed bindings on ${script} (${env}), names only:`);
    for (const b of declared) {
      const mark = result.present.includes(b.name) ? 'ok     ' : 'MISSING';
      console.log(`  ${mark} ${b.name} (${b.kind})`);
    }
  }
  if (!result.ok) {
    const names = result.missing.map((b) => b.name).join(', ') || '(none declared)';
    console.error(`::error::declared but not on the deployed ${env} script: ${names}`);
    return 1;
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
