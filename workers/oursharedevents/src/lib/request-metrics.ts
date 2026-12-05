/**
 * Request and error counts, written to Workers Analytics Engine through the
 * shared @ocr/signals library (level 3).
 *
 * WHY: the daily job in src/index.ts reports `error5xx = 0` because nothing
 * counted server errors, so a 5xx alert could never fire. This is the counter
 * that alert reads. It is the first signal of the ops view (security first,
 * then uptime): same basics at every tier.
 *
 * WHAT A POINT MAY CARRY (owner rule, never relaxed): the metric name, the
 * service/env/release envelope, a route PATTERN (`op`, every id masked by
 * normalizeOperation), a brand slug (`client`), and one of three outcomes.
 * Nothing else: no address, header, user agent, actor, code, free text, or
 * path with an id. The registry below is the only place a label can be added,
 * and tests/request-metrics.spec.ts fails if one of the forbidden names
 * appears or a point has more fields than the registry declares.
 *
 * Telemetry never breaks a request: nothing here throws.
 */

import { createMetrics, DIMENSIONS, type AnalyticsEngineLike, type Metrics } from '@ocr/signals';

/** Label names that may never be added to a metric here. */
export const FORBIDDEN_LABELS: readonly string[] = [
  'ip',
  'address',
  'email',
  'user_agent',
  'ua',
  'actor',
  'code',
  'token',
  'header',
  'path',
  'url',
  'query',
  'slug',
  'event_id',
  'anon_id',
  'name',
];

/** The fixed outcome list. Anything else is folded to `other` by the library. */
export const OUTCOMES = ['ok', 'client_error', 'server_error'] as const;
export type RequestOutcome = (typeof OUTCOMES)[number];

/**
 * Brand label ceiling. A new brand past this folds into `other` (counted, never
 * dropped). The shared library budgets about 20 by default; the owner sets the
 * final number (open question on the PR).
 */
export const BRAND_LABEL_MAX = 20;

/** Brand shown when a request has no brand yet (a follow-up wires the real one). */
export const UNSCOPED_BRAND = 'unscoped';

export const REQUEST_METRICS = {
  ose_requests: {
    doc: 'Requests served, by route pattern, brand and outcome. Never who: no identifier of any person.',
    kind: 'counter',
    unit: 'count',
    // op 301 x client 21 x outcome 4 = 25 284 worst case per isolate; the store applies its own ceiling.
    maxSeries: 30_000,
    labels: {
      op: DIMENSIONS.op,
      client: { kind: 'bounded', max: BRAND_LABEL_MAX, shape: 'slug' },
      outcome: { kind: 'enum', values: [...OUTCOMES] },
    },
  },
} as const;

type OseMetrics = Metrics<typeof REQUEST_METRICS>;

export interface RequestMetricsEnv {
  /** Analytics Engine dataset (wrangler.toml `analytics_engine_datasets`). Absent in tests and local dev. */
  SIGNALS_METRICS?: AnalyticsEngineLike;
  WORKER_ENV?: string;
  WORKER_BUILD_VERSION?: string;
}

export function outcomeOf(status: number): RequestOutcome {
  if (status >= 500) return 'server_error';
  if (status >= 400) return 'client_error';
  return 'ok';
}

const ENV_NAMES: Record<string, 'staging' | 'production'> = {
  staging: 'staging',
  production: 'production',
};

// One recorder per isolate, so the cardinality guard keeps its budget.
let cached: {
  dataset: AnalyticsEngineLike;
  env: string;
  release: string;
  metrics: OseMetrics;
} | null = null;

function recorder(env: RequestMetricsEnv): OseMetrics | null {
  const dataset = env.SIGNALS_METRICS;
  if (!dataset) return null;
  const envName = ENV_NAMES[env.WORKER_ENV ?? ''];
  if (!envName) return null; // local and test traffic is never written
  const release = env.WORKER_BUILD_VERSION ?? 'unknown';
  if (
    cached &&
    cached.dataset === dataset &&
    cached.env === envName &&
    cached.release === release
  ) {
    return cached.metrics;
  }
  const metrics = createMetrics({
    service: 'ose',
    env: envName,
    release,
    metrics: REQUEST_METRICS,
    dataset,
  });
  cached = { dataset, env: envName, release, metrics };
  return metrics;
}

/**
 * The shared validator takes lowercase segments with no leading dot. Our masked
 * routes can carry both (`/.well-known/jwks.json`, `/sharedReport`), so the
 * path part is lowercased and a leading dot is dropped; the method stays as is.
 * A shape the validator still refuses folds to `other` (counted, never dropped).
 */
export function metricOp(op: string): string {
  const i = op.indexOf(' ');
  if (i < 0) return op;
  const path = op
    .slice(i + 1)
    .toLowerCase()
    .replace(/\/\.+/g, '/');
  return `${op.slice(0, i)} ${path}`;
}

/**
 * Count one request. `op` must already be the masked route pattern from
 * normalizeOperation. Never throws.
 */
export function recordRequestMetric(
  env: RequestMetricsEnv,
  op: string,
  status: number,
  brand: string = UNSCOPED_BRAND
): void {
  try {
    const m = recorder(env);
    if (!m) return;
    m.count('ose_requests', { op: metricOp(op), client: brand, outcome: outcomeOf(status) });
  } catch {
    /* telemetry never breaks a request */
  }
}

/** For tests: forget the isolate's recorder. */
export function resetRequestMetricsForTest(): void {
  cached = null;
}
