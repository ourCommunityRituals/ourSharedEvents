/**
 * Stock conditions: the standard "what if" profiles every critical flow runs,
 * starting with voting (owner, 2026-12-08: "these variations should be stock").
 *
 * A flow supplies ONE action (cast a vote, scan a code, sign up) and gets the
 * same set of hard conditions for free:
 *   - `atOnce`:   N callers in the same instant (races, lost updates)
 *   - `replayed`: the identical request sent again (idempotency)
 *   - `dropAndRetry`: the answer is lost on the way back, the client retries
 *     (no double effect, no lost effect, the same answer both times)
 *
 * Pure helpers: no product code, no network. The Playwright twin for slow wifi
 * and offline is tests/playwright/helpers/network-profiles.ts.
 */

/** Run `n` copies of `action` in the same instant; resolve with every result. */
export async function atOnce<T>(n: number, action: (i: number) => Promise<T>): Promise<T[]> {
  return Promise.all(Array.from({ length: n }, (_, i) => action(i)));
}

/** Send the identical request `times` times in a row; resolve with every result. */
export async function replayed<T>(times: number, action: () => Promise<T>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < times; i++) out.push(await action());
  return out;
}

/**
 * The server did the work, but the client never saw the answer, so it retries.
 * `action` is run once (answer thrown away), then `retries` more times; the
 * kept answers are the retries'. A flow passes when the effect happened once
 * and every kept answer is the same.
 */
export async function dropAndRetry<T>(action: () => Promise<T>, retries = 2): Promise<T[]> {
  await action();
  return replayed(retries, action);
}

/** True when every value is equal (JSON shape), the "same answer" check. */
export const allSame = <T>(xs: T[]): boolean =>
  xs.length > 0 && xs.every((x) => JSON.stringify(x) === JSON.stringify(xs[0]));
