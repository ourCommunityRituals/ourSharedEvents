/**
 * Request and error counts (lib/request-metrics.ts), the counter behind the
 * 5xx alert. Owner rules checked here: a data point carries only the metric
 * name, the envelope, a route pattern, a brand slug and one of three outcomes;
 * an unknown kind is refused; a label that could identify a person can never be
 * added; every environment declares its own binding.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BRAND_LABEL_MAX,
  FORBIDDEN_LABELS,
  OUTCOMES,
  REQUEST_METRICS,
  metricOp,
  outcomeOf,
  recordRequestMetric,
  resetRequestMetricsForTest,
} from '../src/lib/request-metrics';
import { normalizeOperation } from '../src/lib/cost-metric';

type Point = { indexes?: string[]; blobs?: (string | null)[]; doubles?: number[] };

function fakeDataset() {
  const points: Point[] = [];
  return { points, writeDataPoint: (p: Point) => void points.push(p) };
}

const STAGING = { WORKER_ENV: 'staging', WORKER_BUILD_VERSION: 'stg-2026.03.22' };

beforeEach(() => resetRequestMetricsForTest());

describe('what a data point may carry', () => {
  it('writes one point: name, envelope, op, brand, outcome and one number', () => {
    const ds = fakeDataset();
    recordRequestMetric({ ...STAGING, SIGNALS_METRICS: ds }, 'GET /api/v2/events/:x', 200);
    expect(ds.points).toHaveLength(1);
    const p = ds.points[0];
    expect(p.indexes).toEqual(['ose_requests']);
    // service, env, release, then the registry's labels in order: op, client, outcome
    expect(p.blobs).toEqual([
      'ose',
      'staging',
      'stg-2026.03.22',
      'GET /api/v2/events/:x',
      'unscoped',
      'ok',
    ]);
    expect(p.doubles).toEqual([1]);
  });

  it('can never carry more fields than the registry declares', () => {
    const ds = fakeDataset();
    recordRequestMetric({ ...STAGING, SIGNALS_METRICS: ds }, 'GET /health', 503);
    const labels = Object.keys(REQUEST_METRICS.ose_requests.labels);
    expect(ds.points[0].blobs).toHaveLength(3 + labels.length);
  });

  it('registry has no label that could identify a person (an address field fails here)', () => {
    const labels = Object.keys(REQUEST_METRICS.ose_requests.labels);
    expect(labels).toEqual(['op', 'client', 'outcome']);
    for (const bad of FORBIDDEN_LABELS) expect(labels).not.toContain(bad);
  });

  it('a route with ids is masked before it reaches the point', () => {
    const op = normalizeOperation(
      'GET',
      '/e/church-of-st-anne-3f2a9c1d/vote/8a1b2c3d-0000-4000-8000-123456789abc'
    );
    const ds = fakeDataset();
    recordRequestMetric({ ...STAGING, SIGNALS_METRICS: ds }, op, 200);
    const written = JSON.stringify(ds.points);
    expect(written).not.toMatch(/st-anne|3f2a9c1d|8a1b2c3d/);
  });
});

describe('routes the shared validator would refuse are mapped, not lost', () => {
  it.each([
    ['GET', '/.well-known/openid-configuration', 'GET /well-known/openid-configuration'],
    ['GET', '/.well-known/jwks.json', 'GET /well-known/jwks.json'],
    ['GET', '/sharedReport', 'GET /sharedreport'],
  ])('%s %s keeps its own op label', (method, path, want) => {
    const op = normalizeOperation(method, path);
    expect(metricOp(op)).toBe(want);
    const ds = fakeDataset();
    recordRequestMetric({ ...STAGING, SIGNALS_METRICS: ds }, op, 500);
    expect(ds.points).toHaveLength(1);
    expect(ds.points[0].blobs).toContain(want);
    expect(ds.points[0].blobs).not.toContain('other');
  });
});

describe('outcomes: a fixed short list, unknown refused', () => {
  it('maps status to one of three outcomes', () => {
    expect(OUTCOMES).toEqual(['ok', 'client_error', 'server_error']);
    expect(outcomeOf(200)).toBe('ok');
    expect(outcomeOf(302)).toBe('ok');
    expect(outcomeOf(404)).toBe('client_error');
    expect(outcomeOf(500)).toBe('server_error');
    expect(outcomeOf(503)).toBe('server_error');
  });

  it('counts a 5xx as server_error', () => {
    const ds = fakeDataset();
    recordRequestMetric({ ...STAGING, SIGNALS_METRICS: ds }, 'GET /health', 500);
    expect(ds.points[0].blobs?.[5]).toBe('server_error');
  });

  it('refuses an unknown metric kind', async () => {
    const { createMetrics } = await import('@ocr/signals');
    const ds = fakeDataset();
    const m = createMetrics({
      service: 'ose',
      env: 'staging',
      release: 'x',
      metrics: REQUEST_METRICS,
      dataset: ds,
    });
    // @ts-expect-error not in the registry
    m.count('something_else', { op: 'GET /x' });
    expect(ds.points).toHaveLength(0);
    expect(m.stats().dropped.unknown_metric).toBe(1);
  });
});

describe('telemetry never breaks a request', () => {
  it('does nothing without a binding, and for local or test traffic', () => {
    const ds = fakeDataset();
    expect(() => recordRequestMetric({ ...STAGING }, 'GET /health', 200)).not.toThrow();
    recordRequestMetric({ WORKER_ENV: 'development', SIGNALS_METRICS: ds }, 'GET /health', 200);
    recordRequestMetric({ SIGNALS_METRICS: ds }, 'GET /health', 200);
    expect(ds.points).toHaveLength(0);
  });

  it('swallows a failing dataset', () => {
    const bad = {
      writeDataPoint: () => {
        throw new Error('quota');
      },
    };
    expect(() =>
      recordRequestMetric({ ...STAGING, SIGNALS_METRICS: bad }, 'GET /health', 200)
    ).not.toThrow();
  });

  it('folds brands past the ceiling into "other", never dropping the count', () => {
    const ds = fakeDataset();
    for (let i = 0; i < BRAND_LABEL_MAX + 3; i++) {
      recordRequestMetric({ ...STAGING, SIGNALS_METRICS: ds }, 'GET /health', 200, `brand-${i}`);
    }
    expect(ds.points).toHaveLength(BRAND_LABEL_MAX + 3);
    const brands = new Set(ds.points.map((p) => p.blobs?.[4]));
    expect(brands.size).toBeLessThanOrEqual(BRAND_LABEL_MAX + 1);
    expect(brands.has('other')).toBe(true);
  });
});

describe('every environment declares its own binding', () => {
  const toml = readFileSync(resolve(__dirname, '../wrangler.toml'), 'utf8');
  it.each(['', 'env.staging.', 'env.production.'])('[[%sanalytics_engine_datasets]]', (prefix) => {
    // A plain text search, no pattern built from the prefix.
    // Whole line, so a comment that names the table is not mistaken for it.
    const header = `\n[[${prefix}analytics_engine_datasets]]\n`;
    const at = toml.indexOf(header);
    expect(at).toBeGreaterThanOrEqual(0);
    const block = toml
      .slice(at + header.length)
      .split('\n')
      .slice(0, 2);
    expect(block[0]).toBe('binding = "SIGNALS_METRICS"');
    expect(block[1]).toMatch(/^dataset = "ose_signals_[a-z]+"$/);
  });
});
