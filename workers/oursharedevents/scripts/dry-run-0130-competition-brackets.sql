-- Dry run for migration 0130 (knockout brackets, OSE-530).
--
-- READ ONLY: three SELECTs, no write. It is meant to run against staging data
-- BEFORE the migration is applied there.
--
-- CI runs it: the T1 staging deploy runs the dry-run file of every pending
-- migration before it applies them (scripts/ci/migration-dry-run.mjs, OSE-2016),
-- and prints the counts in the job summary.
--
-- The migration writes no row. It adds two nullable columns, one empty table
-- and one partial index, so every existing stage and fixture reads NULL in the
-- new columns afterwards.

-- 1. Stages and fixtures that will read NULL in the new columns.
SELECT COUNT(*) AS stages_reading_null FROM competition_stages;
SELECT COUNT(*) AS fixtures_reading_null FROM fixtures;

-- 2. The table must not exist yet. One row here means 0130 already ran.
SELECT COUNT(*) AS table_already_there
  FROM sqlite_master
 WHERE type = 'table' AND name = 'bracket_seeds';
