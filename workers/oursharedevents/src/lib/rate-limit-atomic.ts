/**
 * The atomic referee-guess counter (Part of OSE-2239). It lives apart from
 * `lib/rate-limit.ts` on purpose: that file is the KV limiter, and the red-team
 * spec RL-003 documents it as a non-atomic read-modify-write. This one counts in
 * D1, in one statement.
 */
import { RATE_LIMIT_WINDOW_MS, pepperedKeyHash } from './rate-limit';

/**
 * An atomic fixed-window count in D1, for a limit that must hold under a burst
 * (Part of OSE-2239, the referee guess limit). KV cannot count a burst: its
 * read then write loses updates when requests overlap, and it allows one write
 * a second to a key. One D1 statement does the count, so 44 guesses at once and
 * 44 guesses one after another both stop at the limit.
 *
 * Returns true if the caller has gone past `max` hits in `windowMs`. The bucket
 * is the same keyed hash the KV limiter uses, never an address. A row older than
 * ten windows is deleted by the next write.
 *
 * FAILS OPEN, like every limiter here: with no DB bound, or a throw, it returns
 * false and logs one fixed line (no key, no address). A speed bump must never
 * become an outage.
 */
export async function checkRateLimitAtomic(
  env: { DB?: D1Database; RATE_LIMIT_KEY_PEPPER?: string },
  key: string,
  max: number,
  windowMs: number = RATE_LIMIT_WINDOW_MS
): Promise<boolean> {
  const db = env.DB;
  if (!db) return false;
  try {
    const now = Date.now();
    const bucket = await pepperedKeyHash(key, env.RATE_LIMIT_KEY_PEPPER);
    const results = await db.batch([
      db
        .prepare(
          `INSERT INTO rate_limit_buckets (bucket, window_start, hits) VALUES (?1, ?2, 1)
           ON CONFLICT(bucket) DO UPDATE SET
             hits = CASE WHEN window_start <= ?3 THEN 1 ELSE hits + 1 END,
             window_start = CASE WHEN window_start <= ?3 THEN ?2 ELSE window_start END
           RETURNING hits`
        )
        .bind(bucket, now, now - windowMs),
      db
        .prepare(`DELETE FROM rate_limit_buckets WHERE window_start < ?1`)
        .bind(now - windowMs * 10),
    ]);
    const hits = (results[0]?.results?.[0] as { hits?: number } | undefined)?.hits;
    return typeof hits === 'number' && hits > max;
  } catch {
    console.log(JSON.stringify({ type: 'RATE_LIMIT_ATOMIC_FAIL_OPEN' }));
    return false;
  }
}
