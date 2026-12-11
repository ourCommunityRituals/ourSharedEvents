// The landing's own time budget, judged warm (OSE-2360).
//
// Owner decisions: the landing gets its own response-time budget, set with
// performance as the aim (2026-11-18); these numbers (2026-12-11):
//
//   GATE  (fails the job)  warm landing p90 at or over 2500 ms,
//                          or any warm landing request at or over 6000 ms
//   GOAL  (warning only)   warm landing p90 at or under 1500 ms. It tightens
//                          when the landing beats it for a sustained stretch;
//                          loosening it, or the gate, is a reviewed change.
//
// Why warm. OSE-2094 found that 268 of 270 landing timings in T2 Pages were taken
// in the minute after T1 deployed. That minute measures the platform starting up,
// not the landing: on a slow minute every request on staging slows, redirects
// that read nothing included. So the Pages collection now records the landing's
// first-minute times without gating them (bruno/*/lib/latency-budget.js,
// `observe`), and this step reads the landing again once the Pages run is over:
//
//   1. Readiness: time a control (a redirect that reads nothing) until its median
//      is under CONTROL_READY_MS, at most READY_TRIES times, READY_WAIT_MS apart.
//      A pass that never settles still runs, and says so.
//   2. Warm-up: WARMUP_READS reads of `/`, not judged.
//   3. Warm pass: ROUNDS rounds over LANDING_PATHS, one request at a time.
//   4. Control again, so a slow staging shows as slow staging next to the result.
//
// A sample counts only when the Worker answered 200. The edge's own challenge
// (cf-mitigated) is not a timing of the landing: with PAGES_EDGE_STRICT=1 it
// fails; otherwise it is named, and when it leaves fewer than MIN_SAMPLES the gate
// is NOT RUN (a warning, never a quiet pass). Any other status fails: the landing must answer.
//
// The first-minute times are read back from the Pages JUnit report (tests named
// with OBSERVED_PREFIX) and reported next to the warm ones, with a warning when
// their p90 is at or over the old shared budget (3000 ms). They never fail the job.
//
// Output: a table in $GITHUB_STEP_SUMMARY, ::warning:: / ::error:: lines, and the
// numbers as JSON (--out) for the uploaded report, so runs can be trended.
//
//   node scripts/ci/landing-warm-budget.mjs --junit .test-results/bru-pages-junit.xml \
//     --out .test-results/landing-timing.json [--base https://stg.oursharedevents.com]
//
// Reads only (GET), at about 30 requests a run: far under the landing's
// 600-a-minute page limit (lib/public-read-limit.ts PUBLIC_PAGE_MAX).
// tests/unit/ci/landing-warm-budget.test.js holds the rules, born red.

import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { edgeChallenged, edgeHeaders } from './edge-read.mjs';

export const GATE_P90_MS = 2500;
export const GATE_ANY_MS = 6000;
export const GOAL_P90_MS = 1500;
export const OLD_SHARED_BUDGET_MS = 3000;
export const ROUNDS = 4;
export const LANDING_PATHS = [
  '/',
  '/?area=872664570ffffff',
  '/?where=Chicago',
  '/?where=Oak%20Lawn',
  '/?zip=60453',
];
export const MIN_SAMPLES = 15;
export const CONTROL_PATH = '/public';
export const CONTROL_READS = 5;
export const CONTROL_READY_MS = 500;
export const READY_TRIES = 3;
export const READY_WAIT_MS = 15000;
export const WARMUP_READS = 3;
export const REQUEST_TIMEOUT_MS = 15000;
/** Must equal OBSERVED_PREFIX in bruno/ose-pages/lib/latency-budget.js (the test checks). */
export const OBSERVED_PREFIX = 'Response time recorded, not gated here';
const ALLOWED_HOSTS = ['stg.oursharedevents.com', 'localhost', '127.0.0.1'];

/** Nearest-rank percentile of a list of numbers; null for an empty list. */
export function percentile(values, p) {
  const xs = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const rank = Math.ceil((p / 100) * xs.length);
  return xs[Math.min(Math.max(rank, 1), xs.length) - 1];
}

/**
 * The pure verdict on one warm pass.
 *   samples: [{ path, ms, status, edge }]
 *   strict:  PAGES_EDGE_STRICT=1
 * returns { verdict: 'pass' | 'fail' | 'not-run', errors[], warnings[], stats }
 */
export function judgeWarm(samples, { strict = false } = {}) {
  const errors = [];
  const warnings = [];
  const edge = samples.filter((s) => s.edge);
  const usable = samples.filter((s) => !s.edge && s.status === 200);
  const wrong = samples.filter((s) => !s.edge && s.status !== 200);
  const ms = usable.map((s) => s.ms);
  const stats = {
    n: usable.length,
    p50: percentile(ms, 50),
    p90: percentile(ms, 90),
    max: ms.length ? Math.max(...ms) : null,
    edge: edge.length,
    wrongStatus: wrong.length,
  };
  for (const s of wrong) {
    errors.push(`the landing answered ${s.status ?? 'nothing'} on ${s.path} (expected 200)`);
  }
  if (edge.length > 0) {
    const line = `the edge answered ${edge.length} of ${samples.length} warm landing reads (cf-mitigated), not the Worker`;
    if (strict) errors.push(line);
    else warnings.push(line);
  }
  for (const s of usable) {
    if (s.ms >= GATE_ANY_MS) {
      errors.push(
        `a warm landing read took ${s.ms} ms on ${s.path} (at or over ${GATE_ANY_MS} ms)`
      );
    }
  }
  if (usable.length < MIN_SAMPLES) {
    const line = `only ${usable.length} usable warm landing samples (needs ${MIN_SAMPLES})`;
    if (errors.length === 0 && !strict && edge.length > 0) {
      warnings.push(`NOT RUN: ${line}; the edge answered the rest`);
      return { verdict: 'not-run', errors, warnings, stats };
    }
    errors.push(line);
  } else if (stats.p90 >= GATE_P90_MS) {
    errors.push(`warm landing p90 is ${stats.p90} ms (at or over ${GATE_P90_MS} ms)`);
  }
  if (errors.length === 0 && stats.p90 !== null && stats.p90 > GOAL_P90_MS) {
    warnings.push(`warm landing p90 is ${stats.p90} ms, over the ${GOAL_P90_MS} ms goal`);
  }
  return { verdict: errors.length ? 'fail' : 'pass', errors, warnings, stats };
}

/** First-minute landing times the Pages run recorded, read from its JUnit report. */
export function coldSamplesFromJunit(xml) {
  const out = [];
  const esc = OBSERVED_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // eslint-disable-next-line security/detect-non-literal-regexp -- built from a constant
  const re = new RegExp(`<testcase\\b[^>]*\\bname="${esc} \\(actual: (\\d+)ms`, 'g');
  let m;
  while ((m = re.exec(xml)) !== null) out.push(Number(m[1]));
  return out;
}

export function summarizeCold(values) {
  const stats = {
    n: values.length,
    p50: percentile(values, 50),
    p90: percentile(values, 90),
    max: values.length ? Math.max(...values) : null,
  };
  const warnings = [];
  if (stats.n === 0) {
    warnings.push('no first-minute landing times found in the Pages report');
  } else if (stats.p90 >= OLD_SHARED_BUDGET_MS) {
    warnings.push(
      `first-minute landing p90 is ${stats.p90} ms (at or over ${OLD_SHARED_BUDGET_MS} ms); recorded, not gated`
    );
  }
  return { stats, warnings };
}

/** A base URL this step may read: https staging, or a local server. */
export function checkBase(base) {
  let u;
  try {
    u = new URL(base);
  } catch {
    throw new Error(`not a URL: ${base}`);
  }
  if (!ALLOWED_HOSTS.includes(u.hostname)) throw new Error(`refusing host ${u.hostname}`);
  if (u.hostname === 'stg.oursharedevents.com' && u.protocol !== 'https:') {
    throw new Error('staging is read over https only');
  }
  return u.origin;
}

async function timedGet(origin, path, headers, fetchImpl) {
  const started = performance.now();
  try {
    const res = await fetchImpl(origin + path, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    await res.arrayBuffer();
    const ms = Math.round(performance.now() - started);
    const h = Object.fromEntries(res.headers.entries());
    return { path, ms, status: res.status, edge: edgeChallenged(res.status, h) };
  } catch {
    return { path, ms: Math.round(performance.now() - started), status: null, edge: false };
  }
}

const median = (xs) => percentile(xs, 50);

/** Runs the whole pass against `origin`. `sleep` and `fetchImpl` are injectable for tests. */
export async function runPass(
  origin,
  {
    env = process.env,
    fetchImpl = fetch,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    readyWaitMs = READY_WAIT_MS,
  } = {}
) {
  const headers = { ...edgeHeaders(env), Accept: 'text/html' };
  if (env.PAGES_EDGE_STRICT === '1') {
    headers['User-Agent'] =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  }
  const control = async () => {
    const xs = [];
    for (let i = 0; i < CONTROL_READS; i++) {
      const r = await timedGet(origin, CONTROL_PATH, headers, fetchImpl);
      // Only an answer is a timing of staging; a failed connection is not a fast one.
      if (r.status !== null) xs.push(r.ms);
    }
    return median(xs);
  };
  let ready = null;
  let settled = false;
  let tries = 0;
  for (; tries < READY_TRIES; tries++) {
    ready = await control();
    if (ready !== null && ready < CONTROL_READY_MS) {
      settled = true;
      break;
    }
    if (tries < READY_TRIES - 1) await sleep(readyWaitMs);
  }
  for (let i = 0; i < WARMUP_READS; i++) await timedGet(origin, '/', headers, fetchImpl);
  const samples = [];
  for (let r = 0; r < ROUNDS; r++) {
    for (const p of LANDING_PATHS) samples.push(await timedGet(origin, p, headers, fetchImpl));
  }
  const after = await control();
  return {
    samples,
    control: { before: ready, after, settled, tries: Math.min(tries + 1, READY_TRIES) },
  };
}

function table(warm, cold, control) {
  const f = (v) => (v === null || v === undefined ? '-' : `${v}`);
  return [
    '## Landing time (OSE-2360)',
    '',
    `Gate: warm p90 under ${GATE_P90_MS} ms and no warm read at ${GATE_ANY_MS} ms. Goal: warm p90 at or under ${GOAL_P90_MS} ms.`,
    '',
    '| | n | p50 ms | p90 ms | max ms |',
    '| -- | -- | -- | -- | -- |',
    `| Warm landing (gated) | ${warm.n} | ${f(warm.p50)} | ${f(warm.p90)} | ${f(warm.max)} |`,
    `| First minute, from the Pages run (recorded) | ${cold.n} | ${f(cold.p50)} | ${f(cold.p90)} | ${f(cold.max)} |`,
    '',
    `Control (${CONTROL_PATH}, a redirect that reads nothing), median: ${f(control.before)} ms before, ${f(control.after)} ms after${control.settled ? '' : ` (never under ${CONTROL_READY_MS} ms in ${control.tries} tries)`}.`,
    '',
  ].join('\n');
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i === -1 ? null : (argv[i + 1] ?? null);
}

export async function main(argv = process.argv.slice(2), env = process.env, deps = {}) {
  const origin = checkBase(arg(argv, '--base') || 'https://stg.oursharedevents.com');
  const junit = arg(argv, '--junit');
  const out = arg(argv, '--out');
  const cold = summarizeCold(
    junit && existsSync(junit) ? coldSamplesFromJunit(readFileSync(junit, 'utf8')) : []
  );
  const pass = await runPass(origin, { env, ...deps });
  const strict = env.PAGES_EDGE_STRICT === '1';
  const warm = judgeWarm(pass.samples, { strict });
  if (!pass.control.settled) {
    warm.warnings.push(
      `the control never settled under ${CONTROL_READY_MS} ms: staging was slow during the warm pass`
    );
  }
  const warnings = [...warm.warnings, ...cold.warnings];
  for (const w of warnings) console.log(`::warning title=Landing time (OSE-2360)::${w}`);
  for (const e of warm.errors) console.log(`::error title=Landing time (OSE-2360)::${e}`);
  const report = {
    story: 'OSE-2360',
    at: new Date().toISOString(),
    gate: { p90: GATE_P90_MS, any: GATE_ANY_MS },
    goal: { p90: GOAL_P90_MS },
    verdict: warm.verdict,
    warm: warm.stats,
    cold: cold.stats,
    control: pass.control,
    samples: pass.samples,
    errors: warm.errors,
    warnings,
  };
  if (out) writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
  const md = table(warm.stats, cold.stats, pass.control);
  console.log(md);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, md + '\n');
  console.log(`verdict: ${warm.verdict}`);
  return warm.verdict === 'fail' ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.log(
        `::error title=Landing time (OSE-2360)::${e && e.message ? e.message : 'failed'}`
      );
      process.exit(1);
    }
  );
}
