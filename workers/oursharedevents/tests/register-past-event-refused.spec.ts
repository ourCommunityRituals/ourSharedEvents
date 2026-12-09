/**
 * A registration for an event that is over is refused (owner 2026-12-09): the
 * register page already redirects, and this closes the saved-link / hand-made
 * request. An upcoming event still registers; check-in is not touched here.
 */
import { describe, test, expect, beforeAll } from 'vitest';
import { env, SELF } from 'cloudflare:test';

interface TestEnv {
  DB: D1Database;
  FORMS_DB: D1Database;
  TEST_MIGRATION_STATEMENTS: string;
  TEST_FORMS_MIGRATION_STATEMENTS: string;
}
const tenv = () => env as unknown as TestEnv;
const ADMIN_KEY = 'test-admin-key-e2e-2026';

async function run(db: D1Database, statements: string): Promise<void> {
  for (const stmt of JSON.parse(statements) as string[]) {
    try {
      await db.prepare(stmt).run();
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (m.includes('duplicate column name') || m.includes('already exists') || m.includes('no such column')) continue;
      throw e;
    }
  }
}

async function seed(id: string, startDate: string): Promise<void> {
  await tenv()
    .DB.prepare(
      `INSERT OR REPLACE INTO events
         (id, brand_id, title, slug, status, location, start_date, legal_clearance_tier, created_at, updated_at)
       VALUES (?, 'test-brand', ?, ?, 'active', 'Test Venue', ?, 1, datetime('now'), datetime('now'))`
    )
    .bind(id, `Test ${id}`, id, startDate)
    .run();
}

const post = (id: string, type: string, body: Record<string, unknown>) =>
  SELF.fetch(`https://t.test/api/v2/events/${id}/forms/${type}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeAll(async () => {
  await run(tenv().DB, tenv().TEST_MIGRATION_STATEMENTS);
  await run(tenv().FORMS_DB, tenv().TEST_FORMS_MIGRATION_STATEMENTS);
  const res = await SELF.fetch('https://t.test/api/v2/admin/flags/apply-tier', {
    method: 'POST',
    headers: { Authorization: `Bearer ${ADMIN_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ tier: 'mid' }),
  });
  expect(res.status).toBe(200);
});

describe('POST register for an event that is over', () => {
  test('is refused with EVENT_OVER', async () => {
    await seed('evt_over_reg', '2026-11-13');
    const res = await post('evt_over_reg', 'register', { name: 'Late Person' });
    expect(res.status).toBe(410);
    expect((await res.json()) as { code: string }).toMatchObject({ code: 'EVENT_OVER' });
  });

  test('still works for an upcoming event', async () => {
    await seed('evt_future_reg', '2099-06-05');
    const res = await post('evt_future_reg', 'register', { name: 'On Time' });
    expect(res.status).toBe(200);
  });

  test('check-in is not refused by this rule', async () => {
    await seed('evt_over_checkin', '2026-11-13');
    const res = await post('evt_over_checkin', 'checkin', {});
    expect((await res.json()) as { code?: string }).not.toMatchObject({ code: 'EVENT_OVER' });
  });
});
