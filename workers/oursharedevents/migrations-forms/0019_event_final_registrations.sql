-- Migration 0019: the frozen registration count of an ended event (retention after the event).
-- Counts only: the event id, the placement the registrations came through, how many, and the
-- day it was frozen. No name, email, hash or id of a person. One write: the nightly batch
-- freezes an event once, in the same batch that deletes its registration rows (INSERT ... SELECT
-- only when no frozen row exists). Readers use these rows when they exist and the live rows
-- when they do not, never both.
--
-- Write-once is held in the application and by tests, not by D1 triggers: migration 0025
-- removed triggers because wrangler's migration parser breaks on `;` inside a trigger body.
-- tests/retention-after-event.spec.ts scans src for any update, delete or replace of this table.

CREATE TABLE IF NOT EXISTS event_final_registrations (
  event_id            TEXT NOT NULL,
  source_placement_id TEXT NOT NULL DEFAULT '',
  n                   INTEGER NOT NULL,
  frozen_day          TEXT NOT NULL,
  PRIMARY KEY (event_id, source_placement_id)
);
