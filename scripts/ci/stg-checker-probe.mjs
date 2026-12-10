#!/usr/bin/env node
// Live probe for the stg checker skip rule (cf-waf-stg-checker-skip.mjs probeCases).
// Sends each case to stg and reports PASS or FAIL per case, nothing else: never the token,
// never a response body, never a header value. Reads only the status and the cf-mitigated header.
//
//   OCR_CHECKER_EDGE_TOKEN=... node scripts/ci/stg-checker-probe.mjs
//
// The header is sent only to the exact host STG_HOST, with redirects not followed, so it can
// never reach another host.

import { fileURLToPath } from 'node:url';
import { HEADER, STG_HOST, probeCases } from './cf-waf-stg-checker-skip.mjs';

/** What a challenged answer looks like: the edge says so in cf-mitigated, or answers 403. */
export function isChallenged(status, mitigated) {
  return /challenge/i.test(mitigated ?? '') || status === 403;
}

export async function probe({ env, fetchFn, log = console.log }) {
  const token = env.OCR_CHECKER_EDGE_TOKEN;
  if (!token) {
    log('Need OCR_CHECKER_EDGE_TOKEN in the environment.');
    return 2;
  }
  // The checker reads the same secret under another name (OCR_CHECKER_TOKEN). If both are set
  // and differ, stop: the rule would be applied with one value and the checker would send another.
  if (env.OCR_CHECKER_TOKEN !== undefined && env.OCR_CHECKER_TOKEN !== token) {
    log('FAIL OCR_CHECKER_TOKEN and OCR_CHECKER_EDGE_TOKEN differ; set both from one value.');
    return 1;
  }
  let failed = 0;
  for (const c of probeCases()) {
    const headers = {};
    if (c.header === 'right') headers[HEADER] = token;
    if (c.header === 'wrong') headers[HEADER] = `wrong-${token.slice(0, 4)}-not-the-token`;
    let line;
    // fetch normalizes dot segments before sending, so a raw dot-dot path never reaches the edge
    // as written: report it as skipped instead of probing a different path.
    if (new URL(`https://${STG_HOST}${c.path}`).pathname !== c.path) {
      log(
        `SKIP ${c.method} ${c.path} header=${c.header} (the client rewrites this path; covered by the unit test)`
      );
      continue;
    }
    try {
      const res = await fetchFn(`https://${STG_HOST}${c.path}`, {
        method: c.method,
        headers,
        redirect: 'manual',
      });
      const challenged = isChallenged(res.status, res.headers?.get?.('cf-mitigated'));
      const ok = challenged === c.challenged;
      if (!ok) failed += 1;
      line = `${ok ? 'PASS' : 'FAIL'} ${c.method} ${c.path} header=${c.header} expect=${c.challenged ? 'challenge' : 'through'} got=${challenged ? 'challenge' : 'through'}`;
    } catch {
      failed += 1;
      line = `FAIL ${c.method} ${c.path} header=${c.header} (no answer)`;
    }
    log(line);
  }
  log(failed === 0 ? 'All cases pass.' : `${failed} case(s) FAILED.`);
  return failed === 0 ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  probe({ env: process.env, fetchFn: fetch }).then((code) => process.exit(code));
}
