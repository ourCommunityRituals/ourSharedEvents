/**
 * A push to main skips its staging chain (T1–T4) only when a newer push to main of
 * the same workflow is already waiting for the staging lock. That newer run deploys
 * and tests a main that contains this commit, which AGENTS.md accepts for Done
 * ("a later main SHA containing it"). Anything else runs the chain as before.
 */
let newerMainRunWaiting;
let decide;

beforeAll(async () => {
  ({ newerMainRunWaiting, decide } = await import('../../../scripts/ci/newer-main-run-waiting.mjs'));
});

const run = (over) => ({
  id: 500,
  run_number: 50,
  event: 'push',
  head_branch: 'main',
  status: 'pending',
  ...over,
});
const self = { runId: 400, runNumber: 40 };

describe('newerMainRunWaiting', () => {
  test('a newer push to main waiting for the lock is found', () => {
    expect(newerMainRunWaiting([run()], self)?.id).toBe(500);
  });

  test.each(['queued', 'waiting', 'requested', 'pending'])('status %s counts as waiting', (status) => {
    expect(newerMainRunWaiting([run({ status })], self)).not.toBeNull();
  });

  test.each([
    ['an older run', run({ run_number: 39, id: 390 })],
    ['this run itself', run({ id: 400, run_number: 40 })],
    ['a run already in progress (it holds or held the lock)', run({ status: 'in_progress' })],
    ['a finished run', run({ status: 'completed' })],
    ['a nightly run', run({ event: 'schedule' })],
    ['a dispatch', run({ event: 'workflow_dispatch' })],
    ['a pull request run', run({ event: 'pull_request', head_branch: 'feature' })],
    ['a tag push', run({ head_branch: 'v1.2.3' })],
  ])('%s is not a reason to skip', (_name, r) => {
    expect(newerMainRunWaiting([r], self)).toBeNull();
  });

  test('no runs, no skip', () => {
    expect(newerMainRunWaiting([], self)).toBeNull();
    expect(newerMainRunWaiting(undefined, self)).toBeNull();
  });
});

describe('decide', () => {
  const env = { EVENT_NAME: 'push', REF: 'refs/heads/main' };

  test('push to main with a newer one waiting: skip', () => {
    expect(decide({ ...env, runs: [run()], ...self }).superseded).toBe(true);
  });

  test.each([
    ['a tag', { EVENT_NAME: 'push', REF: 'refs/tags/v1.0.0' }],
    ['the nightly', { EVENT_NAME: 'schedule', REF: 'refs/heads/main' }],
    ['a dispatch', { EVENT_NAME: 'workflow_dispatch', REF: 'refs/heads/main' }],
    ['a pull request', { EVENT_NAME: 'pull_request', REF: 'refs/pull/9/merge' }],
  ])('%s never skips, even with a newer push waiting', (_n, e) => {
    expect(decide({ ...e, runs: [run()], ...self }).superseded).toBe(false);
  });

  test('push to main with nothing newer waiting: run the chain', () => {
    expect(decide({ ...env, runs: [run({ status: 'in_progress' })], ...self }).superseded).toBe(false);
  });
});
