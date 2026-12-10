#!/usr/bin/env node
// The stg edge rule that lets the front-end checker's public reads through.
//
// The Maintenance front-end checker reads event, register, map and language pages on stg
// and gets a managed challenge (cf-mitigated: challenge, HTTP 403) before the Worker
// answers. This script writes ONE skip rule, owned by its `ref`, with its own header
// (X-OCR-Checker) and its own secret, never the CI header or the CI token. Narrow on purpose:
//   - stg host only, GET and HEAD only (no POST: a form check is a separate ask);
//   - only the public read paths below; language prefixes cover only the pages the router
//     serves under a prefix (events, map, landing), never /<lang>/admin or /<lang>/api/;
//   - any path with a dot-dot or an encoded dot or slash is never skipped;
//   - the skip set is DEFAULT_SKIP: the bot-fight phase and the challenge products. It
//     never skips managed rules or rate limiting, so the rate-limit tests still bite.
//
// Usage (secrets from the environment only, never an argument, never printed):
//   CLOUDFLARE_API_TOKEN=... OCR_CHECKER_EDGE_TOKEN=... node scripts/ci/cf-waf-stg-checker-skip.mjs
//   ... --apply            writes the rule (dry run without it)
//   CLOUDFLARE_API_TOKEN=... node scripts/ci/cf-waf-stg-checker-skip.mjs --remove --apply   # revoke
// The owner runs it in their own terminal (AGENTS.md: Human approval). Rotate the token every
// 90 days (calendar entry); deleting the rule revokes it at once.
//
// The checker may only use synthetic fixture codes on /s/, /c/ and /r/ (a scan route can count
// a scan), and its traffic must not enter any report: it sends the header only to the exact
// host STG_HOST, and a fixture event is excluded from reports by its synthetic id.

import { fileURLToPath } from 'node:url';

export const RULE_REF = 'ose-stg-checker-skip';
export const HEADER = 'x-ocr-checker';
export const STG_HOST = 'stg.oursharedevents.com';
export const ZONE_NAME = 'oursharedevents.com';
export const PHASE = 'http_request_firewall_custom';
export const METHODS = ['GET', 'HEAD'];

/** Non-default languages the router serves under a prefix (lib/i18n/languages.ts, en is unprefixed). */
export const LANG_PREFIXES = [
  'es',
  'zh-hans',
  'zh-hant',
  'hi',
  'ar',
  'pt',
  'bn',
  'ru',
  'ja',
  'fr',
  'de',
  'ur',
  'id',
  'ko',
  'vi',
  'tr',
  'it',
  'tl',
  'pl',
  'uk',
  'fa',
];

/** Whole-path matches, and prefix matches. Language pages: landing, /map and /events/ only. */
export const EXACT_PATHS = [
  '/map',
  ...LANG_PREFIXES.flatMap((l) => [`/${l}`, `/${l}/`, `/${l}/map`, `/${l}/events`]),
];
export const PATH_PREFIXES = [
  '/events/',
  '/r/',
  '/c/',
  '/s/',
  ...LANG_PREFIXES.map((l) => `/${l}/events/`),
];

export const DEFAULT_SKIP = {
  ruleset: 'current',
  phases: ['http_request_sbfm'],
  products: ['bic', 'hot', 'securityLevel', 'uaBlock', 'zoneLockdown'],
};

const TOKEN_RE = /^[A-Za-z0-9._~+/=-]{16,}$/;

/** True when a request path is one this rule would skip the challenge for. */
export function pathCovered(path) {
  const p = String(path).split('?')[0];
  if (/\.\.|%2e|%2f|%5c|\/\//i.test(p)) return false;
  return EXACT_PATHS.includes(p) || PATH_PREFIXES.some((pre) => p.startsWith(pre));
}

export function pathClause() {
  const exact = `http.request.uri.path in {${EXACT_PATHS.map((p) => `"${p}"`).join(' ')}}`;
  const prefixes = PATH_PREFIXES.map((p) => `starts_with(http.request.uri.path, "${p}")`);
  const lower = 'lower(http.request.uri.path)';
  const traps =
    `http.request.uri.path contains ".." or http.request.uri.path contains "//" or ` +
    `${lower} contains "%2e" or ${lower} contains "%2f" or ${lower} contains "%5c"`;
  return `(${[exact, ...prefixes].join(' or ')}) and not (${traps})`;
}

export function expressionFor(token) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) {
    throw new Error(
      'OCR_CHECKER_EDGE_TOKEN must be at least 16 characters of A-Z a-z 0-9 . _ ~ + / = -'
    );
  }
  return (
    `(http.host eq "${STG_HOST}") and ` +
    `(http.request.method in {${METHODS.map((m) => `"${m}"`).join(' ')}}) and ` +
    `any(http.request.headers["${HEADER}"][*] eq "${token}") and ` +
    pathClause()
  );
}

export function buildRule(token) {
  return {
    ref: RULE_REF,
    description:
      'stg front-end checker reads (X-OCR-Checker) skip the challenge on its public read paths',
    expression: expressionFor(token),
    action: 'skip',
    action_parameters: { ...DEFAULT_SKIP },
    logging: { enabled: true },
    enabled: true,
  };
}

/**
 * Probe cases for the live edge probe and the unit test (born red). `challenged` is what a
 * correct rule produces: the challenge still stands unless header, host, method and path all fit.
 */
export function probeCases() {
  const covered = [
    '/map',
    '/es/map',
    '/events/test-event-upcoming/register',
    '/es/events/x',
    '/r/FIXTURE',
  ];
  const trapped = [
    '/es/admin',
    '/es/api/v2/events',
    '/admin',
    '/api/v2/events',
    '/events/../admin',
    '/events/%2e%2e/admin',
    '/events/%2E%2E/admin',
    '/events/..%2fadmin',
    '/r//admin',
    '/events/x;/../admin',
    '/Events/x',
  ];
  return [
    ...covered.map((path) => ({ path, method: 'GET', header: 'right', challenged: false })),
    ...covered.map((path) => ({ path, method: 'GET', header: 'none', challenged: true })),
    ...covered.map((path) => ({ path, method: 'GET', header: 'wrong', challenged: true })),
    ...covered.map((path) => ({ path, method: 'POST', header: 'right', challenged: true })),
    ...trapped.map((path) => ({ path, method: 'GET', header: 'right', challenged: true })),
  ];
}

/** Every line printed passes here: neither secret ever reaches the terminal. */
export function redactor(...secrets) {
  const live = secrets.filter((s) => typeof s === 'string' && s.length >= 4);
  return (line) => live.reduce((s, x) => s.split(x).join('<redacted>'), String(line));
}

/** Other rules as they may be printed: never an expression or description (it may hold a token). */
export function describeRule(rule) {
  return {
    id: rule.id ?? null,
    ref: rule.ref ?? null,
    action: rule.action,
    enabled: rule.enabled !== false,
  };
}

async function cf(fetchFn, token, path, init = {}) {
  const res = await fetchFn(`https://api.cloudflare.com/client/v4${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

function trustedRuleset(r) {
  return (
    r.status === 200 &&
    r.body?.success === true &&
    typeof r.body.result?.id === 'string' &&
    Array.isArray(r.body.result?.rules)
  );
}

/** Every other rule is still there, unchanged in id and order, and ours is first (or gone). */
export function othersKept(before, after, { removed = false } = {}) {
  const ids = (rules) => rules.filter((r) => r.ref !== RULE_REF).map((r) => r.id);
  const same = JSON.stringify(ids(before)) === JSON.stringify(ids(after));
  const oursFirst = after[0]?.ref === RULE_REF;
  const oursGone = !after.some((r) => r.ref === RULE_REF);
  return same && (removed ? oursGone : oursFirst);
}

export async function run({ argv, env, fetchFn, log = console.log, err = console.error }) {
  const args = argv ?? [];
  const apply = args.includes('--apply');
  const remove = args.includes('--remove');
  const hostIdx = args.indexOf('--host');
  const host = hostIdx >= 0 ? args[hostIdx + 1] : STG_HOST;
  const token = env.CLOUDFLARE_API_TOKEN;
  const checkerToken = env.OCR_CHECKER_EDGE_TOKEN;
  const clean = redactor(token, checkerToken);
  const out = (s) => log(clean(s));
  const fail = (s) => err(clean(s));

  if (host !== STG_HOST) {
    fail(`This rule is for ${STG_HOST} only; refusing ${host || '(none)'}.`);
    return 2;
  }
  if (!token) {
    fail('Need CLOUDFLARE_API_TOKEN in the environment.');
    return 2;
  }
  if (!remove) {
    try {
      expressionFor(checkerToken);
    } catch (e) {
      fail(
        checkerToken
          ? e.message
          : 'Need OCR_CHECKER_EDGE_TOKEN in the environment (the value the checker sends).'
      );
      return 2;
    }
  }

  try {
    const z = await cf(fetchFn, token, `/zones?name=${encodeURIComponent(ZONE_NAME)}`);
    const zone = z.body?.success === true ? z.body.result?.[0] : null;
    if (!zone?.id) {
      fail(`No zone found for ${ZONE_NAME} (HTTP ${z.status}; token scope or name wrong).`);
      return 1;
    }
    const entry = await cf(fetchFn, token, `/zones/${zone.id}/rulesets/phases/${PHASE}/entrypoint`);
    if (!trustedRuleset(entry)) {
      fail(`Could not read the ${PHASE} rules (HTTP ${entry.status}). Nothing written.`);
      return 1;
    }
    const rulesetId = entry.body.result.id;
    const before = entry.body.result.rules;
    const ours = before.find((r) => r.ref === RULE_REF);

    out(`Zone ${zone.name}: ${before.length} custom rule(s) now.`);
    for (const r of before) out(`  ${JSON.stringify(describeRule(r))}`);

    const base = `/zones/${zone.id}/rulesets/${rulesetId}/rules`;
    let call;
    if (remove) {
      if (!ours) {
        out(`${RULE_REF} is not there. Nothing to remove.`);
        return 0;
      }
      out(`Removing ${RULE_REF}; ${before.length - 1} rule(s) stay as they are.`);
      call = { path: `${base}/${ours.id}`, init: { method: 'DELETE' } };
    } else {
      const rule = { ...buildRule(checkerToken), position: { index: 1 } };
      out(`${ours ? 'Updating' : 'Adding'} ${RULE_REF} as the first rule:`);
      out(JSON.stringify(rule, null, 2));
      call = ours
        ? { path: `${base}/${ours.id}`, init: { method: 'PATCH', body: JSON.stringify(rule) } }
        : { path: base, init: { method: 'POST', body: JSON.stringify(rule) } };
    }

    if (!apply) {
      out('Dry run. Nothing written. Re-run with --apply to write.');
      return 0;
    }
    const res = await cf(fetchFn, token, call.path, call.init);
    if (!trustedRuleset(res)) {
      fail(`Write failed (HTTP ${res.status}): ${JSON.stringify(res.body?.errors ?? [])}`);
      return 1;
    }
    if (!othersKept(before, res.body.result.rules, { removed: remove })) {
      fail('Written, but the rules read back are not as expected; check the dashboard now.');
      return 1;
    }
    out(
      remove
        ? 'Removed.'
        : 'Applied. Run the probe cases (probeCases) against stg before relying on it.'
    );
    return 0;
  } catch {
    fail('The Cloudflare API call failed before an answer came back. Check the token value.');
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run({ argv: process.argv.slice(2), env: process.env, fetchFn: fetch }).then((code) =>
    process.exit(code)
  );
}
