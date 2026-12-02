-- Common Good practice circus school — staging fixture (test account, owner 2026-11-27).
--
-- A practice account shaped like a small circus arts school: weekly classes
-- for kids, teens and adults, programs run inside schools, and birthday
-- parties at the studio. Same pattern as the All of Us practice tree
-- (lakeside-brand-tree-seed.sql): stand-in names for practice on staging
-- only; no real business is named here. Which prospect it stands in for is
-- kept off this public repository.
--
--   common-good-circus          the school itself (runs its own showcases)
--    ├── common-good-classes    weekly class sessions at the studio
--    ├── common-good-schools    residencies and after-school programs, on site
--    └── common-good-parties    birthday parties at the studio
--
-- A member of common-good-circus reaches all four brands (lib/brand-tree.ts); a
-- member of one venture reaches only that venture. Who is a member is the
-- owner's STAGING_TESTERS setting, never this file.
--
-- Events are synthetic and unpublished: off the landing list and the attendee
-- map. They sit in the same area cell as the CI brand fixture, so no real
-- address is implied. No person, no coordinates, no scans.
--
-- Applied by CI on staging only, after T1 has run the migrations:
--   node ../../scripts/ci/d1-seed-staging.mjs DB ../../bruno/fixtures/common-good-circus-seed.sql
-- Idempotent: every row is an upsert keyed on its fixed id or brand.

-- Renamed 30 Nov 2026 (owner's name pick). Events and venues keep their ids, so
-- the upserts below move them to the new brands; the old tree rows go here.
DELETE FROM brand_parents WHERE brand_id IN ('meadowlark-classes', 'meadowlark-schools', 'meadowlark-parties');

INSERT INTO brand_parents (brand_id, parent_brand_id) VALUES ('common-good-classes', 'common-good-circus')
ON CONFLICT(brand_id) DO UPDATE SET parent_brand_id = 'common-good-circus';
INSERT INTO brand_parents (brand_id, parent_brand_id) VALUES ('common-good-schools', 'common-good-circus')
ON CONFLICT(brand_id) DO UPDATE SET parent_brand_id = 'common-good-circus';
INSERT INTO brand_parents (brand_id, parent_brand_id) VALUES ('common-good-parties', 'common-good-circus')
ON CONFLICT(brand_id) DO UPDATE SET parent_brand_id = 'common-good-circus';

-- The studio, a venue the school owns. Classes, parties and showcases are held
-- there; school programs are not (they run at the schools).
INSERT INTO venues (id, brand_id, name) VALUES
  ('ven_3ead0a12c1c000000000000000000001', 'common-good-circus', 'Common Good Circus Studio')
ON CONFLICT(id) DO UPDATE SET brand_id = 'common-good-circus', name = 'Common Good Circus Studio';

-- Weekly class sessions (one event per session).
INSERT INTO events (id, brand_id, title, slug, status, is_published, start_date, end_date, timezone, data_class, h3_res7, host_venue_id)
VALUES ('mdl-classes-winter-2027', 'common-good-classes', 'Winter class session: aerials, acrobatics, juggling and more',
        'mdl-classes-winter-2027', 'active', 0, '2027-01-09', '2027-03-13', 'America/Chicago', 'synthetic',
        '872664c1affffff', 'ven_3ead0a12c1c000000000000000000001')
ON CONFLICT(id) DO UPDATE SET brand_id = 'common-good-classes', status = 'active', is_published = 0,
  data_class = 'synthetic', h3_res7 = '872664c1affffff', host_venue_id = 'ven_3ead0a12c1c000000000000000000001',
  venue_canonical_id = NULL, event_correlation_id = NULL;

INSERT INTO events (id, brand_id, title, slug, status, is_published, start_date, end_date, timezone, data_class, h3_res7, host_venue_id)
VALUES ('mdl-classes-spring-2027', 'common-good-classes', 'Spring class session: intro to circus, wheel, stilts and unicycle',
        'mdl-classes-spring-2027', 'active', 0, '2027-04-03', '2027-05-29', 'America/Chicago', 'synthetic',
        '872664c1affffff', 'ven_3ead0a12c1c000000000000000000001')
ON CONFLICT(id) DO UPDATE SET brand_id = 'common-good-classes', status = 'active', is_published = 0,
  data_class = 'synthetic', h3_res7 = '872664c1affffff', host_venue_id = 'ven_3ead0a12c1c000000000000000000001',
  venue_canonical_id = NULL, event_correlation_id = NULL;

-- A school residency (held at the school, so no studio venue).
INSERT INTO events (id, brand_id, title, slug, status, is_published, start_date, end_date, timezone, data_class, h3_res7)
VALUES ('mdl-schools-residency-2027', 'common-good-schools', 'Circus at school: spring residency',
        'mdl-schools-residency-2027', 'active', 0, '2027-02-01', '2027-05-14', 'America/Chicago', 'synthetic',
        '872664c1affffff')
ON CONFLICT(id) DO UPDATE SET brand_id = 'common-good-schools', status = 'active', is_published = 0,
  data_class = 'synthetic', h3_res7 = '872664c1affffff', host_venue_id = NULL,
  venue_canonical_id = NULL, event_correlation_id = NULL;

-- A birthday party at the studio.
INSERT INTO events (id, brand_id, title, slug, status, is_published, start_date, end_date, timezone, data_class, h3_res7, host_venue_id)
VALUES ('mdl-parties-birthday-2027', 'common-good-parties', 'Circus birthday party (practice booking)',
        'mdl-parties-birthday-2027', 'active', 0, '2027-01-23', '2027-01-23', 'America/Chicago', 'synthetic',
        '872664c1affffff', 'ven_3ead0a12c1c000000000000000000001')
ON CONFLICT(id) DO UPDATE SET brand_id = 'common-good-parties', status = 'active', is_published = 0,
  data_class = 'synthetic', h3_res7 = '872664c1affffff', host_venue_id = 'ven_3ead0a12c1c000000000000000000001',
  venue_canonical_id = NULL, event_correlation_id = NULL;

-- The school's own end-of-season student showcase.
INSERT INTO events (id, brand_id, title, slug, status, is_published, start_date, end_date, timezone, data_class, h3_res7, host_venue_id)
VALUES ('mdl-showcase-spring-2027', 'common-good-circus', 'Spring student showcase',
        'mdl-showcase-spring-2027', 'active', 0, '2027-05-30', '2027-05-30', 'America/Chicago', 'synthetic',
        '872664c1affffff', 'ven_3ead0a12c1c000000000000000000001')
ON CONFLICT(id) DO UPDATE SET brand_id = 'common-good-circus', status = 'active', is_published = 0,
  data_class = 'synthetic', h3_res7 = '872664c1affffff', host_venue_id = 'ven_3ead0a12c1c000000000000000000001',
  venue_canonical_id = NULL, event_correlation_id = NULL;

-- OSE-2036: a live row is a verified row (active <=> qr_verified = 1), as every
-- door in the Worker writes it. Run on every pass, so a row seeded before the
-- rule is corrected too. Gate: workers/oursharedevents/tests/seed-live-rows-verified.spec.ts
UPDATE events SET qr_verified = CASE WHEN status = 'active' THEN 1 ELSE 0 END
 WHERE id IN ('mdl-classes-winter-2027', 'mdl-classes-spring-2027', 'mdl-schools-residency-2027',
              'mdl-parties-birthday-2027', 'mdl-showcase-spring-2027');
