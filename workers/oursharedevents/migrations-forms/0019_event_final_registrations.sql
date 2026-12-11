-- Migration 0019: the frozen registration count of an ended event (retention after the event).
-- Counts only: the event id, the placement the registrations came through, how many, and the
-- day it was frozen. No name, email, hash or id of a person. One write: the nightly batch
-- freezes an event once, in the same transaction that deletes its registration rows, and
-- nothing may change a row afterwards. Readers use these rows when they exist and the live
-- rows when they do not, never both.

CREATE TABLE IF NOT EXISTS event_final_registrations (
  event_id            TEXT NOT NULL,
  source_placement_id TEXT NOT NULL DEFAULT '',
  n                   INTEGER NOT NULL,
  frozen_day          TEXT NOT NULL,
  PRIMARY KEY (event_id, source_placement_id)
);

CREATE TRIGGER IF NOT EXISTS event_final_registrations_no_update
BEFORE UPDATE ON event_final_registrations
BEGIN
  SELECT RAISE(ABORT, 'event_final_registrations is write-once');
END;

-- Write-once also means no delete and no replace. INSERT OR REPLACE skips the delete trigger,
-- so an insert onto an existing key is refused before the conflict is resolved.
CREATE TRIGGER IF NOT EXISTS event_final_registrations_no_delete
BEFORE DELETE ON event_final_registrations
BEGIN
  SELECT RAISE(ABORT, 'event_final_registrations is write-once');
END;

CREATE TRIGGER IF NOT EXISTS event_final_registrations_no_replace
BEFORE INSERT ON event_final_registrations
WHEN EXISTS (
  SELECT 1 FROM event_final_registrations
   WHERE event_id = NEW.event_id AND source_placement_id = NEW.source_placement_id
)
BEGIN
  SELECT RAISE(ABORT, 'event_final_registrations is write-once');
END;
