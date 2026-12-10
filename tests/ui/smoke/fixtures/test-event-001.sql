-- test-event-001 — the shared staging test event, seeded on purpose (OSE-1419).
--
-- Apply (staging, and before any fixture that hangs rows off this event):
--   cd workers/oursharedevents
--   npx wrangler d1 execute DB --env staging --remote \
--     --file ../../tests/ui/smoke/fixtures/test-event-001.sql
--
-- WHY THIS EXISTS
-- Migration 0013 used to be the only thing that created test-event-001, and it
-- ran on every database, production included. Migration 0086 now removes the row
-- wherever nothing references it, so a fresh database (and production) starts
-- with zero events. Every consumer that needs the event (the T3 Bruno covenant,
-- pages and sharedreport collections, the T4 form E2E, the local launch-story
-- fixture) now gets it from this file instead, and the CI step that applies it
-- is NOT continue-on-error: a missing event fails at the seed, by name, instead
-- of as a confusing 404 three steps later.
--
-- Same id, title and venue as 0013, so every existing assertion keeps its target.
-- data_class='synthetic' marks it as CI test data (events CHECK, migration 0052).
-- Upsert keyed on the id only: if the row exists (staging's copy from 0013, which
-- 0052 defaulted to 'production'), the only change is data_class -> 'synthetic';
-- title, dates and geo stay as they are. Any other conflict, such as another
-- event holding the slug, is NOT swallowed: the statement fails and so does the
-- CI step that applies it. Idempotent. Never apply to production.

INSERT INTO events (
  id, brand_id, title, slug, status,
  description, location, start_date, end_date, timezone, data_class
) VALUES (
  'test-event-001',
  'root',
  'Community Game Night',
  'community-game-night',
  'active',
  'Weekly game night on Chicago''s Southside. Board games, card games, and good company.',
  'Beverly Arts Center, Chicago IL',
  '2026-05-01',
  '2026-05-01',
  'America/Chicago',
  'synthetic'
)
ON CONFLICT(id) DO UPDATE SET data_class = 'synthetic';

-- test-event-upcoming: the shared event that has NOT happened yet (2099), so
-- registration requests have a target that is open. test-event-001 above has
-- ended, which is the case a registration for a past event is refused on
-- (owner 2026-12-09). Same shape as test-event-001; synthetic CI data only.
INSERT INTO events (
  id, brand_id, title, slug, status,
  description, location, start_date, end_date, timezone, data_class
) VALUES (
  'test-event-upcoming',
  'root',
  'Community Game Night (upcoming)',
  'community-game-night-upcoming',
  'active',
  'Upcoming synthetic event for registration checks.',
  'Beverly Arts Center, Chicago IL',
  '2099-05-01',
  '2099-05-01',
  'America/Chicago',
  'synthetic'
)
ON CONFLICT(id) DO UPDATE SET data_class = 'synthetic';

-- Its short code (OSE-1684), so the staging short-code journey has one to open.
-- Staging already has W8RH3K; a fresh database gets it here. OR IGNORE: an event
-- keeps the code it has (event_id is UNIQUE), and this never changes it.
INSERT OR IGNORE INTO event_codes (code, event_id) VALUES ('W8RH3K', 'test-event-001');
-- The same for the upcoming event, so its sign-up code can be walked (a past
-- event's sign-up link no longer reaches a form). Letters from the code alphabet.
INSERT OR IGNORE INTO event_codes (code, event_id) VALUES ('U9PCMG', 'test-event-upcoming');

-- OSE-2036: a live row is a verified row (active <=> qr_verified = 1), as every
-- door in the Worker writes it. Run on every pass, so a row seeded before the
-- rule is corrected too. Gate: workers/oursharedevents/tests/seed-live-rows-verified.spec.ts
UPDATE events SET qr_verified = CASE WHEN status = 'active' THEN 1 ELSE 0 END
 WHERE id IN ('test-event-001', 'test-event-upcoming');
