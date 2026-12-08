-- Migration 0135: one atomic counter for limits that must hold under a burst
-- (Part of OSE-2239, the referee screen's guess limit).
--
-- WHY. The referee guess limit counted in Workers KV (lib/rate-limit.ts). KV
-- cannot count a burst: a read, then a write, with no lock, loses updates when
-- guesses overlap (a test of 44 guesses sent at once, 0 stopped), and it allows
-- one write a second to the same key, so a quick run of guesses throws and the
-- caller gets a 500 (staging Bruno case "repeated wrong guesses are stopped
-- with a 429", red on 3 of 4 main runs on 2026-12-07). One D1 statement
-- (INSERT ... ON CONFLICT DO UPDATE ... RETURNING) counts atomically.
--
--   rate_limit_buckets   one row per bucket: the keyed hash of the limit's name
--                        and caller (the same HMAC the KV limiter uses, never
--                        an address), the start of its window in milliseconds,
--                        and the hits in that window. A row older than ten
--                        windows is deleted by the next write.
--
-- NEVER WHO. A bucket holds a keyed hash that lives one window (60 s) and is
-- removed within the hour: no address, no account, no attendee. Rotating
-- RATE_LIMIT_KEY_PEPPER only resets the counts.
--
-- Additive only: one empty table and one index. No existing row changes.

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket       TEXT    NOT NULL PRIMARY KEY,
  window_start INTEGER NOT NULL,
  hits         INTEGER NOT NULL CHECK (hits >= 1)
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_window
  ON rate_limit_buckets (window_start);
