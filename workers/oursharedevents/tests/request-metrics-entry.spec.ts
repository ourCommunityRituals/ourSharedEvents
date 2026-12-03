/**
 * The Worker's fetch entry counts a schema-drift 503 (a failed migration answers
 * every non-diagnostic request with it) as a server error, like any other answer.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../src/index';
import {
  __resetSchemaGuard,
  REQUIRED_DB_MIGRATION,
  REQUIRED_FORMS_MIGRATION,
} from '../src/lib/schema-guard';
import { resetRequestMetricsForTest } from '../src/lib/request-metrics';

type Point = { indexes?: string[]; blobs?: (string | null)[]; doubles?: number[] };

function fakeDb(v: number) {
  return { prepare: () => ({ first: async () => ({ v }) }) };
}

beforeEach(() => {
  __resetSchemaGuard();
  resetRequestMetricsForTest();
});

describe('fetch entry: schema drift', () => {
  it('counts the 503 as a server_error', async () => {
    const points: Point[] = [];
    const env = {
      WORKER_ENV: 'staging',
      WORKER_BUILD_VERSION: 'stg-test',
      SIGNALS_METRICS: { writeDataPoint: (p: Point) => void points.push(p) },
      DB: fakeDb(REQUIRED_DB_MIGRATION - 1),
      FORMS_DB: fakeDb(REQUIRED_FORMS_MIGRATION),
    };
    const res = await worker.fetch(
      new Request('https://stg.oursharedevents.com/events'),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      env as any,
      { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext
    );
    expect(res.status).toBe(503);
    expect(points).toHaveLength(1);
    expect(points[0].blobs?.[5]).toBe('server_error');
  });
});
