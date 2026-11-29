-- Dry run for migration 0134 (referee seats, Part of OSE-2239).
--
-- READ ONLY: three SELECTs, no write. It is meant to run against staging data
-- BEFORE the migration is applied there.
--
-- CI runs it: the T1 staging deploy runs the dry-run file of every pending
-- migration before it applies them (scripts/ci/migration-dry-run.mjs, OSE-2016),
-- and prints the counts in the job summary.
--
-- The migration writes no row. It adds two empty tables, one index and one
-- nullable column, so every existing result reads NULL in entered_seat.

-- 1. Results that will read NULL in the new column.
SELECT COUNT(*) AS results_reading_null FROM fixture_results;

-- 2. The tables must not exist yet. One row here means 0134 already ran.
SELECT COUNT(*) AS tables_already_there
  FROM sqlite_master
 WHERE type = 'table' AND name IN ('referee_seats', 'brand_addon_grants');

-- 3. Scores a referee entered before seats existed (expected 0).
SELECT COUNT(*) AS referee_results_without_seat
  FROM fixture_results WHERE entered_by = 'referee';
