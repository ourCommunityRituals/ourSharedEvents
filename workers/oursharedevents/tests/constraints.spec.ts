/**
 * QA Constraint Verification Tests — validates D1 schema enforcement.
 *
 * Gates:
 *   QA-1. Idempotency: re-run all migrations — zero errors, zero duplicate tables
 *   QA-2. Foreign key enforcement: INSERT with invalid references fails
 *   QA-3. UNIQUE constraints: duplicate slug, qr_token rejected
 *   QA-4. scan_aggregates empty on fresh deploy
 *   QA-5. Production DB isolation: binding mismatch caught
 *
 * Migration SQL and config files are injected at build time via vitest.config.ts
 * `define` constants (Workers runtime cannot use node:fs).
 */

import { env } from 'cloudflare:test';
import { describe, test, expect, beforeAll } from 'vitest';

// ── Test env bindings (injected via vitest.config.ts miniflare bindings) ─────
interface TestEnv {
  DB: D1Database;
  TEST_MIGRATION_STATEMENTS: string; // JSON array of SQL statements
  TEST_SOURCE_FILES_JSON: string;
  TEST_WRANGLER_TOML: string;
}

// ── Setup: apply migrations + enable FK enforcement ──────────────────────────

async function applyMigrations(): Promise<void> {
  const tenv = env as unknown as TestEnv;
  const statements: string[] = JSON.parse(tenv.TEST_MIGRATION_STATEMENTS);
  for (const stmt of statements) {
    try {
      await env.DB.prepare(stmt).run();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      // ALTER TABLE ADD COLUMN is not idempotent in SQLite —
      // "duplicate column" on re-run means the column already exists, which is fine.
      if (msg.includes('duplicate column name')) continue;
      // OSE-207 / migration 0028: ALTER TABLE DROP COLUMN is the symmetric case.
      // "no such column" on re-run means the column has already been dropped.
      // SQLite < 3.44 lacks DROP COLUMN IF EXISTS, so we treat it the same way.
      if (msg.includes('no such column')) continue;
      throw e;
    }
  }
}

beforeAll(async () => {
  await applyMigrations();
  await env.DB.prepare('PRAGMA foreign_keys = ON').run();
});

// ── QA-1: Idempotency ────────────────────────────────────────────────────────

describe('QA-1: Migration idempotency', () => {
  test('re-running all migrations produces zero errors and zero duplicate tables', async () => {
    // Run migrations a second time — CREATE IF NOT EXISTS / DROP IF EXISTS should be safe
    await expect(applyMigrations()).resolves.not.toThrow();

    // 16 tables: admin_audit_log (OSE-212), corridors, event_template_*,
    // events, node_hierarchy, poster_deployments, scan_aggregates, scans,
    // (scans dropped by migration 0062 / OSE-798, replaced by
    // scan_placement_events + scan_node_returns — see the net +1 below),
    // shortlinks (OSE-240, migration 0030), sponsors, sponsor_areas,
    // sponsor_event_types, sponsor_displays, subscribers,
    // event_type_registry, corridor_regulatory_status
    // (checkins/registrations dropped by migration 0009, moved to FORMS_DB)
    const tables = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name"
    ).all();

    const names = tables.results.map((r: Record<string, unknown>) => r.name);
    // 16 (pre-OSE-272) + 3 (anon_id_returns, corridor_density_baseline,
    // event_series — OSE-272 Session 2) + 1 (bigquery_export_state —
    // OSE-272 Session 4) + 1 (campaigns — migration 0039) = 21
    // + 2 (security_alerts, security_metrics — migration 0042)
    // + 2 (report_access_log, export_manifest — migration 0043) = 25
    // + 1 (corridor_density_snapshots — migration 0044) = 26
    // + 1 (admin_brand_memberships — migration 0050, OSE-666/B2) = 27.
    // + 1 (sponsor_business_draft — migration 0053, OSE-724 Sponsor Onboarding) = 28.
    // + 1 (sponsor_asset_draft — migration 0054, OSE-725 Sponsor Onboarding) = 29.
    // + 1 (template_event_types — migration 0056, OSE-727 Sponsor Onboarding) = 30.
    // + 1 (category_registry — migration 0058, OSE-729 Sponsor Onboarding) = 31.
    // + 1 (business_type_category_map — migration 0059, OSE-730) = 32.
    // + net 1 (migration 0062, OSE-798: DROP scans, ADD scan_placement_events
    //   + scan_node_returns → −1 +2) = 33.
    // + net 2 (migrations 0065–0067, OSE-799 A2: DROP sponsors, ADD
    //   sponsor_business + sponsor_asset + sponsor_placement → −1 +3) = 35.
    // + 1 (event_type_category_registry — migration 0076, OSE-1344) = 36.
    // + 1 (corridor_readiness_latch — migration 0084, VISION §6.2b latch) = 37.
    // + 1 (scan_cell_aggregates — migration 0087, OSE-1459) = 38.
    // + 1 (shortlink_click_daily — migration 0094, OSE-1613) = 39.
    // + 2 (event_codes, share_opens_daily — migration 0096, OSE-1684) = 41.
    // − 1 (subscribers — migration 0098, moved to FORMS_DB, OSE-1661) = 40.
    // + 1 (event_booths — migration 0109, OSE-1998) = 41.
    // + 6 (votable_objects, vote_sets, vote_tallies, vote_receipts,
    //   vote_participants, vote_team_markers — migration 0111, OSE-2125) = 47.
    // + 1 (scan_poster_hour_tally — migration 0117, OSE-1496; no index) = 48.
    // + 1 (brand_parents — migration 0118, OSE-1553) = 49.
    // + 2 (venues, venue_operators — migration 0120, OSE-2221) = 51.
    // + 1 (brand_addons — migration 0121, OSE-2232) = 52.
    // + 5 (vote_access_passes, vote_crowd_sets, vote_crowd_tallies, vote_crowd_receipts,
    //      vote_crowd_participants — migration 0124, ADR-040 decision 13) = 57.
    // + 5 (competitions, competition_stages, competition_entries, fixtures,
    //      fixture_results — migration 0125, leagues phase 1) = 62.
    // + 1 (fixture_lineups — migration 0126, leagues slice 2; no index) = 63.
    // + 1 (event_type_bucket — migration 0127, event type buckets) = 64.
    // + 1 (event_partners — migration 0128, partner links) = 65.
    // + 1 (brand_vetting — migration 0130, link-out vetting) = 66.
    // + 1 (bracket_seeds — migration 0133, knockout brackets) = 67.
    // + 2 (referee_seats, brand_addon_grants — migration 0134, referee seats) = 69.
    // + 1 (rate_limit_buckets — migration 0135, the referee guess counter) = 70.
    expect(names).toHaveLength(70);
  });

  test('indexes remain at exactly 90 after idempotent re-run', async () => {
    // 33 (pre-OSE-240) + 2 (idx_shortlinks_*, OSE-240) + 4 (OSE-272 Session 2:
    // idx_anon_id_returns_venue_return, idx_event_series_venue_state,
    // idx_event_series_venue_dow_hour, idx_events_series_start) + 1
    // (idx_sponsors_is_local, OSE-330 Phase 2 — Local Sponsor Covenant
    // enforcement, migration 0036) + 2 (idx_campaigns_brand_id,
    // idx_sponsors_campaign_id — migrations 0039/0040) = 42
    // + 4 (idx_security_metrics_*, idx_security_alerts_* — migration 0042)
    // + 6 (idx_report_access_log_*, idx_export_manifest_* — migration 0043) = 52
    // + 2 (idx_cds_corridor_dow_hour, idx_cds_snapshot_date — migration 0044) = 54
    // + 1 (idx_sponsor_displays_h3_res7 — migration 0048, OSE-635) = 55
    // + 1 (idx_admin_brand_memberships_email — migration 0050, OSE-666/B2) = 56.
    // + 1 (idx_events_data_class — migration 0052, OSE-606/608) = 57.
    // + 3 (idx_sponsor_business_draft_brand/_event/_status — migration 0053,
    //   OSE-724 Sponsor Onboarding) = 60.
    // + 1 (idx_sponsor_asset_draft_token — migration 0054, OSE-725) = 61.
    // + 2 (idx_template_event_types_template/_uec — migration 0056, OSE-727) = 63.
    // + 1 (idx_business_type_category_map_bt — migration 0059, OSE-730) = 64.
    // − 3 + 2 (migration 0062, OSE-798): DROP TABLE scans removes its THREE
    //   indexes — idx_scans_anonymous (0016, the WHO↔WHERE correlation index)
    //   AND the two from 0007 on scans(event_id,scan_bucket) +
    //   scans(poster_deployment_id). ADD idx_spe_event_poster +
    //   idx_snr_event_bucket (functional equivalents on the split tables). The
    //   anon-correlation index is DELIBERATELY not re-added (doctrine rule 6 —
    //   no cheap placement↔session seek). Net −1 → 63.
    // + net 3 (migrations 0065–0067, OSE-799 A2): DROP sponsors removes its
    //   three indexes (idx_sponsors_event_id / _is_local / _campaign_id, −3);
    //   ADD idx_sponsor_business_brand/_h3_res7 (+2), idx_sponsor_asset_business
    //   (+1), idx_sponsor_placement_event/_business/_locality (+3) = +6 → 66.
    // + 1 (migration 0068, OSE-0068): ADD idx_sponsor_business_active
    //   (brand_id, is_active) for the business-level soft-delete flag → 67.
    // + 2 (migrations 0069–0072): later index additions → 69.
    // + 1 (migration 0073, OSE-1319): ADD idx_shortlinks_event_kind
    //   (event_id, kind) for the per-slot /s shortlink lookup → 70.
    // NOTE: schema.spec.ts's EXPECTED_INDEXES enumerates all 70 by name — that
    // list is the authoritative roster; this test only asserts the count.
    const indexes = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'"
    ).all();
    expect(indexes.results).toHaveLength(104); // +1 (0135: idx_rate_limit_buckets_window) +1 (0134: idx_referee_seats_competition) +1 (0133: idx_fixtures_bracket_game) +1 (0128: idx_event_partners_partner) +1 (0127: idx_event_type_registry_bucket) +4 (0125: idx_competitions_brand, idx_competition_entries_competition, idx_fixtures_competition, idx_fixtures_event) +1 (0124: idx_vote_access_passes_set) +3 (0120: idx_venues_brand, idx_venue_operators_brand, idx_events_host_venue) +1 (0118: idx_brand_parents_parent) +1 (0113: idx_poster_deployments_one_vote_code) +2 (0112: idx_sponsor_business_created_by, idx_campaigns_created_by) +2 (0111: idx_votable_objects_event_id, idx_votable_objects_set_group) +1 (0110: idx_events_campaign_id) +2 (0109: idx_event_booths_event_id, idx_poster_deployments_booth_id) +2 (0104: idx_events_venue_canonical, idx_events_event_correlation) +1 (0101: idx_snr_event_anon_bucket) +1 (0092: idx_anon_id_returns_pepper_epoch) +2 (0075) +1 (0076: idx_event_type_registry_category) +1 (0087: idx_scan_cell_aggregates_event_cell) +1 (0088: idx_admin_audit_log_brand_created) +1 (0089: idx_snr_country_nonnull) +2 (0090: idx_anon_id_returns_last_seen, idx_anon_id_returns_computed_at)
  });
});

// ── QA-2: Foreign key enforcement ────────────────────────────────────────────

describe('QA-2: Foreign key constraints', () => {
  // OSE-798: `scans` split into scan_placement_events (carries the
  // poster_deployment_id + event_id FKs) and scan_node_returns. The FK
  // enforcement proof moves to the placement table, which holds both FKs.
  test('INSERT into scan_placement_events with invalid event_id fails with FK error', async () => {
    await env.DB.prepare('PRAGMA foreign_keys = ON').run();

    try {
      await env.DB.prepare(
        `INSERT INTO scan_placement_events (id, event_id, poster_deployment_id, scan_bucket)
         VALUES ('spe_bad_fk', 'nonexistent_event', 'nonexistent_pd', '2026-03-26T12')`
      ).run();
      expect.fail('INSERT with invalid event_id should have thrown FK constraint error');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      expect(msg.toUpperCase()).toMatch(/FOREIGN KEY/);
    }
  });

  test('INSERT into poster_deployments with invalid event_id fails with FK error', async () => {
    await env.DB.prepare('PRAGMA foreign_keys = ON').run();

    try {
      await env.DB.prepare(
        `INSERT INTO poster_deployments (id, event_id, qr_token)
         VALUES ('pd_bad_fk', 'nonexistent_event', 'token_fk_test')`
      ).run();
      expect.fail('INSERT with invalid event_id should have thrown FK constraint error');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      expect(msg.toUpperCase()).toMatch(/FOREIGN KEY/);
    }
  });

  test('INSERT into sponsor_placement with invalid event_id fails with FK error', async () => {
    // OSE-799 A2: the sponsor→event FK now lives on sponsor_placement.event_id.
    await env.DB.prepare('PRAGMA foreign_keys = ON').run();

    try {
      await env.DB.prepare(
        `INSERT INTO sponsor_placement (id, sponsor_business_id, event_id)
         VALUES ('spl_bad_fk', 'sb_bad_fk', 'nonexistent_event')`
      ).run();
      expect.fail('INSERT with invalid event_id should have thrown FK constraint error');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      expect(msg.toUpperCase()).toMatch(/FOREIGN KEY/);
    }
  });

  test('valid FK chain succeeds: event → poster_deployment → scan', async () => {
    await env.DB.prepare('PRAGMA foreign_keys = ON').run();

    await env.DB.prepare(
      `INSERT INTO events (id, brand_id, title, slug, status)
       VALUES ('evt_fk_test', 'brand_1', 'FK Test Event', 'fk-test-event', 'active')`
    ).run();

    await env.DB.prepare(
      `INSERT INTO poster_deployments (id, event_id, qr_token)
       VALUES ('pd_fk_test', 'evt_fk_test', 'qr_fk_test_token')`
    ).run();

    await env.DB.prepare(
      `INSERT INTO scan_placement_events (id, event_id, poster_deployment_id, scan_bucket)
       VALUES ('spe_fk_test', 'evt_fk_test', 'pd_fk_test', '2026-03-26T12')`
    ).run();

    const result = await env.DB.prepare(
      "SELECT COUNT(*) as cnt FROM scan_placement_events WHERE id = 'spe_fk_test'"
    ).first<{ cnt: number }>();
    expect(result?.cnt).toBe(1);
  });
});

// ── QA-3: UNIQUE constraints ─────────────────────────────────────────────────

describe('QA-3: UNIQUE constraints', () => {
  test('events.slug UNIQUE — second INSERT with same slug returns constraint violation', async () => {
    await env.DB.prepare(
      `INSERT INTO events (id, brand_id, title, slug)
       VALUES ('evt_uniq_1', 'brand_1', 'Event One', 'unique-slug-test')`
    ).run();

    try {
      await env.DB.prepare(
        `INSERT INTO events (id, brand_id, title, slug)
         VALUES ('evt_uniq_2', 'brand_1', 'Event Two', 'unique-slug-test')`
      ).run();
      expect.fail('Duplicate slug INSERT should have thrown UNIQUE constraint error');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      expect(msg.toUpperCase()).toMatch(/UNIQUE/);
    }
  });

  test('poster_deployments.qr_token UNIQUE — duplicate token insert fails cleanly', async () => {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO events (id, brand_id, title, slug)
       VALUES ('evt_qr_uniq', 'brand_1', 'QR Test Event', 'qr-unique-test')`
    ).run();

    await env.DB.prepare(
      `INSERT INTO poster_deployments (id, event_id, qr_token)
       VALUES ('pd_uniq_1', 'evt_qr_uniq', 'duplicate-qr-token')`
    ).run();

    try {
      await env.DB.prepare(
        `INSERT INTO poster_deployments (id, event_id, qr_token)
         VALUES ('pd_uniq_2', 'evt_qr_uniq', 'duplicate-qr-token')`
      ).run();
      expect.fail('Duplicate qr_token INSERT should have thrown UNIQUE constraint error');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      expect(msg.toUpperCase()).toMatch(/UNIQUE/);
    }
  });

  test('sponsor_placement.click_token UNIQUE — duplicate click_token insert fails', async () => {
    // OSE-799 A2: click_token / display_token moved to sponsor_placement.
    await env.DB.prepare(
      `INSERT OR IGNORE INTO events (id, brand_id, title, slug)
       VALUES ('evt_spn_uniq', 'brand_1', 'Sponsor Uniq Event', 'sponsor-unique-test')`
    ).run();

    // Businesses the placements reference (a prior test may have enabled FK).
    await env.DB.prepare(
      `INSERT OR IGNORE INTO sponsor_business (id, brand_id, name)
       VALUES ('sb_uniq_1', 'brand_1', 'Sponsor A'), ('sb_uniq_2', 'brand_1', 'Sponsor B')`
    ).run();
    await env.DB.prepare(
      `INSERT INTO sponsor_placement (id, sponsor_business_id, event_id, click_token)
       VALUES ('spl_uniq_1', 'sb_uniq_1', 'evt_spn_uniq', 'click_token_dup')`
    ).run();

    try {
      await env.DB.prepare(
        `INSERT INTO sponsor_placement (id, sponsor_business_id, event_id, click_token)
         VALUES ('spl_uniq_2', 'sb_uniq_2', 'evt_spn_uniq', 'click_token_dup')`
      ).run();
      expect.fail('Duplicate click_token INSERT should have thrown UNIQUE constraint error');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      expect(msg.toUpperCase()).toMatch(/UNIQUE/);
    }
  });

  test('sponsor_placement.display_token UNIQUE — duplicate display_token insert fails', async () => {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO events (id, brand_id, title, slug)
       VALUES ('evt_imp_uniq', 'brand_1', 'Impression Uniq Event', 'impression-unique-test')`
    ).run();

    await env.DB.prepare(
      `INSERT OR IGNORE INTO sponsor_business (id, brand_id, name)
       VALUES ('sb_uniq_3', 'brand_1', 'Sponsor C'), ('sb_uniq_4', 'brand_1', 'Sponsor D')`
    ).run();
    await env.DB.prepare(
      `INSERT INTO sponsor_placement (id, sponsor_business_id, event_id, display_token)
       VALUES ('spl_uniq_3', 'sb_uniq_3', 'evt_imp_uniq', 'imp_token_dup')`
    ).run();

    try {
      await env.DB.prepare(
        `INSERT INTO sponsor_placement (id, sponsor_business_id, event_id, display_token)
         VALUES ('spl_uniq_4', 'sb_uniq_4', 'evt_imp_uniq', 'imp_token_dup')`
      ).run();
      expect.fail('Duplicate display_token INSERT should have thrown UNIQUE constraint error');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      expect(msg.toUpperCase()).toMatch(/UNIQUE/);
    }
  });
});

// ── QA-4: scan_aggregates empty on fresh deploy ──────────────────────────────

describe('QA-4: scan_aggregates fresh state', () => {
  test('scan_aggregates has zero rows on fresh deploy — no data until scheduled Worker runs', async () => {
    const result = await env.DB.prepare('SELECT COUNT(*) as cnt FROM scan_aggregates').first<{
      cnt: number;
    }>();
    expect(result?.cnt).toBe(0);
  });
});

// ── QA-5: Production DB isolation ────────────────────────────────────────────

describe('QA-5: Production DB isolation', () => {
  test('wrangler.toml has separate database_name per environment — no cross-env contamination', () => {
    const toml = (env as unknown as TestEnv).TEST_WRANGLER_TOML;

    const dbNames = [...toml.matchAll(/database_name\s*=\s*"([^"]+)"/g)].map((m) => m[1]);

    // 6 databases: 3 for DB (local/staging/prod) + 3 for FORMS_DB (local/staging/prod)
    expect(dbNames.length).toBeGreaterThanOrEqual(6);
    const unique = new Set(dbNames);
    expect(unique.size).toBe(dbNames.length);

    // Main DB
    expect(dbNames).toContain('ocr-db-local');
    expect(dbNames).toContain('ocr-db-staging');
    expect(dbNames).toContain('ocr-db-production');

    // Forms DB (separate)
    expect(dbNames).toContain('ocr-forms-db-local');
    expect(dbNames).toContain('ocr-forms-db-staging');
    expect(dbNames).toContain('ocr-forms-db-production');
  });

  test('wrangler.toml has separate database_id per environment', () => {
    const toml = (env as unknown as TestEnv).TEST_WRANGLER_TOML;

    const dbIds = [...toml.matchAll(/database_id\s*=\s*"([^"]+)"/g)].map((m) => m[1]);

    // 6 database IDs: 3 for DB + 3 for FORMS_DB
    expect(dbIds.length).toBeGreaterThanOrEqual(6);
    const unique = new Set(dbIds);
    expect(unique.size).toBe(dbIds.length);
  });

  test('no FIREBASE_CLIENT_SECRET or API keys in wrangler.toml', () => {
    const toml = (env as unknown as TestEnv).TEST_WRANGLER_TOML;

    expect(toml).not.toMatch(/FIREBASE_CLIENT_SECRET/i);
    expect(toml).not.toMatch(/=\s*"sk-/);
    expect(toml).not.toMatch(/=\s*"AIza/);
  });
});
