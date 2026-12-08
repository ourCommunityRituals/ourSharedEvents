const { pathToFileURL } = require('url');
const { join } = require('path');

let measure, line, workload;
beforeAll(async () => {
  ({ measure, line, workload } = await import(
    pathToFileURL(join(__dirname, '../../scripts/ci/runner-speed.mjs')).href
  ));
});

// A fake clock: each call returns the next value, so a try's duration is end minus start.
const clockOf = (...stamps) => {
  let i = 0;
  return () => stamps[i++];
};

describe('runner speed probe', () => {
  it('takes the fastest of the tries, rounded', () => {
    // three tries lasting 10, 40.6 and 25 ms
    const now = clockOf(0, 10, 100, 140.6, 200, 225);
    expect(measure(3, now, () => {})).toBe(10);
  });

  it('a slower machine reads as a larger number', () => {
    const fast = measure(1, clockOf(0, 50), () => {});
    const slow = measure(1, clockOf(0, 80), () => {});
    expect(slow).toBeGreaterThan(fast);
  });

  it('prints one machine-readable line', () => {
    expect(line(312, 'worker-d1-schema 3/5')).toBe(
      'RUNNER_SPEED ms=312 label=worker-d1-schema 3/5'
    );
  });

  it('the fixed workload gives the same answer every time', () => {
    expect(workload()).toBe(workload());
  });
});
