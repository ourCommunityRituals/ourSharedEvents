-- Dry run for migration 0130 (events.run_position, event_series.run_length;
-- OSE-2250).
--
-- READ ONLY: three SELECTs, no write. CI runs it before applying the migration
-- on staging (scripts/ci/migration-dry-run.mjs, OSE-2016) and prints the counts.
--
-- The migration writes no row: it adds two nullable columns. Every existing row
-- reads NULL afterwards ("not said").

-- 1. Events and series that will read NULL. Afterwards both
--    SELECT COUNT(*) FROM events WHERE run_position IS NULL and
--    SELECT COUNT(*) FROM event_series WHERE run_length IS NULL
--    must give these same numbers.
SELECT (SELECT COUNT(*) FROM events) AS events_without_session,
       (SELECT COUNT(*) FROM event_series) AS series_without_count;

-- 2. Neither column may exist yet. A 1 here means 0130 already ran.
SELECT COUNT(*) AS run_position_already_there
  FROM pragma_table_info('events')
 WHERE name = 'run_position';

SELECT COUNT(*) AS run_length_already_there
  FROM pragma_table_info('event_series')
 WHERE name = 'run_length';
