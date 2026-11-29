-- Migration 0134: referee seats on a competition (Part of OSE-2239, the first
-- slice of the referee add-on; leagues proposal section 7).
--
-- A league that has the referee add-on gives each of its referees a seat. A
-- seat is a number and a one-way code. The referee types the code on the
-- referee screen (/referee) and enters scores for that league's matches. No
-- account is needed: the code alone is enough (owner, 2026-11-29).
--
--   brand_addon_grants        add-ons a brand has been given, after 'skins'.
--                             Same shape as brand_addons (0121), but the
--                             add-on list lives in src/lib/brand-addons.ts,
--                             not in a CHECK, so a later add-on needs no
--                             table rebuild (the 0125 stage-kind precedent).
--                             'skins' stays in brand_addons.
--   referee_seats             one seat: its competition, its number (1, 2, 3
--                             ...), the SHA-256 of its code, and when it was
--                             made and taken back. The code itself is shown
--                             once, to the organizer, and never stored.
--   fixture_results.entered_seat
--                             the seat that entered a referee's score. NULL
--                             for a host's score.
--
-- NEVER WHO. A seat has no name, no label, no contact and no account. The
-- organizer cannot type a name into it: there is no text field. Who holds a
-- seat is known only to the league, outside this database. A named referee
-- profile on ourWKRP (OW-236) is a separate, later piece that needs its own
-- data link first. A referee is league staff, not an attendee, and adult
-- officials only: the organizer confirms 18+ when making a seat.
--
-- Additive only: two tables, one nullable column, one index. No existing row
-- changes, no table is dropped.
--
-- Rollback: revert the Worker and leave them. The older Worker reads none of
-- them. See ROLLBACK_PLAN.md, 0134.

CREATE TABLE IF NOT EXISTS brand_addon_grants (
  brand_id   TEXT NOT NULL,
  addon      TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  granted_by TEXT NOT NULL CHECK (granted_by IN ('platform')),
  PRIMARY KEY (brand_id, addon)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS referee_seats (
  id              TEXT    PRIMARY KEY CHECK (id GLOB 'rfs_*' AND length(id) = 36 AND substr(id, 5) NOT GLOB '*[^0-9a-f]*'),
  competition_id  TEXT    NOT NULL REFERENCES competitions(id),
  seat_no         INTEGER NOT NULL CHECK (seat_no BETWEEN 1 AND 99),
  code_hash       TEXT    NOT NULL UNIQUE CHECK (length(code_hash) = 64),
  created_at      TEXT    NOT NULL,
  revoked_at      TEXT,
  UNIQUE (competition_id, seat_no)
);

CREATE INDEX IF NOT EXISTS idx_referee_seats_competition ON referee_seats(competition_id);

ALTER TABLE fixture_results ADD COLUMN entered_seat TEXT REFERENCES referee_seats(id);
