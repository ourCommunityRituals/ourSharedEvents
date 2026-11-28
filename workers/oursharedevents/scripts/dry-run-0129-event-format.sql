-- Dry run for migration 0129 (events.event_format, owner request 2026-11-28).
--
-- READ ONLY: two SELECTs, no write. It is meant to run against staging data
-- BEFORE the migration is applied there.
--
-- CI runs it: the T1 staging deploy runs the dry-run file of every pending
-- migration before it applies them (scripts/ci/migration-dry-run.mjs, OSE-2016),
-- and prints the counts in the job summary.
--
-- The migration writes no row. It adds a NOT NULL column with the default
-- 'one_time', so every existing event reads 'one_time' afterwards.

-- 1. Events that will read 'one_time'. After the migration,
--    SELECT COUNT(*) FROM events WHERE event_format = 'one_time'
--    must give this same number.
SELECT COUNT(*) AS events_becoming_one_time FROM events;

-- 2. The column must not exist yet. One row here means 0129 already ran.
SELECT COUNT(*) AS column_already_there
  FROM pragma_table_info('events')
 WHERE name = 'event_format';
