/* eslint-disable security/detect-non-literal-fs-filename -- reads the repo's own workflow and files this test writes to a temp folder */
/**
 * OSE-2360: the landing's own time budget, judged warm (scripts/ci/landing-warm-budget.mjs).
 *
 * Owner: the landing gets its own budget (2026-11-18); gate at a warm p90 of
 * 2500 ms or any warm read at 6000 ms, goal a warm p90 of 1500 ms (2026-12-11).
 *
 * Born red: injected slow samples (p90 at 2500, one read at 6000), a wrong status
 * and too few samples each fail the pure judge; a local server that delays the
 * landing turns the real script's exit code to 1; the workflow pin fails if the
 * step is removed, moved before the Pages run or made continue-on-error.
 */
const { readFileSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');
const yaml = require('js-yaml');

const ROOT = join(__dirname, '..', '..', '..');
const SCRIPT = join(ROOT, 'scripts/ci/landing-warm-budget.mjs');
const WF = join(ROOT, '.github', 'workflows', 'oursharedevents-ci.yml');

let m;
beforeAll(async () => {
  m = await import(SCRIPT);
});

const ok = (ms, path = '/') => ({ path, ms, status: 200, edge: false });
const many = (n, ms) => Array.from({ length: n }, () => ok(ms));

describe("the numbers are the owner's", () => {
  test('gate 2500 ms p90 and 6000 ms any, goal 1500 ms p90', () => {
    expect(m.GATE_P90_MS).toBe(2500);
    expect(m.GATE_ANY_MS).toBe(6000);
    expect(m.GOAL_P90_MS).toBe(1500);
    expect(m.ROUNDS * m.LANDING_PATHS.length).toBeGreaterThanOrEqual(m.MIN_SAMPLES);
    for (const p of m.LANDING_PATHS) expect(p.split('?')[0]).toBe('/');
  });

  test('the prefix matches the Bruno module, so first-minute times are found', () => {
    const lib = require(join(ROOT, 'bruno/ose-pages/lib/latency-budget.js'));
    expect(m.OBSERVED_PREFIX).toBe(lib.OBSERVED_PREFIX);
  });
});

describe('percentile (nearest rank)', () => {
  test('p90 of 1..20 is 18, p50 is 10, empty is null', () => {
    const xs = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(m.percentile(xs, 90)).toBe(18);
    expect(m.percentile(xs, 50)).toBe(10);
    expect(m.percentile([], 90)).toBeNull();
  });
});

describe('judgeWarm: the gate', () => {
  test('a fast landing passes with no warning', () => {
    const v = m.judgeWarm(many(20, 900));
    expect(v.verdict).toBe('pass');
    expect(v.warnings).toEqual([]);
    expect(v.stats).toMatchObject({ n: 20, p50: 900, p90: 900, max: 900 });
  });

  test('over the goal but under the gate passes with a warning', () => {
    const v = m.judgeWarm(many(20, 1600));
    expect(v.verdict).toBe('pass');
    expect(v.warnings.join()).toContain('over the 1500 ms goal');
  });

  test('injected: p90 at 2500 fails', () => {
    const v = m.judgeWarm([...many(17, 900), ...many(3, 2500)]);
    expect(v.stats.p90).toBe(2500);
    expect(v.verdict).toBe('fail');
    expect(v.errors.join()).toContain('p90 is 2500 ms');
  });

  test('p90 just under 2500 passes (two slow reads in twenty)', () => {
    const v = m.judgeWarm([...many(18, 900), ...many(2, 5900)]);
    expect(v.stats.p90).toBe(900);
    expect(v.verdict).toBe('pass');
  });

  test('injected: one read at 6000 fails, whatever the p90', () => {
    const v = m.judgeWarm([...many(19, 500), ok(6000, '/?zip=60453')]);
    expect(v.verdict).toBe('fail');
    expect(v.errors.join()).toContain('6000 ms on /?zip=60453');
  });

  test('a wrong status fails: the landing must answer', () => {
    const v = m.judgeWarm([...many(19, 500), { path: '/', ms: 30, status: 500, edge: false }]);
    expect(v.verdict).toBe('fail');
    expect(v.errors.join()).toContain('answered 500');
  });

  test('no answer at all fails', () => {
    const v = m.judgeWarm([...many(19, 500), { path: '/', ms: 15000, status: null, edge: false }]);
    expect(v.verdict).toBe('fail');
  });

  test('too few samples fails', () => {
    expect(m.judgeWarm(many(14, 500)).verdict).toBe('fail');
  });

  test('edge answers: named; enough left still judges', () => {
    const edge = { path: '/', ms: 50, status: 403, edge: true };
    const v = m.judgeWarm([...many(18, 500), edge, edge]);
    expect(v.verdict).toBe('pass');
    expect(v.warnings.join()).toContain('the edge answered 2 of 20');
  });

  test('edge answers that leave too few: NOT RUN, a warning, never a pass', () => {
    const edge = { path: '/', ms: 50, status: 403, edge: true };
    const v = m.judgeWarm([...many(10, 500), ...Array(10).fill(edge)]);
    expect(v.verdict).toBe('not-run');
    expect(v.warnings.join()).toContain('NOT RUN');
  });

  test('strict: any edge answer fails', () => {
    const edge = { path: '/', ms: 50, status: 403, edge: true };
    expect(m.judgeWarm([...many(19, 500), edge], { strict: true }).verdict).toBe('fail');
  });

  test('a slow read still fails even when the edge left too few', () => {
    const edge = { path: '/', ms: 50, status: 403, edge: true };
    const v = m.judgeWarm([...many(9, 500), ok(7000), ...Array(10).fill(edge)]);
    expect(v.verdict).toBe('fail');
  });
});

describe('first-minute times from the Pages report', () => {
  const xml = (names) =>
    `<?xml version="1.0"?>\n<testsuites><testsuite name="r">${names
      .map((n) => `<testcase name="${n}" status="pass" classname="a" time="0.1"/>`)
      .join('')}</testsuite></testsuites>`;

  test('reads every observed landing time and nothing else', () => {
    const x = xml([
      'Response time recorded, not gated here (actual: 1243ms; the warm pass judges it, OSE-2360)',
      'Response time recorded, not gated here (actual: 3784ms; the warm pass judges it, OSE-2360)',
      'Response time &lt; 3000ms (actual: 400ms)',
      'Returns 200',
    ]);
    expect(m.coldSamplesFromJunit(x)).toEqual([1243, 3784]);
  });

  test('recorded, warned at the old 3000 ms, never an error', () => {
    const s = m.summarizeCold([1000, 3000, 3100]);
    expect(s.stats).toMatchObject({ n: 3, max: 3100 });
    expect(s.warnings.join()).toContain('recorded, not gated');
    expect(m.summarizeCold([]).warnings.join()).toContain('no first-minute landing times');
  });
});

describe('runPass with an injected fetch', () => {
  const answer = (status) => ({
    status,
    headers: new Headers(),
    arrayBuffer: async () => new ArrayBuffer(0),
  });

  test('a control that never answers is not "fast": the pass says it never settled', async () => {
    const slept = [];
    const fetchImpl = async (url) => {
      if (url.endsWith('/public')) throw new Error('refused');
      return answer(200);
    };
    const r = await m.runPass('http://127.0.0.1:9', {
      env: {},
      fetchImpl,
      sleep: async (ms) => slept.push(ms),
    });
    expect(r.control).toMatchObject({
      before: null,
      after: null,
      settled: false,
      tries: m.READY_TRIES,
    });
    expect(slept).toHaveLength(m.READY_TRIES - 1);
    expect(r.samples).toHaveLength(m.ROUNDS * m.LANDING_PATHS.length);
  });

  test('a fast control settles at once, with no wait', async () => {
    const slept = [];
    const r = await m.runPass('http://127.0.0.1:9', {
      env: {},
      fetchImpl: async () => answer(301),
      sleep: async (ms) => slept.push(ms),
    });
    expect(r.control.settled).toBe(true);
    expect(slept).toEqual([]);
  });
});

describe('checkBase', () => {
  test('staging over https and local only', () => {
    expect(m.checkBase('https://stg.oursharedevents.com')).toBe('https://stg.oursharedevents.com');
    expect(m.checkBase('http://127.0.0.1:9')).toBe('http://127.0.0.1:9');
    expect(() => m.checkBase('https://example.com')).toThrow(/refusing host/);
    expect(() => m.checkBase('http://stg.oursharedevents.com')).toThrow(/https only/);
    expect(() => m.checkBase('nope')).toThrow(/not a URL/);
  });
});

// The real script, as the workflow runs it, against a local server.
describe('born red: the script against a local landing', () => {
  let server;
  let port;
  let dir;
  let landingDelay = 0;
  const seen = [];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'landing-warm-'));
    server = http.createServer((req, res) => {
      seen.push({ url: req.url, ci: req.headers['x-ocr-ci'] || null, method: req.method });
      const path = req.url.split('?')[0];
      if (path === '/public') {
        setTimeout(() => {
          res.writeHead(301, { Location: '/events' });
          res.end();
        }, 0);
        return;
      }
      // The injected slowness lands on three of the five landing forms: 12 of 20
      // warm samples, so the p90 is slow while the test stays short.
      const slowForm = /[?&](where|zip)=/.test(req.url);
      setTimeout(
        () => {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end('<!DOCTYPE html><html lang="en"></html>');
        },
        slowForm ? landingDelay : 0
      );
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
  });
  afterAll(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function run(extraEnv = {}) {
    const junit = join(dir, 'j.xml');
    writeFileSync(
      junit,
      '<testsuites><testsuite name="r"><testcase name="Response time recorded, not gated here (actual: 1500ms; the warm pass judges it, OSE-2360)"/></testsuite></testsuites>'
    );
    const out = join(dir, 'out.json');
    const summary = join(dir, 'summary.md');
    writeFileSync(summary, '');
    return new Promise((resolve) => {
      const p = spawn(
        process.execPath,
        [SCRIPT, '--base', `http://127.0.0.1:${port}`, '--junit', junit, '--out', out],
        {
          env: {
            PATH: process.env.PATH,
            GITHUB_STEP_SUMMARY: summary,
            OCR_CI_EDGE_TOKEN: 'tok',
            ...extraEnv,
          },
        }
      );
      let stdout = '';
      p.stdout.on('data', (d) => (stdout += d));
      p.on('close', (code) =>
        resolve({
          code,
          stdout,
          report: JSON.parse(readFileSync(out, 'utf8')),
          summary: readFileSync(summary, 'utf8'),
        })
      );
    });
  }

  test('a fast landing exits 0, reads only with GET, sends the edge header, writes the report', async () => {
    landingDelay = 0;
    seen.length = 0;
    const r = await run();
    expect(r.code).toBe(0);
    expect(r.report.verdict).toBe('pass');
    expect(r.report.warm.n).toBe(20);
    expect(r.report.cold).toMatchObject({ n: 1, max: 1500 });
    expect(r.summary).toContain('Warm landing (gated) | 20');
    expect(seen.every((s) => s.method === 'GET' && s.ci === 'tok')).toBe(true);
    expect(seen.some((s) => s.url === '/public')).toBe(true);
  }, 30000);

  test('injected: three landing forms slowed past 2500 ms: exit 1', async () => {
    landingDelay = 2600;
    const r = await run();
    landingDelay = 0;
    expect(r.code).toBe(1);
    expect(r.report.verdict).toBe('fail');
    expect(r.stdout).toContain('::error title=Landing time (OSE-2360)::warm landing p90 is');
  }, 120000);
});

describe('workflow pin', () => {
  const wf = yaml.load(readFileSync(WF, 'utf8'));
  const job = wf.jobs['contract-staging-sub'];
  const names = job.steps.map((s) => s.name);
  const i = names.indexOf('Landing time, warm (OSE-2360)');
  const step = job.steps[i];

  test('the step exists in T2, runs for pages, and is a gate', () => {
    expect(i).toBeGreaterThan(-1);
    expect(step.if).toBe("matrix.section == 'pages'");
    expect(step['continue-on-error']).toBeUndefined();
    expect(step.run).toContain('node scripts/ci/landing-warm-budget.mjs');
    expect(step.run).toContain('--out .test-results/landing-timing.json');
  });

  test('it runs after the Pages run and before the report is scanned and uploaded', () => {
    expect(i).toBeGreaterThan(names.indexOf('Bruno contract section'));
    expect(i).toBeLessThan(names.indexOf('Scan artifacts for credentials'));
    expect(i).toBeLessThan(names.indexOf('Upload artifacts'));
  });
});
