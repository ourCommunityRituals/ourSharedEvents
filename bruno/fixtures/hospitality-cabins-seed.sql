-- Hospitality practice cabins and bocce — staging fixture (test account, owner 2026-11-30).
--
-- A practice account shaped like a lakeshore cabin business in a rural tourism
-- town, three hours' reach from three states, that runs four lines of work
-- under one roof. Same pattern as the All of Us, Common Good and Reciprocity
-- practice trees: stand-in names for practice on staging only; no real
-- business is named here. Which prospect it stands in for is kept off this
-- public repository.
--
--   hospitality-co              the family business (owns the cabins and the courts)
--    ├── hospitality-cabins     events that bring guests to stay in the cabins
--    ├── hospitality-courts     filling its own courts: open nights and a league
--    ├── hospitality-rolling    portable 10 by 30 courts taken to host sites mid-week
--    └── hospitality-weekends   Wednesday-to-Sunday bocce weekends, season opener
--                             and closer, pop-up tournaments, trail days
--
-- A member of hospitality-co reaches all five brands (lib/brand-tree.ts); a
-- member of one venture reaches only that venture. Who is a member is the
-- owner's STAGING_TESTERS setting, never this file.
--
-- A RESEARCH CONTROL. This account is the rural control for the urban practice
-- accounts, so it is measured exactly the same way: poster scans by placement
-- and hour, counted, never who; the under-5 floor applies unchanged. Its
-- posters are named by the state they hang in, so a report reads "where guests
-- heard of it" as counts only. Timezone is America/Detroit (the real zone of a
-- southwest Michigan venue), which also exercises a non-Central event zone.
--
-- Events are synthetic and unpublished: off the landing list and the attendee
-- map. They sit in the same area cell as the CI brand fixture, so no real
-- address is implied. No person, no coordinates. The host-site venues of the
-- portable courts are generic ("Practice host: ...").
--
-- Poster art: each event's cover is one of the owner's photographs in
-- stock/art/, copied by the CI step below this seed to a fixed key in the
-- staging uploads bucket (events/<id>/cover.jpg).
--
-- Practice traffic: two past events carry poster scans, so their SharedReports
-- have numbers to show:
--   closer 2026  Illinois 10:00 x12, 14:00 x8; Wisconsin 10:00 x6, 14:00 x3
--                (withheld: "Fewer than 5"); Michigan 10:00 x9, 15:00 x5  = 43
--   rolling 2026 lawn sign 10:00 x7; bulletin board 10:00 x5             = 12
-- Scans are rows of the scan_placement_events grain the report reads
-- (OSE-1784); no person, no agent hash.
--
-- Applied by CI on staging only, after T1 has run the migrations:
--   node ../../scripts/ci/d1-seed-staging.mjs DB ../../bruno/fixtures/hospitality-cabins-seed.sql
-- Idempotent: every row is an upsert keyed on its fixed id or brand.

INSERT INTO brand_parents (brand_id, parent_brand_id) VALUES ('hospitality-cabins', 'hospitality-co')
ON CONFLICT(brand_id) DO UPDATE SET parent_brand_id = 'hospitality-co';
INSERT INTO brand_parents (brand_id, parent_brand_id) VALUES ('hospitality-courts', 'hospitality-co')
ON CONFLICT(brand_id) DO UPDATE SET parent_brand_id = 'hospitality-co';
INSERT INTO brand_parents (brand_id, parent_brand_id) VALUES ('hospitality-rolling', 'hospitality-co')
ON CONFLICT(brand_id) DO UPDATE SET parent_brand_id = 'hospitality-co';
INSERT INTO brand_parents (brand_id, parent_brand_id) VALUES ('hospitality-weekends', 'hospitality-co')
ON CONFLICT(brand_id) DO UPDATE SET parent_brand_id = 'hospitality-co';

-- The cabins and the courts belong to the parent; the portable courts' host
-- sites belong to hospitality-rolling.
INSERT INTO venues (id, brand_id, name) VALUES
  ('ven_40e01ace000000000000000000000001', 'hospitality-co', 'Hospitality Cabins'),
  ('ven_40e01ace000000000000000000000002', 'hospitality-co', 'Hospitality courts'),
  ('ven_40e01ace000000000000000000000003', 'hospitality-rolling', 'Practice host: community center lawn'),
  ('ven_40e01ace000000000000000000000004', 'hospitality-rolling', 'Practice host: senior center lawn')
ON CONFLICT(id) DO UPDATE SET brand_id = excluded.brand_id, name = excluded.name;

-- The events. One upsert shape for all: (id, brand, title, start, end, type, venue, cover).
INSERT INTO events (id, brand_id, title, slug, status, is_published, start_date, end_date, timezone,
                    data_class, h3_res7, host_venue_id, event_type_id, cover_image_url)
VALUES
  -- hospitality-cabins
  ('hsp-midweek-jun-2027', 'hospitality-cabins', 'Mid-week in the dunes: two nights, a bocce evening each night',
   'hsp-midweek-jun-2027', 'active', 0, '2027-06-13', '2027-06-17', 'America/Detroit',
   'synthetic', '872664c1affffff', 'ven_40e01ace000000000000000000000001', 'etr-gar-daytrip',
   '/api/v2/uploads/events/hsp-midweek-jun-2027/cover.jpg'),
  ('hsp-cabin-cookout-2027', 'hospitality-cabins', 'Cabin cookout and lawn games',
   'hsp-cabin-cookout-2027', 'active', 0, '2027-07-14', '2027-07-14', 'America/Detroit',
   'synthetic', '872664c1affffff', 'ven_40e01ace000000000000000000000001', 'etr-soc-cookout',
   '/api/v2/uploads/events/hsp-cabin-cookout-2027/cover.jpg'),
  -- hospitality-courts
  ('hsp-open-courts-2027', 'hospitality-courts', 'Open court nights (Tuesdays, all welcome)',
   'hsp-open-courts-2027', 'active', 0, '2027-05-04', '2027-09-28', 'America/Detroit',
   'synthetic', '872664c1affffff', 'ven_40e01ace000000000000000000000002', 'etr-rec-bocce',
   '/api/v2/uploads/events/hsp-open-courts-2027/cover.jpg'),
  ('hsp-courts-league-2027', 'hospitality-courts', 'Summer courts league: pools, then Gold and Silver',
   'hsp-courts-league-2027', 'active', 0, '2027-06-08', '2027-08-31', 'America/Detroit',
   'synthetic', '872664c1affffff', 'ven_40e01ace000000000000000000000002', 'etr-rec-bocce',
   '/api/v2/uploads/events/hsp-courts-league-2027/cover.jpg'),
  -- hospitality-rolling
  ('hsp-rolling-session-2026', 'hospitality-rolling', 'Portable courts: weekday session on the community center lawn',
   'hsp-rolling-session-2026', 'active', 0, '2026-10-07', '2026-10-07', 'America/Detroit',
   'synthetic', '872664c1affffff', 'ven_40e01ace000000000000000000000003', 'etr-rec-bocce',
   '/api/v2/uploads/events/hsp-rolling-session-2026/cover.jpg'),
  ('hsp-rolling-seniors-2027', 'hospitality-rolling', 'Portable courts: senior center morning session',
   'hsp-rolling-seniors-2027', 'active', 0, '2027-05-12', '2027-05-12', 'America/Detroit',
   'synthetic', '872664c1affffff', 'ven_40e01ace000000000000000000000004', 'etr-rec-bocce',
   '/api/v2/uploads/events/hsp-rolling-seniors-2027/cover.jpg'),
  -- hospitality-weekends
  ('hsp-closer-2026', 'hospitality-weekends', 'Season closer bocce weekend (Wednesday to Sunday)',
   'hsp-closer-2026', 'active', 0, '2026-09-23', '2026-09-27', 'America/Detroit',
   'synthetic', '872664c1affffff', 'ven_40e01ace000000000000000000000002', 'etr-rec-bocce',
   '/api/v2/uploads/events/hsp-closer-2026/cover.jpg'),
  ('hsp-opener-2027', 'hospitality-weekends', 'Season opener bocce smorgasbord (Wednesday to Sunday)',
   'hsp-opener-2027', 'active', 0, '2027-05-19', '2027-05-23', 'America/Detroit',
   'synthetic', '872664c1affffff', 'ven_40e01ace000000000000000000000002', 'etr-rec-bocce',
   '/api/v2/uploads/events/hsp-opener-2027/cover.jpg'),
  ('hsp-pop-up-2027', 'hospitality-weekends', 'Pop-up tournament: bring a friend, sign up at the court',
   'hsp-pop-up-2027', 'active', 0, '2027-07-24', '2027-07-24', 'America/Detroit',
   'synthetic', '872664c1affffff', 'ven_40e01ace000000000000000000000002', 'etr-rec-bocce',
   '/api/v2/uploads/events/hsp-pop-up-2027/cover.jpg'),
  ('hsp-trail-day-2027', 'hospitality-weekends', 'Between rounds: breweries, wineries and the dunes trail',
   'hsp-trail-day-2027', 'active', 0, '2027-07-25', '2027-07-25', 'America/Detroit',
   'synthetic', '872664c1affffff', 'ven_40e01ace000000000000000000000001', 'etr-gar-daytrip',
   '/api/v2/uploads/events/hsp-trail-day-2027/cover.jpg'),
  ('hsp-closer-2027', 'hospitality-weekends', 'Season closer bocce weekend (Wednesday to Sunday)',
   'hsp-closer-2027', 'active', 0, '2027-09-22', '2027-09-26', 'America/Detroit',
   'synthetic', '872664c1affffff', 'ven_40e01ace000000000000000000000002', 'etr-rec-bocce',
   '/api/v2/uploads/events/hsp-closer-2027/cover.jpg')
ON CONFLICT(id) DO UPDATE SET brand_id = excluded.brand_id, title = excluded.title,
  status = 'active', is_published = 0, start_date = excluded.start_date, end_date = excluded.end_date,
  timezone = 'America/Detroit', data_class = 'synthetic', h3_res7 = '872664c1affffff',
  host_venue_id = excluded.host_venue_id, event_type_id = excluded.event_type_id,
  cover_image_url = excluded.cover_image_url, venue_canonical_id = NULL, event_correlation_id = NULL;

-- ── Practice traffic: two past events, posters named by where they hang ──────
INSERT INTO poster_deployments (id, event_id, qr_token, placement_label) VALUES
  ('pd_hsp_closer_il', 'hsp-closer-2026', 'fx-hsp-closer-il', 'Illinois: south side hall poster'),
  ('pd_hsp_closer_wi', 'hsp-closer-2026', 'fx-hsp-closer-wi', 'Wisconsin: taproom board poster'),
  ('pd_hsp_closer_mi', 'hsp-closer-2026', 'fx-hsp-closer-mi', 'Michigan: local welcome board'),
  ('pd_hsp_rolling_sign', 'hsp-rolling-session-2026', 'fx-hsp-rolling-sign', 'Lawn sign'),
  ('pd_hsp_rolling_board', 'hsp-rolling-session-2026', 'fx-hsp-rolling-board', 'Community center bulletin board')
ON CONFLICT(id) DO UPDATE SET event_id = excluded.event_id, qr_token = excluded.qr_token,
  placement_label = excluded.placement_label;

-- Scan rows, one per scan, with fixed ids so a rerun replaces the same rows
-- (written out: D1 seeds hold no compound SELECT, OSE-2214).
INSERT OR REPLACE INTO scan_placement_events (id, event_id, poster_deployment_id, scan_bucket) VALUES
  ('spe_hsp_closer_il_10_1', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T10:00'),
  ('spe_hsp_closer_il_10_2', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T10:00'),
  ('spe_hsp_closer_il_10_3', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T10:00'),
  ('spe_hsp_closer_il_10_4', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T10:00'),
  ('spe_hsp_closer_il_10_5', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T10:00'),
  ('spe_hsp_closer_il_10_6', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T10:00'),
  ('spe_hsp_closer_il_10_7', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T10:00'),
  ('spe_hsp_closer_il_10_8', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T10:00'),
  ('spe_hsp_closer_il_10_9', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T10:00'),
  ('spe_hsp_closer_il_10_10', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T10:00'),
  ('spe_hsp_closer_il_10_11', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T10:00'),
  ('spe_hsp_closer_il_10_12', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T10:00'),
  ('spe_hsp_closer_il_14_1', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T14:00'),
  ('spe_hsp_closer_il_14_2', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T14:00'),
  ('spe_hsp_closer_il_14_3', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T14:00'),
  ('spe_hsp_closer_il_14_4', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T14:00'),
  ('spe_hsp_closer_il_14_5', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T14:00'),
  ('spe_hsp_closer_il_14_6', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T14:00'),
  ('spe_hsp_closer_il_14_7', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T14:00'),
  ('spe_hsp_closer_il_14_8', 'hsp-closer-2026', 'pd_hsp_closer_il', '2026-09-26T14:00'),
  ('spe_hsp_closer_wi_10_1', 'hsp-closer-2026', 'pd_hsp_closer_wi', '2026-09-26T10:00'),
  ('spe_hsp_closer_wi_10_2', 'hsp-closer-2026', 'pd_hsp_closer_wi', '2026-09-26T10:00'),
  ('spe_hsp_closer_wi_10_3', 'hsp-closer-2026', 'pd_hsp_closer_wi', '2026-09-26T10:00'),
  ('spe_hsp_closer_wi_10_4', 'hsp-closer-2026', 'pd_hsp_closer_wi', '2026-09-26T10:00'),
  ('spe_hsp_closer_wi_10_5', 'hsp-closer-2026', 'pd_hsp_closer_wi', '2026-09-26T10:00'),
  ('spe_hsp_closer_wi_10_6', 'hsp-closer-2026', 'pd_hsp_closer_wi', '2026-09-26T10:00'),
  ('spe_hsp_closer_wi_14_1', 'hsp-closer-2026', 'pd_hsp_closer_wi', '2026-09-26T14:00'),
  ('spe_hsp_closer_wi_14_2', 'hsp-closer-2026', 'pd_hsp_closer_wi', '2026-09-26T14:00'),
  ('spe_hsp_closer_wi_14_3', 'hsp-closer-2026', 'pd_hsp_closer_wi', '2026-09-26T14:00'),
  ('spe_hsp_closer_mi_10_1', 'hsp-closer-2026', 'pd_hsp_closer_mi', '2026-09-26T10:00'),
  ('spe_hsp_closer_mi_10_2', 'hsp-closer-2026', 'pd_hsp_closer_mi', '2026-09-26T10:00'),
  ('spe_hsp_closer_mi_10_3', 'hsp-closer-2026', 'pd_hsp_closer_mi', '2026-09-26T10:00'),
  ('spe_hsp_closer_mi_10_4', 'hsp-closer-2026', 'pd_hsp_closer_mi', '2026-09-26T10:00'),
  ('spe_hsp_closer_mi_10_5', 'hsp-closer-2026', 'pd_hsp_closer_mi', '2026-09-26T10:00'),
  ('spe_hsp_closer_mi_10_6', 'hsp-closer-2026', 'pd_hsp_closer_mi', '2026-09-26T10:00'),
  ('spe_hsp_closer_mi_10_7', 'hsp-closer-2026', 'pd_hsp_closer_mi', '2026-09-26T10:00'),
  ('spe_hsp_closer_mi_10_8', 'hsp-closer-2026', 'pd_hsp_closer_mi', '2026-09-26T10:00'),
  ('spe_hsp_closer_mi_10_9', 'hsp-closer-2026', 'pd_hsp_closer_mi', '2026-09-26T10:00'),
  ('spe_hsp_closer_mi_15_1', 'hsp-closer-2026', 'pd_hsp_closer_mi', '2026-09-26T15:00'),
  ('spe_hsp_closer_mi_15_2', 'hsp-closer-2026', 'pd_hsp_closer_mi', '2026-09-26T15:00'),
  ('spe_hsp_closer_mi_15_3', 'hsp-closer-2026', 'pd_hsp_closer_mi', '2026-09-26T15:00'),
  ('spe_hsp_closer_mi_15_4', 'hsp-closer-2026', 'pd_hsp_closer_mi', '2026-09-26T15:00'),
  ('spe_hsp_closer_mi_15_5', 'hsp-closer-2026', 'pd_hsp_closer_mi', '2026-09-26T15:00'),
  ('spe_hsp_rolling_sign_10_1', 'hsp-rolling-session-2026', 'pd_hsp_rolling_sign', '2026-10-07T10:00'),
  ('spe_hsp_rolling_sign_10_2', 'hsp-rolling-session-2026', 'pd_hsp_rolling_sign', '2026-10-07T10:00'),
  ('spe_hsp_rolling_sign_10_3', 'hsp-rolling-session-2026', 'pd_hsp_rolling_sign', '2026-10-07T10:00'),
  ('spe_hsp_rolling_sign_10_4', 'hsp-rolling-session-2026', 'pd_hsp_rolling_sign', '2026-10-07T10:00'),
  ('spe_hsp_rolling_sign_10_5', 'hsp-rolling-session-2026', 'pd_hsp_rolling_sign', '2026-10-07T10:00'),
  ('spe_hsp_rolling_sign_10_6', 'hsp-rolling-session-2026', 'pd_hsp_rolling_sign', '2026-10-07T10:00'),
  ('spe_hsp_rolling_sign_10_7', 'hsp-rolling-session-2026', 'pd_hsp_rolling_sign', '2026-10-07T10:00'),
  ('spe_hsp_rolling_board_10_1', 'hsp-rolling-session-2026', 'pd_hsp_rolling_board', '2026-10-07T10:00'),
  ('spe_hsp_rolling_board_10_2', 'hsp-rolling-session-2026', 'pd_hsp_rolling_board', '2026-10-07T10:00'),
  ('spe_hsp_rolling_board_10_3', 'hsp-rolling-session-2026', 'pd_hsp_rolling_board', '2026-10-07T10:00'),
  ('spe_hsp_rolling_board_10_4', 'hsp-rolling-session-2026', 'pd_hsp_rolling_board', '2026-10-07T10:00'),
  ('spe_hsp_rolling_board_10_5', 'hsp-rolling-session-2026', 'pd_hsp_rolling_board', '2026-10-07T10:00');

-- When the report was materialized (the builder reads only MAX(computed_at)).
INSERT INTO scan_aggregates (id, event_id, bucket_date, bucket_hour, total_scans, distinct_agent_hashes, computed_at)
VALUES ('sa-hsp-closer-2026', 'hsp-closer-2026', '2026-09-26', NULL, 43, 0, datetime('now')),
       ('sa-hsp-rolling-session-2026', 'hsp-rolling-session-2026', '2026-10-07', NULL, 12, 0, datetime('now'))
ON CONFLICT(id) DO UPDATE SET total_scans = excluded.total_scans, computed_at = datetime('now');

-- OSE-2036: a live row is a verified row (active <=> qr_verified = 1), as every
-- door in the Worker writes it. Gate: workers/oursharedevents/tests/seed-live-rows-verified.spec.ts
UPDATE events SET qr_verified = CASE WHEN status = 'active' THEN 1 ELSE 0 END
 WHERE id IN ('hsp-midweek-jun-2027', 'hsp-cabin-cookout-2027', 'hsp-open-courts-2027', 'hsp-courts-league-2027', 'hsp-rolling-session-2026', 'hsp-rolling-seniors-2027', 'hsp-closer-2026', 'hsp-opener-2027', 'hsp-pop-up-2027', 'hsp-trail-day-2027', 'hsp-closer-2027');
