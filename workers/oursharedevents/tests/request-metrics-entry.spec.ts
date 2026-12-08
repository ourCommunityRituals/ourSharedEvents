/**
 * The Worker's fetch entry counts a schema-drift 503 (a failed migration answers
 * every non-diagnostic request with it) as a server error, like any other answer.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

// One switch lets a test make the router throw, to reach the entry's catch block.
const routerSwitch = vi.hoisted(() => ({ throwNext: false }));
vi.mock('../src/router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/router')>();
  return {
    ...actual,
    route: (...args: Parameters<typeof actual.route>) => {
      if (routerSwitch.throwNext) throw new Error('router blew up');
      return actual.route(...args);
    },
  };
});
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
  routerSwitch.throwNext = false;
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

describe('fetch entry: healthy schema', () => {
  function healthyEnv(points: Point[], extra: Record<string, unknown> = {}) {
    return {
      WORKER_ENV: 'staging',
      WORKER_BUILD_VERSION: 'stg-test',
      SIGNALS_METRICS: { writeDataPoint: (p: Point) => void points.push(p) },
      DB: fakeDb(REQUIRED_DB_MIGRATION),
      FORMS_DB: fakeDb(REQUIRED_FORMS_MIGRATION),
      ...extra,
    };
  }
  const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

  it('counts a normal answer as ok, exactly once', async () => {
    const points: Point[] = [];
    const res = await worker.fetch(
      new Request('https://stg.oursharedevents.com/health'),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      healthyEnv(points) as any,
      ctx
    );
    expect(res.status).toBe(200);
    expect(points).toHaveLength(1);
    expect(points[0].blobs?.[5]).toBe('ok');
  });

  it('counts a returned 5xx (handler DB failure) as server_error, exactly once', async () => {
    const points: Point[] = [];
    // A DB that answers the schema check but throws on any other query.
    const throwingDb = {
      prepare: (sql: string) => {
        if (/user_version|migration|schema/i.test(sql))
          return { first: async () => ({ v: REQUIRED_DB_MIGRATION }) };
        throw new Error('boom');
      },
    };
    const res = await worker.fetch(
      new Request('https://stg.oursharedevents.com/api/v2/events'),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      healthyEnv(points, { DB: throwingDb }) as any,
      ctx
    );
    expect(points).toHaveLength(1);
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(points[0].blobs?.[5]).toBe('server_error');
  });

  it('counts an uncaught router exception as a 500 and one server_error, exactly once', async () => {
    const points: Point[] = [];
    routerSwitch.throwNext = true;
    const res = await worker.fetch(
      new Request('https://stg.oursharedevents.com/health'),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      healthyEnv(points) as any,
      ctx
    );
    expect(res.status).toBe(500);
    expect(points).toHaveLength(1);
    expect(points[0].blobs?.[5]).toBe('server_error');
  });
});
