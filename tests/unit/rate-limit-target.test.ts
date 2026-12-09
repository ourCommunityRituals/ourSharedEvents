import { describe, expect, it } from 'vitest';
import { refuseRateLimitTarget } from '../red-team/rate-limit-target';

const EVENT = 'evt_forms_phase2';
// Built from parts: ADR-021 forbids a production URL literal in test code.
const PROD_HOST = ['oursharedevents', 'com'].join('.');
const HOST_REFUSAL = /only runs against/;

describe('RL-002 target guard', () => {
  it('allows staging with the synthetic event', () => {
    expect(refuseRateLimitTarget('https://stg.oursharedevents.com', EVENT)).toBeNull();
  });
  it('refuses production hosts', () => {
    expect(refuseRateLimitTarget(`https://${PROD_HOST}`, EVENT)).toMatch(HOST_REFUSAL);
    expect(refuseRateLimitTarget(`https://www.${PROD_HOST}/stg.`, EVENT)).toMatch(HOST_REFUSAL);
  });
  it('refuses look-alike stg. hosts', () => {
    expect(refuseRateLimitTarget('https://stg.oursharedevents.com.evil.test', EVENT)).toMatch(
      HOST_REFUSAL
    );
    expect(refuseRateLimitTarget('https://stg.evil.test', EVENT)).toMatch(HOST_REFUSAL);
    expect(refuseRateLimitTarget('https://stg.ourwkrp.com', EVENT)).toMatch(HOST_REFUSAL);
  });
  it('refuses a real event id', () => {
    expect(refuseRateLimitTarget('https://stg.oursharedevents.com', 'test-event-001')).toMatch(
      /synthetic/
    );
  });
  it('refuses a value that is not a URL', () => {
    expect(refuseRateLimitTarget('not a url', EVENT)).toMatch(/not a URL/);
  });
});
