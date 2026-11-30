-- Reciprocity practice neighborhood tavern — staging fixture (test account, owner 2026-11-27).
--
-- A practice account shaped like a neighborhood bar that runs its own nights:
-- monthly trivia and karaoke, live music, a pinball league and bocce on the
-- patio, a holiday craft fair, and charity nights with local causes. Same
-- pattern as the Common Good and All of Us practice trees: stand-in names for
-- practice on staging only; no real business is named here. Which prospect it
-- stands in for is kept off this public repository.
--
--   reciprocity-house          the bar itself (runs its seasonal specials)
--    ├── reciprocity-nights     trivia, karaoke and live music
--    ├── reciprocity-leagues    the pinball league and patio bocce
--    └── reciprocity-giving     charity nights and donation drives
--
-- A member of reciprocity-house reaches all four brands (lib/brand-tree.ts); a
-- member of one venture reaches only that venture. Who is a member is the
-- owner's STAGING_TESTERS setting, never this file.
--
-- Events are synthetic and unpublished: off the landing list and the attendee
-- map. They sit in the same area cell as the CI brand fixture, so no real
-- address is implied. No person, no coordinates.
--
-- Poster art: each event's cover is one of the owner's photographs in
-- stock/art/, copied by the CI step below this seed to a fixed key in the
-- staging uploads bucket (events/<id>/cover.jpg). The path is set here, so a
-- rerun writes the same row and the same object.
--
-- Practice traffic: two past nights carry poster scans, so their SharedReports
-- have numbers to show. Every poster hour is 5 or more, so nothing is withheld
-- by the under-5 floor except where noted. Scans are rows of the
-- scan_placement_events grain the report reads (OSE-1784); no person, no
-- agent hash.
--
-- Applied by CI on staging only, after T1 has run the migrations:
--   node ../../scripts/ci/d1-seed-staging.mjs DB ../../bruno/fixtures/reciprocity-house-seed.sql
-- Idempotent: every row is an upsert keyed on its fixed id or brand.

-- Renamed 30 Nov 2026 (owner's name pick). Events and venues keep their ids, so
-- the upserts below move them to the new brands; the old tree rows go here.
DELETE FROM brand_parents WHERE brand_id IN ('larkspur-nights', 'larkspur-leagues', 'larkspur-giving');

INSERT INTO brand_parents (brand_id, parent_brand_id) VALUES ('reciprocity-nights', 'reciprocity-house')
ON CONFLICT(brand_id) DO UPDATE SET parent_brand_id = 'reciprocity-house';
INSERT INTO brand_parents (brand_id, parent_brand_id) VALUES ('reciprocity-leagues', 'reciprocity-house')
ON CONFLICT(brand_id) DO UPDATE SET parent_brand_id = 'reciprocity-house';
INSERT INTO brand_parents (brand_id, parent_brand_id) VALUES ('reciprocity-giving', 'reciprocity-house')
ON CONFLICT(brand_id) DO UPDATE SET parent_brand_id = 'reciprocity-house';

-- The bar, a venue the parent owns. Every event below is held there.
INSERT INTO venues (id, brand_id, name) VALUES
  ('ven_1a45b0e7a7e000000000000000000001', 'reciprocity-house', 'Reciprocity Public House')
ON CONFLICT(id) DO UPDATE SET brand_id = 'reciprocity-house', name = 'Reciprocity Public House';

-- The events. One upsert shape for all: (id, brand, title, start, end, type, cover).
-- event_type_id is the nearest type in event_type_registry; gaps are listed in
-- the PR (no bingo, pinball league or charity-night type yet).
INSERT INTO events (id, brand_id, title, slug, status, is_published, start_date, end_date, timezone,
                    data_class, h3_res7, host_venue_id, event_type_id, cover_image_url)
VALUES
  -- reciprocity-nights
  ('lks-trivia-nov-2026', 'reciprocity-nights', 'First Wednesday trivia (free, prizes for the top three teams)',
   'lks-trivia-nov-2026', 'active', 0, '2026-11-04', '2026-11-04', 'America/Chicago',
   'synthetic', '872664c1affffff', 'ven_1a45b0e7a7e000000000000000000001', 'etr-ent-trivia',
   '/api/v2/uploads/events/lks-trivia-nov-2026/cover.jpg'),
  ('lks-trivia-holiday-2027', 'reciprocity-nights', 'Holiday movie trivia',
   'lks-trivia-holiday-2027', 'active', 0, '2027-12-15', '2027-12-15', 'America/Chicago',
   'synthetic', '872664c1affffff', 'ven_1a45b0e7a7e000000000000000000001', 'etr-ent-trivia',
   '/api/v2/uploads/events/lks-trivia-holiday-2027/cover.jpg'),
  ('lks-karaoke-2027', 'reciprocity-nights', 'Monthly karaoke night',
   'lks-karaoke-2027', 'active', 0, '2027-01-20', '2027-01-20', 'America/Chicago',
   'synthetic', '872664c1affffff', 'ven_1a45b0e7a7e000000000000000000001', 'etr-ent-karaoke',
   '/api/v2/uploads/events/lks-karaoke-2027/cover.jpg'),
  ('lks-vinyl-night-2027', 'reciprocity-nights', 'Vinyl DJ night: punk and new wave',
   'lks-vinyl-night-2027', 'active', 0, '2027-02-13', '2027-02-13', 'America/Chicago',
   'synthetic', '872664c1affffff', 'ven_1a45b0e7a7e000000000000000000001', 'etr-art-music',
   '/api/v2/uploads/events/lks-vinyl-night-2027/cover.jpg'),
  -- reciprocity-leagues
  ('lks-pinball-league-2027', 'reciprocity-leagues', 'Pinball league: spring season (2nd and 4th Thursdays)',
   'lks-pinball-league-2027', 'active', 0, '2027-03-11', '2027-05-27', 'America/Chicago',
   'synthetic', '872664c1affffff', 'ven_1a45b0e7a7e000000000000000000001', 'etr-ent-gamenight',
   '/api/v2/uploads/events/lks-pinball-league-2027/cover.jpg'),
  ('lks-bocce-patio-2027', 'reciprocity-leagues', 'Patio bocce tournament',
   'lks-bocce-patio-2027', 'active', 0, '2027-06-12', '2027-06-12', 'America/Chicago',
   'synthetic', '872664c1affffff', 'ven_1a45b0e7a7e000000000000000000001', 'etr-rec-bocce',
   '/api/v2/uploads/events/lks-bocce-patio-2027/cover.jpg'),
  -- reciprocity-giving
  ('lks-pantry-drive-2026', 'reciprocity-giving', 'Fill the pantry: donation drive night',
   'lks-pantry-drive-2026', 'active', 0, '2026-10-16', '2026-10-16', 'America/Chicago',
   'synthetic', '872664c1affffff', 'ven_1a45b0e7a7e000000000000000000001', 'etr-vol-fooddrive',
   '/api/v2/uploads/events/lks-pantry-drive-2026/cover.jpg'),
  ('lks-keg-rescue-2027', 'reciprocity-giving', 'Drain the keg for an animal rescue',
   'lks-keg-rescue-2027', 'active', 0, '2027-03-26', '2027-03-26', 'America/Chicago',
   'synthetic', '872664c1affffff', 'ven_1a45b0e7a7e000000000000000000001', 'etr-fnd-auction',
   '/api/v2/uploads/events/lks-keg-rescue-2027/cover.jpg'),
  -- reciprocity-house (the bar's own seasonal specials)
  ('lks-craft-fair-2027', 'reciprocity-house', 'Holiday craft fair: local makers and holiday movies',
   'lks-craft-fair-2027', 'active', 0, '2027-12-11', '2027-12-11', 'America/Chicago',
   'synthetic', '872664c1affffff', 'ven_1a45b0e7a7e000000000000000000001', 'etr-mkt-craft',
   '/api/v2/uploads/events/lks-craft-fair-2027/cover.jpg'),
  ('lks-sweater-bingo-2027', 'reciprocity-house', 'Ugly sweater bingo',
   'lks-sweater-bingo-2027', 'active', 0, '2027-12-19', '2027-12-19', 'America/Chicago',
   'synthetic', '872664c1affffff', 'ven_1a45b0e7a7e000000000000000000001', 'etr-ent-gamenight',
   '/api/v2/uploads/events/lks-sweater-bingo-2027/cover.jpg')
ON CONFLICT(id) DO UPDATE SET brand_id = excluded.brand_id, title = excluded.title,
  status = 'active', is_published = 0, start_date = excluded.start_date, end_date = excluded.end_date,
  data_class = 'synthetic', h3_res7 = '872664c1affffff',
  host_venue_id = 'ven_1a45b0e7a7e000000000000000000001', event_type_id = excluded.event_type_id,
  cover_image_url = excluded.cover_image_url, venue_canonical_id = NULL, event_correlation_id = NULL;

-- ── Practice traffic: two past nights, two posters each ─────────────────────
INSERT INTO poster_deployments (id, event_id, qr_token, placement_label) VALUES
  ('pd_lks_trivia_door',  'lks-trivia-nov-2026',   'fx-lks-trivia-door',  'Front door'),
  ('pd_lks_trivia_table', 'lks-trivia-nov-2026',   'fx-lks-trivia-table', 'Table tents'),
  ('pd_lks_pantry_door',  'lks-pantry-drive-2026', 'fx-lks-pantry-door',  'Front door'),
  ('pd_lks_pantry_board', 'lks-pantry-drive-2026', 'fx-lks-pantry-board', 'Neighborhood board')
ON CONFLICT(id) DO UPDATE SET event_id = excluded.event_id, qr_token = excluded.qr_token,
  placement_label = excluded.placement_label;

-- Scan rows, one per scan, with fixed ids so a rerun replaces the same rows
-- (written out: D1 seeds hold no compound SELECT, OSE-2214).
--   trivia  door  19:00 x14, 20:00 x6   table 19:00 x9, 20:00 x11, 21:00 x3 (withheld)
--   pantry  door  18:00 x8,  19:00 x12  board 18:00 x5
INSERT OR REPLACE INTO scan_placement_events (id, event_id, poster_deployment_id, scan_bucket) VALUES
  ('spe_lks_trivia_door_19_1', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T19:00'),
  ('spe_lks_trivia_door_19_2', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T19:00'),
  ('spe_lks_trivia_door_19_3', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T19:00'),
  ('spe_lks_trivia_door_19_4', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T19:00'),
  ('spe_lks_trivia_door_19_5', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T19:00'),
  ('spe_lks_trivia_door_19_6', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T19:00'),
  ('spe_lks_trivia_door_19_7', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T19:00'),
  ('spe_lks_trivia_door_19_8', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T19:00'),
  ('spe_lks_trivia_door_19_9', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T19:00'),
  ('spe_lks_trivia_door_19_10', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T19:00'),
  ('spe_lks_trivia_door_19_11', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T19:00'),
  ('spe_lks_trivia_door_19_12', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T19:00'),
  ('spe_lks_trivia_door_19_13', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T19:00'),
  ('spe_lks_trivia_door_19_14', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T19:00'),
  ('spe_lks_trivia_door_20_1', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T20:00'),
  ('spe_lks_trivia_door_20_2', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T20:00'),
  ('spe_lks_trivia_door_20_3', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T20:00'),
  ('spe_lks_trivia_door_20_4', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T20:00'),
  ('spe_lks_trivia_door_20_5', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T20:00'),
  ('spe_lks_trivia_door_20_6', 'lks-trivia-nov-2026', 'pd_lks_trivia_door', '2026-11-04T20:00'),
  ('spe_lks_trivia_table_19_1', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T19:00'),
  ('spe_lks_trivia_table_19_2', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T19:00'),
  ('spe_lks_trivia_table_19_3', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T19:00'),
  ('spe_lks_trivia_table_19_4', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T19:00'),
  ('spe_lks_trivia_table_19_5', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T19:00'),
  ('spe_lks_trivia_table_19_6', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T19:00'),
  ('spe_lks_trivia_table_19_7', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T19:00'),
  ('spe_lks_trivia_table_19_8', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T19:00'),
  ('spe_lks_trivia_table_19_9', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T19:00'),
  ('spe_lks_trivia_table_20_1', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T20:00'),
  ('spe_lks_trivia_table_20_2', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T20:00'),
  ('spe_lks_trivia_table_20_3', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T20:00'),
  ('spe_lks_trivia_table_20_4', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T20:00'),
  ('spe_lks_trivia_table_20_5', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T20:00'),
  ('spe_lks_trivia_table_20_6', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T20:00'),
  ('spe_lks_trivia_table_20_7', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T20:00'),
  ('spe_lks_trivia_table_20_8', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T20:00'),
  ('spe_lks_trivia_table_20_9', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T20:00'),
  ('spe_lks_trivia_table_20_10', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T20:00'),
  ('spe_lks_trivia_table_20_11', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T20:00'),
  ('spe_lks_trivia_table_21_1', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T21:00'),
  ('spe_lks_trivia_table_21_2', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T21:00'),
  ('spe_lks_trivia_table_21_3', 'lks-trivia-nov-2026', 'pd_lks_trivia_table', '2026-11-04T21:00'),
  ('spe_lks_pantry_door_18_1', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T18:00'),
  ('spe_lks_pantry_door_18_2', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T18:00'),
  ('spe_lks_pantry_door_18_3', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T18:00'),
  ('spe_lks_pantry_door_18_4', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T18:00'),
  ('spe_lks_pantry_door_18_5', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T18:00'),
  ('spe_lks_pantry_door_18_6', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T18:00'),
  ('spe_lks_pantry_door_18_7', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T18:00'),
  ('spe_lks_pantry_door_18_8', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T18:00'),
  ('spe_lks_pantry_door_19_1', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T19:00'),
  ('spe_lks_pantry_door_19_2', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T19:00'),
  ('spe_lks_pantry_door_19_3', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T19:00'),
  ('spe_lks_pantry_door_19_4', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T19:00'),
  ('spe_lks_pantry_door_19_5', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T19:00'),
  ('spe_lks_pantry_door_19_6', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T19:00'),
  ('spe_lks_pantry_door_19_7', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T19:00'),
  ('spe_lks_pantry_door_19_8', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T19:00'),
  ('spe_lks_pantry_door_19_9', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T19:00'),
  ('spe_lks_pantry_door_19_10', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T19:00'),
  ('spe_lks_pantry_door_19_11', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T19:00'),
  ('spe_lks_pantry_door_19_12', 'lks-pantry-drive-2026', 'pd_lks_pantry_door', '2026-10-16T19:00'),
  ('spe_lks_pantry_board_18_1', 'lks-pantry-drive-2026', 'pd_lks_pantry_board', '2026-10-16T18:00'),
  ('spe_lks_pantry_board_18_2', 'lks-pantry-drive-2026', 'pd_lks_pantry_board', '2026-10-16T18:00'),
  ('spe_lks_pantry_board_18_3', 'lks-pantry-drive-2026', 'pd_lks_pantry_board', '2026-10-16T18:00'),
  ('spe_lks_pantry_board_18_4', 'lks-pantry-drive-2026', 'pd_lks_pantry_board', '2026-10-16T18:00'),
  ('spe_lks_pantry_board_18_5', 'lks-pantry-drive-2026', 'pd_lks_pantry_board', '2026-10-16T18:00');

-- When the report was materialized (the builder reads only MAX(computed_at)).
INSERT INTO scan_aggregates (id, event_id, bucket_date, bucket_hour, total_scans, distinct_agent_hashes, computed_at)
VALUES ('sa-lks-trivia-nov-2026', 'lks-trivia-nov-2026', '2026-11-04', NULL, 43, 0, datetime('now')),
       ('sa-lks-pantry-drive-2026', 'lks-pantry-drive-2026', '2026-10-16', NULL, 25, 0, datetime('now'))
ON CONFLICT(id) DO UPDATE SET total_scans = excluded.total_scans, computed_at = datetime('now');

-- OSE-2036: a live row is a verified row (active <=> qr_verified = 1), as every
-- door in the Worker writes it. Run on every pass, so a row seeded before the
-- rule is corrected too. Gate: workers/oursharedevents/tests/seed-live-rows-verified.spec.ts
UPDATE events SET qr_verified = CASE WHEN status = 'active' THEN 1 ELSE 0 END
 WHERE id IN ('lks-trivia-nov-2026', 'lks-trivia-holiday-2027', 'lks-karaoke-2027', 'lks-vinyl-night-2027',
              'lks-pinball-league-2027', 'lks-bocce-patio-2027', 'lks-pantry-drive-2026',
              'lks-keg-rescue-2027', 'lks-craft-fair-2027', 'lks-sweater-bingo-2027');
