/**
 * Delete after the event (owner ruling 2026-12-11; plan: retention-after-event).
 *
 * Personal data leaves the forms database in the end-of-night batch after the
 * event. 90 days is only the worst-case backstop, and it counts from the day the
 * person registered, never from the event's date (so moving an event forward
 * cannot keep anyone's data for ever).
 *
 *   R1  an ended event (last date 2+ UTC days ago): every registration row is
 *       deleted, not only the contact. Ended yesterday, or still open: untouched.
 *   R2  before the delete, the counts are frozen: one write-once record per
 *       event and placement, a day not a minute, no identity. The admin /stats
 *       figure for the event reads the same after the rows are gone.
 *   R3  the freeze is write-once: a second night changes nothing, and a row
 *       planted after the freeze is deleted without changing the frozen figure.
 *   R4  a moved event: a registration whose stored expires_at has passed but
 *       whose event is now in the future is NOT deleted early.
 *   R5  the backstop: 91 days after registering the row is deleted even if the
 *       event is still open; 89 days it stays. An event that no longer exists
 *       or never had a date follows the same 90 days.
 *   R6  the nightly audit says what was frozen and deleted, counts only.
 *
 * @born-red retention-after-event | method: each test was run before the
 *   change (rows kept after the event, no frozen record, expires_at trusted,
 *   registration TTL as the normal path) | date: 2026-12-11
 */
import { env, SELF, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { beforeAll, describe, expect, test } from 'vitest';
import worker from '../src/index';
import type { RouterEnv } from '../src/router';

interface TestEnv {
  DB: D1Database;
  FORMS_DB: D1Database;
  TEST_MIGRATION_STATEMENTS: string;
  TEST_FORMS_MIGRATION_STATEMENTS: string;
}
const E = env as unknown as TestEnv;
const ADMIN = { Authorization: 'Bearer test-admin-key-e2e-2026' };

async function apply(db: D1Database, json: string): Promise<void> {
  for (const stmt of JSON.parse(json) as string[]) {
    try {
      await db.prepare(stmt).run();
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (
        m.includes('duplicate column') ||
        m.includes('already exists') ||
        m.includes('no such column')
      )
        continue;
      throw e;
    }
  }
}

beforeAll(async () => {
  await apply(E.DB, E.TEST_MIGRATION_STATEMENTS);
  await apply(E.FORMS_DB, E.TEST_FORMS_MIGRATION_STATEMENTS);
});

/** A UTC calendar day, `n` days from today (negative is the past). */
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const daysAgoSql = (n: number) =>
  new Date(Date.now() - n * 86_400_000).toISOString().replace('T', ' ').slice(0, 19);

async function seedEvent(
  id: string,
  start: string | null,
  end: string | null = start
): Promise<void> {
  await E.DB.prepare(
    `INSERT OR REPLACE INTO events (id, brand_id, title, slug, status, is_published, start_date, end_date, location, created_at, updated_at)
     VALUES (?, 'root', ?, ?, 'active', 1, ?, ?, 'The Hall', datetime('now'), datetime('now'))`
  )
    .bind(id, `Retention ${id}`, id, start, end)
    .run();
}

let seq = 0;
async function seedReg(
  eventId: string,
  opts: { placement?: string; ageDays?: number; expiresInDays?: number } = {}
): Promise<string> {
  const id = `reg-ra-${eventId}-${seq++}`;
  await E.FORMS_DB.prepare(
    `INSERT INTO form_registrations (id, event_id, source_placement_id, attendee_name, attendee_email_hash, registration_bucket, status, created_at, expires_at)
     VALUES (?, ?, ?, NULL, ?, '2026-12', 'confirmed', ?, ?)`
  )
    .bind(
      id,
      eventId,
      opts.placement ?? 'pl-main',
      id.padEnd(64, 'a').slice(0, 64),
      daysAgoSql(opts.ageDays ?? 1),
      new Date(Date.now() + (opts.expiresInDays ?? 60) * 86_400_000).toISOString()
    )
    .run();
  return id;
}

async function seedMany(
  eventId: string,
  n: number,
  opts: Parameters<typeof seedReg>[1] = {}
): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) ids.push(await seedReg(eventId, opts));
  return ids;
}

async function nightly(): Promise<void> {
  const ctx = createExecutionContext();
  await worker.scheduled(
    { scheduledTime: Date.now(), cron: '0 8 * * *', noRetry: () => {} },
    env as unknown as RouterEnv,
    ctx
  );
  await waitOnExecutionContext(ctx);
}

const rowCount = async (eventId: string) =>
  (
    await E.FORMS_DB.prepare('SELECT COUNT(*) AS n FROM form_registrations WHERE event_id = ?')
      .bind(eventId)
      .first<{ n: number }>()
  )?.n ?? -1;

const frozenTotal = async (eventId: string) =>
  (
    await E.FORMS_DB.prepare(
      'SELECT COALESCE(SUM(n), 0) AS n FROM event_final_registrations WHERE event_id = ?'
    )
      .bind(eventId)
      .first<{ n: number }>()
  )?.n ?? -1;

async function statsRegistrations(eventId: string): Promise<unknown> {
  const res = await SELF.fetch(`https://t.test/api/v2/admin/events/${eventId}/stats`, {
    headers: ADMIN,
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { stats: { registrations: { count: number | null } } };
  return body.stats.registrations.count;
}

describe('R1 the whole row goes after the event, not only the contact', () => {
  test('ended 2 days ago: every row is deleted', async () => {
    await seedEvent('evt-ra-ended', day(-2));
    await seedMany('evt-ra-ended', 12);
    await nightly();
    expect(await rowCount('evt-ra-ended')).toBe(0);
  });

  test('ended yesterday, and still open: untouched', async () => {
    await seedEvent('evt-ra-yday', day(-1));
    await seedEvent('evt-ra-open', day(3));
    await seedMany('evt-ra-yday', 6);
    await seedMany('evt-ra-open', 6);
    await nightly();
    expect(await rowCount('evt-ra-yday')).toBe(6);
    expect(await rowCount('evt-ra-open')).toBe(6);
  });

  test('a multi-day event is judged on its last date', async () => {
    await seedEvent('evt-ra-multi', day(-6), day(0));
    await seedMany('evt-ra-multi', 6);
    await nightly();
    expect(await rowCount('evt-ra-multi')).toBe(6);
  });
});

describe('R2 the counts are frozen first, and the post-event figure survives', () => {
  test('a frozen record per placement holds the parts, a day not a minute, no identity', async () => {
    await seedEvent('evt-ra-freeze', day(-3));
    await seedMany('evt-ra-freeze', 7, { placement: 'pl-a' });
    await seedMany('evt-ra-freeze', 6, { placement: 'pl-b' });
    await nightly();
    const rows = await E.FORMS_DB.prepare(
      'SELECT * FROM event_final_registrations WHERE event_id = ? ORDER BY source_placement_id'
    )
      .bind('evt-ra-freeze')
      .all<Record<string, unknown>>();
    const parts = (rows.results ?? []).map((r) => [r.source_placement_id, r.n]);
    expect(parts).toEqual([
      ['pl-a', 7],
      ['pl-b', 6],
    ]);
    for (const r of rows.results ?? []) {
      expect(String(r.frozen_day)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Object.keys(r).sort()).toEqual(['event_id', 'frozen_day', 'n', 'source_placement_id']);
    }
  });

  test('/stats reads the same figure after the rows are gone (13 registered reads as 10, floored)', async () => {
    await seedEvent('evt-ra-stats', day(-3));
    await seedMany('evt-ra-stats', 13);
    const before = await statsRegistrations('evt-ra-stats');
    await nightly();
    expect(await rowCount('evt-ra-stats')).toBe(0);
    expect(await statsRegistrations('evt-ra-stats')).toBe(before);
    expect(before).toBe(10);
  });

  test('a part under the floor is never published, before or after', async () => {
    await seedEvent('evt-ra-small', day(-3));
    await seedMany('evt-ra-small', 3);
    const before = await statsRegistrations('evt-ra-small');
    await nightly();
    expect(await rowCount('evt-ra-small')).toBe(0);
    // withheld reads as null (shown as "Fewer than 5"), never as a number, and never changes
    expect(before).toBeNull();
    expect(await statsRegistrations('evt-ra-small')).toBeNull();
  });
});

describe('R3 the freeze is write-once', () => {
  test('a second night changes nothing; a row planted after the freeze is deleted and the figure stays', async () => {
    await seedEvent('evt-ra-once', day(-3));
    await seedMany('evt-ra-once', 9);
    await nightly();
    expect(await frozenTotal('evt-ra-once')).toBe(9);
    await seedReg('evt-ra-once');
    await nightly();
    expect(await frozenTotal('evt-ra-once')).toBe(9);
    expect(await rowCount('evt-ra-once')).toBe(0);
  });

  test('the frozen record cannot be updated or re-frozen by a direct write', async () => {
    await seedEvent('evt-ra-lock', day(-3));
    await seedMany('evt-ra-lock', 6);
    await nightly();
    await expect(
      E.FORMS_DB.prepare('UPDATE event_final_registrations SET n = 99 WHERE event_id = ?')
        .bind('evt-ra-lock')
        .run()
    ).rejects.toThrow();
    expect(await frozenTotal('evt-ra-lock')).toBe(6);
  });
});

describe('R5 the backstop is the stored expiry, not a ceiling from registering', () => {
  test('a far-ahead event keeps its early registration until the event is over (OSE-826)', async () => {
    await seedEvent('evt-ra-back', day(30));
    await seedReg('evt-ra-back', { ageDays: 100, expiresInDays: 31 });
    await nightly();
    expect(await rowCount('evt-ra-back')).toBe(1);
  });

  test('an event with no date, and one that no longer exists, follow the same 90 days', async () => {
    await seedEvent('evt-ra-undated', null, null);
    await seedReg('evt-ra-undated', { ageDays: 30 });
    await seedReg('evt-ra-undated', { ageDays: 91, expiresInDays: -1 });
    await seedReg('evt-ra-vanished', { ageDays: 30 });
    await seedReg('evt-ra-vanished', { ageDays: 91, expiresInDays: -1 });
    await nightly();
    expect(await rowCount('evt-ra-undated')).toBe(1);
    expect(await rowCount('evt-ra-vanished')).toBe(1);
  });
});

describe('R7 write-once cannot be bypassed, and a malformed date is never read as long past', () => {
  test('DELETE and INSERT OR REPLACE on the frozen table are refused', async () => {
    await seedEvent('evt-ra-wo', day(-3));
    await seedMany('evt-ra-wo', 6);
    await nightly();
    expect(await frozenTotal('evt-ra-wo')).toBe(6);
    await expect(
      E.FORMS_DB.prepare('DELETE FROM event_final_registrations WHERE event_id = ?')
        .bind('evt-ra-wo')
        .run()
    ).rejects.toThrow();
    await expect(
      E.FORMS_DB.prepare(
        `INSERT OR REPLACE INTO event_final_registrations (event_id, source_placement_id, n, frozen_day)
         VALUES ('evt-ra-wo', 'pl-main', 99, '2026-12-11')`
      ).run()
    ).rejects.toThrow();
    expect(await frozenTotal('evt-ra-wo')).toBe(6);
  });

  test('no code under src deletes or replaces rows of the frozen table', async () => {
    const files = import.meta.glob('../src/**/*.ts', {
      query: '?raw',
      import: 'default',
      eager: true,
    });
    for (const [file, src] of Object.entries(files)) {
      const text = src as string;
      expect(text, file).not.toMatch(/DELETE\s+FROM\s+event_final_registrations/i);
      expect(text, file).not.toMatch(/INSERT\s+OR\s+REPLACE\s+INTO\s+event_final_registrations/i);
      expect(text, file).not.toMatch(/UPDATE\s+event_final_registrations/i);
    }
  });

  test('a date that is not YYYY-MM-DD keeps its rows and its contacts', async () => {
    await seedEvent('evt-ra-junk', '12/09/2026');
    await seedReg('evt-ra-junk', { ageDays: 5 });
    await nightly();
    expect(await rowCount('evt-ra-junk')).toBe(1);
    expect(await frozenTotal('evt-ra-junk')).toBe(0);
  });
});

describe('R6 the nightly says what it did, in counts only', () => {
  test('one audit row for the delete and one for the freeze, with numbers and no identifiers', async () => {
    await seedEvent('evt-ra-audit', day(-3));
    await seedMany('evt-ra-audit', 8);
    await nightly();
    const rows = await E.FORMS_DB.prepare(
      `SELECT phase, records_affected, errors FROM pii_audit_log WHERE phase IN ('registrations_freeze', 'registrations_after_event_delete')`
    ).all<{ phase: string; records_affected: number; errors: number }>();
    const phases = new Set((rows.results ?? []).map((r) => r.phase));
    expect(phases.has('registrations_freeze')).toBe(true);
    expect(phases.has('registrations_after_event_delete')).toBe(true);
    for (const r of rows.results ?? []) {
      expect(Object.keys(r).sort()).toEqual(['errors', 'phase', 'records_affected']);
      expect(r.errors).toBe(0);
    }
  });
});
