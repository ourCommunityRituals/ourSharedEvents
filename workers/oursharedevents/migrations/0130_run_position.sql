-- Migration 0130: events.run_position and event_series.run_length —
-- "Session 2 of 6" for workshops and classes (OSE-2250, owner 2026-11-28:
-- "please execute 1-5", the five event-tracking gaps).
--
-- run_position: which meeting of a run this event is (1, 2, 3 ...).
-- run_length:  how many meetings the run (a series) has.
--
-- Both are optional and both are labels the organizer writes. Neither carries
-- a person or a count of people: "Session 2 of 6" is about the run, not about
-- who came. A NULL is "not said", which every existing row keeps; the page
-- then shows nothing, or "Session 2" when only the number is set.
--
-- The CHECKs refuse zero, a negative number and anything over 999 at the
-- database, whatever wrote it. "A number above the count" spans two tables, so
-- the Worker refuses it (lib/session-number.ts); the database cannot.
--
-- Additive: two nullable columns, no default, no row rewritten.
--
-- Dry run before deploy: workers/oursharedevents/scripts/dry-run-0130-run-position.sql
--
-- Rollback: revert the Worker and leave both columns. The older Worker does
-- not read them. See ROLLBACK_PLAN.md, 0130.

ALTER TABLE events ADD COLUMN run_position INTEGER
  CHECK (run_position IS NULL OR (run_position >= 1 AND run_position <= 999));

ALTER TABLE event_series ADD COLUMN run_length INTEGER
  CHECK (run_length IS NULL OR (run_length >= 1 AND run_length <= 999));
