-- Dry run for migration 0135 (rate_limit_buckets, Part of OSE-2239).
--
-- READ ONLY: one SELECT, no write. It runs against staging data BEFORE the
-- migration is applied there (scripts/ci/migration-dry-run.mjs, OSE-2016).
--
-- The migration writes no row. It adds one empty table and one index.

-- The table must not exist yet. One row here means 0135 already ran.
SELECT COUNT(*) AS tables_already_there
  FROM sqlite_master
 WHERE type = 'table' AND name = 'rate_limit_buckets';
