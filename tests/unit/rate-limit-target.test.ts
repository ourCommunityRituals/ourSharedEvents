import { describe, expect, it } from 'vitest';
import { refuseRateLimitTarget } from '../red-team/rate-limit-target';

describe('RL-002 target guard', () => {
  it('allows staging with the synthetic event', () => {
    expect(refuseRateLimitTarget('https://stg.oursharedevents.com', 'evt_forms_phase2')).toBeNull();
  });
  it('refuses production hosts', () => {
    expect(refuseRateLimitTarget('https://oursharedevents.com', 'evt_forms_phase2')).toMatch(
      /stg\./
    );
    expect(
      refuseRateLimitTarget('https://stg.evil.example.com.oursharedevents.com', 'x')
    ).not.toBeNull();
    expect(
      refuseRateLimitTarget('https://www.oursharedevents.com/stg.', 'evt_forms_phase2')
    ).toMatch(/stg\./);
  });
  it('refuses a real event id', () => {
    expect(refuseRateLimitTarget('https://stg.oursharedevents.com', 'test-event-001')).toMatch(
      /synthetic/
    );
  });
  it('refuses a value that is not a URL', () => {
    expect(refuseRateLimitTarget('not a url', 'evt_forms_phase2')).toMatch(/not a URL/);
  });
});
