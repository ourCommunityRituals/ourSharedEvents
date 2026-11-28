-- Migration 0129: events.event_format — how an event repeats over time
-- (owner request 2026-11-28: a Format filter on the home page and /events).
--
-- Every event says what kind of thing it is in time:
--   'one_time'  happens once (every event so far).
--   'weekly'    the same thing, every week.
--   'league'    a season of games or matches.
--   'workshop'  a session (or a few) where people learn by doing.
--   'class'     a course that meets more than once.
--
-- It is a label the organizer chooses, nothing more. It does not make a
-- repeat, a series (event_series) or a league (competitions, 0125): those keep
-- their own tables. It carries no person and no count.
--
-- Every existing row becomes 'one_time'. The column default does that: SQLite
-- gives an added NOT NULL column its default on every existing row, so there
-- is no UPDATE and no row is rewritten. The CHECK refuses any other value at
-- the database, whatever wrote it.
--
-- Dry run before deploy: workers/oursharedevents/scripts/dry-run-0129-event-format.sql
-- holds the read-only counts to take on staging first.
--
-- Rollback: revert the Worker and leave the column. The older Worker does not
-- read it. See ROLLBACK_PLAN.md, 0129.

ALTER TABLE events ADD COLUMN event_format TEXT NOT NULL DEFAULT 'one_time'
  CHECK (event_format IN ('one_time', 'weekly', 'league', 'workshop', 'class'));
