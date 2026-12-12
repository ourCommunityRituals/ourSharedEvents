/**
 * The one line the Worker writes when it answers a beacon "accepted, not
 * counted" (OSE-1310).
 *
 * The caller is still told nothing: the answer stays a bare 202 with no reason,
 * because naming the rule that tripped tells a flooder how to tune around it.
 * This line is for the Worker's own log, so a red in CI can say why a beacon was
 * refused instead of leaving a guess.
 *
 * Deny-first (owner, 2026-12-11): every key the line may carry names the shape
 * its value must fit, and a value that does not fit is written as a fixed string.
 * A key with no shape here cannot be written at all. The line is built from two
 * words the caller of this module passes and nothing from the request, so
 * nothing WE add carries an address, user agent, id, token or path. (What the
 * platform adds beside our line in Workers Logs is not ours and is not claimed
 * here.)
 *
 * Volume: a flood of refusals must not become a flood of log lines (Workers Logs
 * has a daily allowance). Per isolate, per minute, the first few are written and
 * then one `BEACON_NOT_COUNTED_MORE` line says the rest were not.
 */

/** Why a beacon was not counted: the closed set. `token` is the render proof; the rest are lib/invalid-traffic.ts. */
export const BEACON_REFUSAL_REASONS = ['token', 'bot', 'duplicate', 'flood'] as const;
export type BeaconRefusalReason = (typeof BEACON_REFUSAL_REASONS)[number];

export type BeaconRefusalKind = 'impression' | 'click';

/** Each key the line may carry, and the only shape its value may have. */
export const BEACON_REFUSAL_KEY_SHAPES: Readonly<Record<string, RegExp>> = {
  type: /^BEACON_NOT_COUNTED(?:_MORE)?$/,
  reason: /^(?:token|bot|duplicate|flood)$/,
  kind: /^(?:impression|click)$/,
};

const NOT_SHAPED = '[not the expected shape]';

/** Lines written per isolate per minute before the rest are held back. */
export const BEACON_REFUSAL_LOG_CAP = 5;
const WINDOW_MS = 60_000;

function shaped(wanted: Record<string, unknown>): string {
  const out: Record<string, string> = {};
  for (const key of Object.keys(wanted)) {
    const shape = BEACON_REFUSAL_KEY_SHAPES[key];
    const v = wanted[key];
    out[key] = shape && typeof v === 'string' && shape.test(v) ? v : NOT_SHAPED;
  }
  return JSON.stringify(out);
}

/** The line as a JSON string. Pure, so a test can read exactly what would be written. */
export function beaconRefusalLine(
  reason: BeaconRefusalReason | undefined,
  kind: BeaconRefusalKind
): string {
  return shaped({ type: 'BEACON_NOT_COUNTED', reason, kind });
}

let windowStart = 0;
let written = 0;
let moreSaid = false;

/** Test helper: forget the current minute. */
export function resetBeaconRefusalLogForTest(): void {
  windowStart = 0;
  written = 0;
  moreSaid = false;
}

/** stderr, like the Worker's other error lines, so a local `wrangler dev` run shows it too. */
export function logBeaconRefusal(
  reason: BeaconRefusalReason | undefined,
  kind: BeaconRefusalKind,
  now: number = Date.now()
): void {
  if (now - windowStart >= WINDOW_MS) {
    windowStart = now;
    written = 0;
    moreSaid = false;
  }
  if (written < BEACON_REFUSAL_LOG_CAP) {
    written++;
    console.error(beaconRefusalLine(reason, kind));
  } else if (!moreSaid) {
    moreSaid = true;
    console.error(shaped({ type: 'BEACON_NOT_COUNTED_MORE' }));
  }
}
