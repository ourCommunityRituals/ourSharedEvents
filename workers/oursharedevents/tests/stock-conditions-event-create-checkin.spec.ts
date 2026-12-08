/**
 * Stock conditions on two core flows: event create and check-in.
 *
 * Owner, 2026-12-08: the hard conditions (a burst, a replay, an answer lost on
 * the way back then retried) are standard on every core flow, not one-offs.
 * The profiles come from helpers/stock-conditions.ts. Test only, no product
 * change.
 *
 * Core flows the profiles are meant to reach (the list for the owner to
 * confirm): voting (done), event create and check-in (this file), then
 * sign-up, sponsors, scores and reports.
 *
 * Born-red, each test watched failing on an injected fault, then restored:
 * derived-slug retry off (derived burst); a slug clash answered 201 (chosen
 * burst, replay, lost answer); a count added to the check-in answer (no-count);
 * a repeat tap from the same phone not counted (check-in burst stays green,
 * replay and retry fail); the counter left unchanged (burst, replay, retry).
 */
import { describe, test, expect, beforeAll, beforeEach } from 'vitest';
import { SELF, env } from 'cloudflare:test';
import { atOnce, replayed, dropAndRetry, allSame } from './helpers/stock-conditions';

const ORIGIN = 'https://t.test';
const AUTH = {
  Authorization: 'Bearer test-admin-key-e2e-2026',
  'Content-Type': 'application/json',
};

interface TestEnv {
  DB: D1Database;
  FORMS_DB: D1Database;
  TEST_MIGRATION_STATEMENTS: string;
  TEST_FORMS_MIGRATION_STATEMENTS: string;
}
const tenv = () => env as unknown as TestEnv;

async function migrate(db: D1Database, stmts: string): Promise<void> {
  for (const stmt of JSON.parse(stmts) as string[]) {
    try {
      await db.prepare(stmt).run();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('duplicate column name') || msg.includes('already exists')) continue;
      throw e;
    }
  }
}

beforeAll(async () => {
  await migrate(tenv().DB, tenv().TEST_MIGRATION_STATEMENTS);
  await migrate(tenv().FORMS_DB, tenv().TEST_FORMS_MIGRATION_STATEMENTS);
});

// ── Event create ────────────────────────────────────────────────────────────

const createEvent = async (body: Record<string, unknown>) => {
  const res = await SELF.fetch(`${ORIGIN}/api/v2/admin/events`, {
    method: 'POST',
    headers: AUTH,
    body: JSON.stringify({ attendance_mode: 'in_person', location: 'Test Hall', ...body }),
  });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, code: json.code, id: json.id };
};

const rowsWithSlug = async (slug: string): Promise<number> =>
  (
    await tenv()
      .DB.prepare('SELECT COUNT(*) AS n FROM events WHERE slug = ?')
      .bind(slug)
      .first<{ n: number }>()
  )?.n ?? -1;

describe('event create under stock conditions', () => {
  test('a burst with a chosen slug: exactly one wins, the rest are told 409, one row', async () => {
    const slug = `burst-slug-${Date.now()}`;
    const answers = await atOnce(12, () => createEvent({ title: 'Burst Night', slug }));
    expect(answers.filter((a) => a.status === 201)).toHaveLength(1);
    expect(answers.filter((a) => a.status === 409)).toHaveLength(11);
    expect(await rowsWithSlug(slug)).toBe(1);
  });

  test('a burst with a derived slug: every create lands, every id and slug is its own', async () => {
    const title = `Burst Derived ${Date.now()}`;
    const answers = await atOnce(8, () => createEvent({ title }));
    expect(answers.map((a) => a.status)).toEqual(Array(8).fill(201));
    expect(new Set(answers.map((a) => a.id)).size).toBe(8);
    const { results } = await tenv()
      .DB.prepare('SELECT slug FROM events WHERE title = ?')
      .bind(title)
      .all<{ slug: string }>();
    expect(results).toHaveLength(8);
    expect(new Set(results.map((r) => r.slug)).size).toBe(8);
  });

  test('replayed with a chosen slug: the first creates, every repeat is the same 409, one row', async () => {
    const slug = `replay-slug-${Date.now()}`;
    const [first, ...repeats] = await replayed(4, () =>
      createEvent({ title: 'Replay Night', slug })
    );
    expect(first.status).toBe(201);
    expect(repeats.map((r) => r.status)).toEqual([409, 409, 409]);
    expect(allSame(repeats)).toBe(true);
    expect(await rowsWithSlug(slug)).toBe(1);
  });

  test('answer lost then retried: the work happened once, every retry gets the same answer', async () => {
    const slug = `lost-slug-${Date.now()}`;
    const retries = await dropAndRetry(() => createEvent({ title: 'Lost Answer Night', slug }), 3);
    expect(retries.map((r) => r.status)).toEqual([409, 409, 409]);
    expect(allSame(retries)).toBe(true);
    expect(await rowsWithSlug(slug)).toBe(1);
  });
});

// ── Check-in ────────────────────────────────────────────────────────────────

// One phone: the first tap on any event hands back the anonymous cookie, and a
// real browser sends it with every later tap. SELF.fetch keeps no cookies, so
// the replay and retry cases carry it by hand.
const tap = async (eventId: string, cookie?: string) => {
  const res = await SELF.fetch(`${ORIGIN}/api/v2/events/${eventId}/forms/checkin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: '{}',
  });
  return { status: res.status, body: await res.json(), setCookie: res.headers.get('set-cookie') };
};

const onePhone = async (): Promise<string> => {
  const first = await tap(`evt-phone-${Date.now()}-${Math.floor(Math.random() * 1e6)}`);
  const pair = first.setCookie?.split(';')[0];
  expect(pair, 'the first tap hands back the anonymous cookie').toMatch(/^ose_anon=/);
  return pair as string;
};

const total = async (eventId: string): Promise<number> =>
  (
    await tenv()
      .FORMS_DB.prepare('SELECT total_count FROM checkin_counts WHERE event_id = ?')
      .bind(eventId)
      .first<{ total_count: number }>()
  )?.total_count ?? 0;

describe('check-in under stock conditions', () => {
  let eventId: string;
  beforeEach(() => {
    eventId = `evt-stock-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  });

  test('a burst of 25 taps: every one is answered the same and every one is counted', async () => {
    const answers = await atOnce(25, () => tap(eventId));
    expect(answers.map((a) => a.status)).toEqual(Array(25).fill(200));
    expect(allSame(answers.map((a) => a.body))).toBe(true);
    expect(await total(eventId)).toBe(25);
  });

  test('the answer to a tap carries no count', async () => {
    const [a] = await atOnce(1, () => tap(eventId));
    expect(a.body).toEqual({ ok: true });
  });

  test('replayed taps: each request is counted once, never twice', async () => {
    const phone = await onePhone();
    const answers = await replayed(6, () => tap(eventId, phone));
    expect(answers.every((a) => a.status === 200)).toBe(true);
    expect(allSame(answers.map((a) => a.body))).toBe(true);
    expect(await total(eventId)).toBe(6);
  });

  test('answer lost then retried: the first tap counted, each retry counted once, same answer', async () => {
    const phone = await onePhone();
    const retries = await dropAndRetry(() => tap(eventId, phone), 2);
    expect(allSame(retries.map((a) => a.body))).toBe(true);
    expect(await total(eventId)).toBe(3);
  });
});
