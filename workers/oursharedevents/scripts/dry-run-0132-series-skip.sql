-- Dry run for migration 0132 (events.skipped_at; OSE-2252).
--
-- READ ONLY: two SELECTs, no write. CI runs it before applying the migration
-- on staging (scripts/ci/migration-dry-run.mjs, OSE-2016) and prints the counts.
--
-- The migration writes no row: it adds one nullable column. Every existing
-- event reads NULL afterwards (not skipped), so nothing leaves a listing.

-- 1. Events that will read NULL. Afterwards
--    SELECT COUNT(*) FROM events WHERE skipped_at IS NULL
--    must give this same number.
SELECT COUNT(*) AS events_not_skipped FROM events;

-- 2. The column may not exist yet. A 1 here means 0132 already ran.
SELECT COUNT(*) AS skipped_at_already_there
  FROM pragma_table_info('events')
 WHERE name = 'skipped_at';
