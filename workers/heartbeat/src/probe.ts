/**
 * The heartbeat: a watcher that does not depend on GitHub.
 *
 * GitHub pauses idle schedules and a red scheduled run can reach nobody. This
 * Worker runs on Cloudflare's own cron, asks each staging health route one
 * question (does it answer 200, quickly?) and, if a recipient is configured,
 * says which target is down. It reads no body, keeps no header, sends no
 * address, and only ever calls the fixed list below.
 *
 * Nothing here is a secret or a setting. The recipient (ALERT_WEBHOOK_URL) is
 * unset until the owner chooses one; without it the result is a log line only.
 */

export interface Target {
  readonly name: string;
  readonly url: string;
}

/** The only hosts this Worker may call. A new target is a code change. */
export const TARGETS: readonly Target[] = [
  { name: 'ose-staging', url: 'https://stg.oursharedevents.com/health' },
  { name: 'ow-staging', url: 'https://stg.ourwkrp.com/health' },
];

export const SLOW_MS = 5000;
export const TIMEOUT_MS = 8000;

export interface ProbeResult {
  readonly name: string;
  readonly ok: boolean;
  /** 0 when the call failed before an answer. */
  readonly status: number;
  readonly ms: number;
}

type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal; redirect?: 'manual' }
) => Promise<{ status: number }>;

export async function probeTarget(
  fetchFn: FetchLike,
  target: Target,
  now: () => number = Date.now
): Promise<ProbeResult> {
  const started = now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(target.url, { signal: ctl.signal, redirect: 'manual' });
    const ms = now() - started;
    return { name: target.name, ok: res.status === 200 && ms <= SLOW_MS, status: res.status, ms };
  } catch {
    return { name: target.name, ok: false, status: 0, ms: now() - started };
  } finally {
    clearTimeout(timer);
  }
}

export interface Summary {
  readonly ok: boolean;
  readonly down: readonly string[];
}

export function summarize(results: readonly ProbeResult[]): Summary {
  const down = results.filter((r) => !r.ok).map((r) => r.name);
  return { ok: down.length === 0, down };
}

/** The one log line a run writes. Names and numbers only. */
export function heartbeatLine(results: readonly ProbeResult[], at: Date): string {
  const s = summarize(results);
  return JSON.stringify({
    type: 'HEARTBEAT',
    ok: s.ok,
    down: s.down,
    probes: results.map((r) => ({ name: r.name, status: r.status, ms: r.ms })),
    at: at.toISOString(),
  });
}

export interface HeartbeatEnv {
  /** Where "down" goes. Unset until the owner chooses a recipient. */
  ALERT_WEBHOOK_URL?: string;
}

/** The text sent to the recipient: target names only. */
export function alertText(down: readonly string[]): string {
  return `Heartbeat: ${down.join(', ')} did not answer /health with 200 in time.`;
}

export async function runHeartbeat(
  env: HeartbeatEnv,
  fetchFn: FetchLike &
    ((
      url: string,
      init: { method: string; body: string; headers: Record<string, string> }
    ) => Promise<unknown>),
  log: (line: string) => void,
  now: () => number = Date.now
): Promise<Summary> {
  const results = await Promise.all(TARGETS.map((t) => probeTarget(fetchFn, t, now)));
  log(heartbeatLine(results, new Date(now())));
  const summary = summarize(results);
  if (!summary.ok && env.ALERT_WEBHOOK_URL) {
    // The alert goes to one place only: a redirect is not followed. A non-2xx answer or a
    // failed call is logged (status only, never the address) so a broken recipient shows.
    let delivered = 0;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const res = await (
        fetchFn as unknown as (u: string, i: unknown) => Promise<{ status: number }>
      )(env.ALERT_WEBHOOK_URL, {
        method: 'POST',
        redirect: 'manual',
        signal: ctl.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: alertText(summary.down) }),
      });
      delivered = res.status;
    } catch {
      delivered = 0;
    } finally {
      clearTimeout(timer);
    }
    if (delivered < 200 || delivered > 299) {
      log(JSON.stringify({ type: 'HEARTBEAT_DELIVERY', ok: false, status: delivered }));
    }
  }
  return summary;
}
