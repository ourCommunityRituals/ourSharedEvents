/**
 * One staging chain at a time (T1 Deploy → T2 Contract → T3 Smoke → T4 Functional).
 *
 * stg has one worker and one D1. On 2026-11-14 three dispatches went red only at the
 * T4 deploy-freshness preflight because another run's T1 deployed over their build
 * mid-chain (runs 43550717549, 43550998525, 43552994911; the later deploys were
 * 43550998525, 43551219281 and 43553148041). Their T2 and T3 had already passed against
 * a build that was not theirs. A per-job lock cannot fix that: T1 would release it
 * before T2 starts. So the whole run of any event that touches stg joins one
 * workflow-level group, waits its turn in a FIFO queue (`queue: max`) and is never
 * cancelled by the next one.
 *
 * The test evaluates the workflow's own expressions for each trigger, so a new way to
 * deploy stg (a new branch of the T1 `if:`) that skips the lock goes red here.
 */
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const yaml = require('js-yaml');

const ci = yaml.load(
  readFileSync(
    join(__dirname, '..', '..', '.github', 'workflows', 'oursharedevents-ci.yml'),
    'utf8'
  )
);
const LOCK = 'ose-staging-chain';

/**
 * Evaluate a GitHub expression for one trigger. The workflow uses only
 * ==, !=, &&, ||, !, string literals, startsWith() and format(), whose
 * JavaScript readings match GitHub's for these values.
 */
// `needs` defaults to a run where no newer main push is waiting (supersede says '').
const NOT_SUPERSEDED = { supersede: { outputs: { superseded: '' } } };
function evaluateBody(body, github, needs = NOT_SUPERSEDED) {
  const startsWith = (s, p) => String(s ?? '').startsWith(String(p));
  const format = (f, ...a) => f.replace(/\{(\d+)\}/g, (_, i) => String(a[Number(i)]));
  return new Function('github', 'needs', 'startsWith', 'format', `return (${body});`)(
    github,
    needs,
    startsWith,
    format
  );
}

// A value that is one `${{ }}` keeps its type; text with `${{ }}` inside is interpolated;
// a bare `if:` condition is an expression without the braces.
function evaluate(value, github, needs) {
  const text = String(value).trim();
  const whole = text.match(/^\$\{\{([\s\S]*)\}\}$/);
  if (whole && !whole[1].includes('${{')) return evaluateBody(whole[1], github, needs);
  if (!text.includes('${{')) return evaluateBody(text, github, needs);
  return text.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, body) =>
    String(evaluateBody(body, github, needs))
  );
}

const REPO = 'ourCommunityRituals/ourSharedEvents';
function ctx({ event, ref = 'refs/heads/main', headRef = '', pr, headRepo = REPO, inputs = {} }) {
  return {
    event_name: event,
    ref,
    repository: REPO,
    head_ref: headRef,
    event: {
      pull_request: pr ? { number: pr, head: { repo: { full_name: headRepo } } } : {},
      inputs,
    },
  };
}

const TRIGGERS = {
  'push to main': ctx({ event: 'push' }),
  'release tag': ctx({ event: 'push', ref: 'refs/tags/v1.2.3' }),
  'nightly schedule': ctx({ event: 'schedule' }),
  'dispatch deploy_staging on branch A': ctx({
    event: 'workflow_dispatch',
    ref: 'refs/heads/role-state-event-create-status',
    inputs: { deploy_staging: 'true', run_functional: 'false', deploy_production: '' },
  }),
  'dispatch deploy_staging on branch B': ctx({
    event: 'workflow_dispatch',
    ref: 'refs/heads/registration-kept-until-event',
    inputs: { deploy_staging: 'true', run_functional: 'false', deploy_production: '' },
  }),
  'dispatch run_functional only': ctx({
    event: 'workflow_dispatch',
    ref: 'refs/heads/some-branch',
    inputs: { deploy_staging: 'false', run_functional: 'true', deploy_production: '' },
  }),
  'dispatch production': ctx({
    event: 'workflow_dispatch',
    inputs: { deploy_staging: 'false', run_functional: 'false', deploy_production: 'PRODUCTION' },
  }),
  'full-pipeline PR': ctx({
    event: 'pull_request',
    ref: 'refs/pull/7/merge',
    headRef: 'full-pipeline/try',
    pr: 7,
  }),
  // Only a branch of this repository opts in to the full pipeline; any other head is a plain PR.
  'fork PR on a full-pipeline branch': ctx({
    event: 'pull_request',
    ref: 'refs/pull/8/merge',
    headRef: 'full-pipeline/try',
    pr: 8,
    headRepo: 'someone/ourSharedEvents',
  }),
  'plain dispatch': ctx({
    event: 'workflow_dispatch',
    ref: 'refs/heads/some-branch',
    inputs: { deploy_staging: 'false', run_functional: 'false', deploy_production: '' },
  }),
  'PR 11': ctx({ event: 'pull_request', ref: 'refs/pull/11/merge', headRef: 'feature-x', pr: 11 }),
  'PR 12': ctx({ event: 'pull_request', ref: 'refs/pull/12/merge', headRef: 'feature-y', pr: 12 }),
};

// A trigger touches stg when T1 deploys it, or when T2–T4 read it without a deploy
// (the nightly runs T2/T3 against the standing build; run_functional runs T4).
const touchesStaging = (g) =>
  Boolean(evaluate(ci.jobs['deploy-staging'].if, g)) ||
  g.event_name === 'schedule' ||
  (g.event_name === 'workflow_dispatch' && g.event.inputs.run_functional === 'true');

const conc = ci.concurrency;
const groupFor = (g) => evaluate(conc.group, g);
const cancelFor = (g) => evaluate(String(conc['cancel-in-progress']), g);
const queueFor = (g) => {
  const q = String(conc.queue ?? 'single');
  return q.includes('${{') ? evaluate(q, g) : q;
};

describe('one staging chain at a time', () => {
  test.each(Object.keys(TRIGGERS).filter((k) => touchesStaging(TRIGGERS[k])))(
    '%s takes the staging lock, queues in order and is never cancelled by the next run',
    (name) => {
      const g = TRIGGERS[name];
      expect(groupFor(g)).toBe(LOCK);
      expect(cancelFor(g)).toBe(false);
      // queue: single (the default) keeps one waiting run; a third arrival cancels it.
      expect(queueFor(g)).toBe('max');
    }
  );

  test.each(Object.keys(TRIGGERS))(
    '%s: GitHub accepts the run (never queue max with cancel)',
    (name) => {
      // GitHub refuses a run whose concurrency resolves to queue: max with
      // cancel-in-progress: true ("workflow file issue"; PR #1234's first run, 43571814615).
      const g = TRIGGERS[name];
      expect(['single', 'max']).toContain(queueFor(g));
      expect(queueFor(g) === 'max' && cancelFor(g) === true).toBe(false);
    }
  );

  test('two branches dispatched to staging wait for each other', () => {
    const a = groupFor(TRIGGERS['dispatch deploy_staging on branch A']);
    const b = groupFor(TRIGGERS['dispatch deploy_staging on branch B']);
    expect(a).toBe(b);
  });

  test.each(Object.keys(TRIGGERS).filter((k) => !touchesStaging(TRIGGERS[k])))(
    '%s stays off the staging lock',
    (name) => {
      expect(groupFor(TRIGGERS[name])).not.toBe(LOCK);
    }
  );

  test('a fork PR on a full-pipeline branch is a plain PR: no lock, no deploy, cancels its own', () => {
    const g = TRIGGERS['fork PR on a full-pipeline branch'];
    expect(touchesStaging(g)).toBe(false);
    expect(groupFor(g)).not.toBe(LOCK);
    expect(cancelFor(g)).toBe(true);
    expect(queueFor(g)).toBe('single');
  });

  test('a PR push still supersedes its own stale run, and only its own', () => {
    expect(cancelFor(TRIGGERS['PR 11'])).toBe(true);
    expect(groupFor(TRIGGERS['PR 11'])).not.toBe(groupFor(TRIGGERS['PR 12']));
  });

  test('every trigger that deploys stg is covered by a case above', () => {
    // If the T1 `if:` gains a branch, add a trigger for it here.
    const branches = String(ci.jobs['deploy-staging'].if)
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('(github.'));
    expect(branches).toHaveLength(5);
  });
});

/**
 * A newer push to main replaces an older one that is still waiting for the lock.
 *
 * On 2026-11-28, 43 pushes to main each ran T1–T4 (~26 min) in turn behind the lock,
 * so a merge waited ~74 min for ~26 min of work (run 46183380751). When a newer push
 * to main is already waiting, the older one skips T1–T4: the newer run deploys and
 * tests a main that contains it, which AGENTS.md accepts for Done. A run that is
 * already running is never touched, and tags, the nightly, dispatches and PRs never
 * skip. `scripts/ci/newer-main-run-waiting.mjs` decides; T1 reads its answer.
 */
describe('a newer main push replaces an older waiting one', () => {
  const SUPERSEDED = { supersede: { outputs: { superseded: 'true' } } };
  const t1 = ci.jobs['deploy-staging'];
  const sup = ci.jobs.supersede;

  test('the supersede job exists, runs on every trigger and asks the script', () => {
    expect(sup).toBeDefined();
    expect(sup.if).toBeUndefined(); // no condition of its own: it runs whenever T1's other needs pass
    expect(JSON.stringify(sup.steps)).toContain('scripts/ci/newer-main-run-waiting.mjs');
    expect(sup.outputs?.superseded).toMatch(/steps\.\w+\.outputs\.superseded/);
    expect(sup.permissions?.actions).toBe('read');
  });

  test('no answer (empty output) is not "superseded": the chain runs', () => {
    const g = TRIGGERS['push to main'];
    expect(Boolean(evaluate(t1.if, g, { supersede: { outputs: { superseded: '' } } }))).toBe(true);
  });

  test('T1 waits for the supersede answer', () => {
    expect([].concat(t1.needs)).toContain('supersede');
  });

  test('the answer is asked right before T1: after every other job T1 needs', () => {
    // Asked at the start of the run, a push made seconds later was never seen.
    const before = [].concat(t1.needs).filter((n) => n !== 'supersede');
    expect(before.length).toBeGreaterThan(0);
    expect([].concat(sup.needs ?? []).sort()).toEqual(before.sort());
  });

  test('push to main: T1 is skipped when a newer push is waiting, and runs when not', () => {
    const g = TRIGGERS['push to main'];
    expect(Boolean(evaluate(t1.if, g, SUPERSEDED))).toBe(false);
    expect(Boolean(evaluate(t1.if, g))).toBe(true);
  });

  test.each(
    Object.keys(TRIGGERS).filter(
      (k) => k !== 'push to main' && Boolean(evaluate(ci.jobs['deploy-staging'].if, TRIGGERS[k]))
    )
  )('%s deploys even if the answer were "superseded"', (name) => {
    expect(Boolean(evaluate(t1.if, TRIGGERS[name], SUPERSEDED))).toBe(true);
  });

  test('the reconciler is told, so an honest skip is not called a hole', () => {
    const rec = ci.jobs['gate-execution-reconciler'];
    expect([].concat(rec.needs)).toContain('supersede');
    // A red R0 skips the deploys; the reconciler must see it to call that a cascade.
    expect([].concat(rec.needs)).toContain('build-release');
    const step = rec.steps.find((s) => String(s.run || '').includes('assert-gate-execution.mjs'));
    expect(String(step.env?.SUPERSEDED)).toContain('needs.supersede.outputs.superseded');
  });
});

/**
 * OSE-2082: "Stock data (stg)" never runs while T1–T4 run on stg, in either order.
 *
 * On 2026-11-14 the first stock run after a seven-day outage died on one 503 from
 * the admin API while T4 Functional was running on stg (stock run 43533830657; T4
 * 00:25–00:29Z). The stock workflow's run-level group was `stg-writer`, which T4 is
 * not in. The stock run now joins the chain's lock for its whole run.
 *
 * Born red (each fault injected alone, then removed):
 *   L1 the stock group back to `stg-writer`            -> the trigger cases and "T4 and a stock run" fail
 *   L2 the stock group keyed by event (…-${{ github.event_name }}) -> the same cases fail
 *   L3 cancel-in-progress: true on the stock workflow   -> the "never cancelled" and "GitHub accepts" cases fail
 *   L4 queue removed from the stock workflow            -> the "queues in order" case fails
 *   L5 run-level `stg-writer` plus a job asking for the chain's lock -> "one order" fails
 */
describe('the stock run shares the staging chain’s lock (OSE-2082)', () => {
  const WF = join(__dirname, '..', '..', '.github', 'workflows');
  const { readdirSync } = require('node:fs');
  const stock = yaml.load(readFileSync(join(WF, 'stock-data-full.yml'), 'utf8'));
  // Every way a stock run starts. Its jobs run only from main.
  const STOCK_TRIGGERS = {
    'the morning schedule': ctx({ event: 'schedule' }),
    'a dispatch on main': ctx({ event: 'workflow_dispatch' }),
  };
  const sc = stock.concurrency;
  // A value with no `${{ }}` is the literal itself, not an expression.
  const lit = (v, g) => (String(v).includes('${{') ? evaluate(v, g) : v);
  const stockGroup = (g) => lit(sc.group, g);
  const stockCancel = (g) => lit(sc['cancel-in-progress'], g);
  const stockQueue = (g) => {
    const q = String(sc.queue ?? 'single');
    return q.includes('${{') ? evaluate(q, g) : q;
  };

  test('the triggers above are every trigger the stock workflow has', () => {
    expect(Object.keys(stock.on ?? stock[true]).sort()).toEqual(['schedule', 'workflow_dispatch']);
  });

  test.each(Object.keys(STOCK_TRIGGERS))(
    '%s takes the staging lock for the whole run, queues in order and is never cancelled',
    (name) => {
      const g = STOCK_TRIGGERS[name];
      expect(stockGroup(g)).toBe(LOCK);
      expect(stockCancel(g)).toBe(false);
      expect(stockQueue(g)).toBe('max');
    }
  );

  const chainTriggers = Object.keys(TRIGGERS).filter((k) => touchesStaging(TRIGGERS[k]));
  const pairs = chainTriggers.flatMap((c) => Object.keys(STOCK_TRIGGERS).map((s) => [c, s]));

  test.each(pairs)('%s and a stock run from %s wait for each other', (chain, stockTrigger) => {
    expect(groupFor(TRIGGERS[chain])).toBe(stockGroup(STOCK_TRIGGERS[stockTrigger]));
  });

  test('T4 and a stock run cannot hold stg at once: every trigger that runs T4 is in the stock run’s group', () => {
    const t4 = Object.keys(ci.jobs).filter((id) => /^T4\b/.test(String(ci.jobs[id].name)));
    expect(t4.length).toBeGreaterThan(0);
    // A job-level group would replace nothing: the run-level lock is held while any
    // job of the run exists. So it is enough that every trigger that can run a T4
    // job resolves to the stock run's group.
    const runsT4 = (g) =>
      t4.some((id) => {
        const cond = ci.jobs[id].if;
        if (cond === undefined) return true;
        try {
          return Boolean(evaluate(cond, g));
        } catch {
          // a condition over needs.* or always(): treat the job as able to run
          return true;
        }
      });
    const withT4 = Object.keys(TRIGGERS).filter(
      (k) => touchesStaging(TRIGGERS[k]) && runsT4(TRIGGERS[k])
    );
    expect(withT4).toEqual(
      expect.arrayContaining(['push to main', 'dispatch run_functional only'])
    );
    for (const k of withT4) {
      for (const s of Object.values(STOCK_TRIGGERS)) {
        expect(groupFor(TRIGGERS[k]), k).toBe(stockGroup(s));
      }
    }
  });

  test('the two stg locks are always taken in one order: the chain’s for the run, then stg-writer for a job', () => {
    // A run that held stg-writer and had a job waiting for the chain's lock could
    // stand off against a chain run whose T2 pages leg waits for stg-writer.
    const groupText = (c) => (c === undefined ? '' : String(typeof c === 'string' ? c : c.group));
    for (const file of readdirSync(WF).filter((f) => /\.ya?ml$/.test(f))) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- the repo's own workflow files
      const wf = yaml.load(readFileSync(join(WF, file), 'utf8'));
      const runLevel = groupText(wf.concurrency);
      for (const [id, job] of Object.entries(wf.jobs || {})) {
        const jobLevel = groupText(job.concurrency);
        if (jobLevel.includes(LOCK)) {
          // nobody asks for the chain's lock per job
          throw new Error(`${file} job ${id} takes ${LOCK} per job; it is a run-level lock`);
        }
        if (runLevel.includes('stg-writer')) expect(jobLevel, `${file}/${id}`).not.toContain(LOCK);
      }
    }
    expect(groupText(stock.concurrency)).toBe(LOCK);
  });
});

/**
 * CCR G6: the staging rollback drill rolls stg back and forward. In the `stg-writer` group
 * alone it could run between a CI run's T1 Deploy and its T3/T4, so those tiers tested a
 * build the drill had swapped in. It now holds the chain's lock for the whole run.
 *
 * Born red: with the drill's run-level group back to `stg-writer`, these fail.
 */
describe('the rollback drill shares the staging chain’s lock (CCR G6)', () => {
  const drill = yaml.load(
    readFileSync(
      join(__dirname, '..', '..', '.github', 'workflows', 'staging-rollback-drill.yml'),
      'utf8'
    )
  );
  const dc = drill.concurrency;

  test('the drill only runs by hand, from a dispatch', () => {
    expect(Object.keys(drill.on ?? drill[true])).toEqual(['workflow_dispatch']);
  });

  test('the drill run takes the staging lock, queues in order and is never cancelled', () => {
    expect(dc.group).toBe(LOCK);
    expect(dc['cancel-in-progress']).toBe(false);
    expect(dc.queue).toBe('max');
  });

  test.each(Object.keys(TRIGGERS).filter((k) => touchesStaging(TRIGGERS[k])))(
    '%s and a drill wait for each other',
    (name) => {
      expect(groupFor(TRIGGERS[name])).toBe(dc.group);
    }
  );

  test('no job of the drill asks for the chain’s lock again (it would wait on itself)', () => {
    for (const [id, job] of Object.entries(drill.jobs)) {
      expect(String(job.concurrency?.group ?? ''), id).not.toBe(LOCK);
    }
  });
});
