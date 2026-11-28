/**
 * The event format field (owner request 2026-11-28): `events.event_format`,
 * migration 0129. One-time, weekly, league, workshop or class.
 *
 *   1. THE MIGRATION: one ALTER TABLE; the database refuses any other value.
 *   2. CREATE: optional, one-time when left out; an unknown value is refused.
 *   3. UPDATE: it can change, and it cannot be set to anything else.
 *   4. PUBLISHED: the public projection carries it as one of the five words,
 *      and the contract snapshot says so.
 *
 * The filters that read it are tests/event-format-filter.spec.ts (node).
 *
 * @born-red event-format | method: sections 2 to 4 were watched failing on
 * faults planted in the code they guard (the create and update checks removed,
 * the update storing another value, the projection entry removed) | date: 2026-11-28
 *
 * Runtime-bound (env.DB) → workers pool.
 */
import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, test } from 'vitest';
import { handleCreateEvent, handleUpdateEvent, type EventsEnv } from '../src/handlers/events';
import { toPublicEvent } from '../src/lib/public-event-projection';
import snapshot from '../src/api-schema-snapshots/public-events.snapshot.json';

interface TestEnv {
  DB: D1Database;
  TEST_MIGRATION_STATEMENTS: string;
}
const E = env as unknown as TestEnv & EventsEnv;
const ORIGIN = 'https://localhost';
const ADMIN = {
  Authorization: 'Bearer test-admin-key-e2e-2026',
  'Content-Type': 'application/json',
  'Sec-Fetch-Site': 'same-origin',
};

beforeAll(async () => {
  for (const stmt of JSON.parse(E.TEST_MIGRATION_STATEMENTS) as string[]) {
    try {
      await E.DB.prepare(stmt).run();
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
});

const post = (body: unknown) =>
  handleCreateEvent(
    new Request(`${ORIGIN}/api/v2/admin/events`, {
      method: 'POST',
      headers: ADMIN,
      body: JSON.stringify(body),
    }),
    E
  );
const put = (id: string, body: unknown) =>
  handleUpdateEvent(
    new Request(`${ORIGIN}/api/v2/admin/events/${id}`, {
      method: 'PUT',
      headers: ADMIN,
      body: JSON.stringify(body),
    }),
    E,
    id
  );
const stored = async (id: string) =>
  (await E.DB.prepare('SELECT event_format FROM events WHERE id = ?')
    .bind(id)
    .first<{ event_format: string }>())!.event_format;

let n = 0;
const base = () => ({
  title: `Format event ${++n}`,
  start_date: '2026-12-05',
  attendance_mode: 'in_person',
  location: 'Eagles Hall',
});

async function code(res: Response): Promise<string> {
  return ((await res.json()) as { code: string }).code;
}

describe('1. migration 0129', () => {
  test('is one ALTER TABLE with a default of one_time and a CHECK on the five', () => {
    const mine = (JSON.parse(E.TEST_MIGRATION_STATEMENTS) as string[]).filter((s) =>
      s.includes('event_format')
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatch(
      /ALTER TABLE events ADD COLUMN event_format TEXT NOT NULL DEFAULT 'one_time'/
    );
  });

  test('the database refuses any other value', async () => {
    const res = await post(base());
    const { id } = (await res.json()) as { id: string };
    await expect(
      E.DB.prepare("UPDATE events SET event_format = 'monthly' WHERE id = ?").bind(id).run()
    ).rejects.toThrow(/CHECK/);
  });
});

describe('2. create', () => {
  test('left out, it is one-time', async () => {
    const res = await post(base());
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; event_format: string };
    expect(body.event_format).toBe('one_time');
    expect(await stored(body.id)).toBe('one_time');
  });

  test('named, it is stored', async () => {
    const res = await post({ ...base(), event_format: 'league' });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect(await stored(id)).toBe('league');
  });

  test('an unknown value is refused, and nothing is written', async () => {
    const before = await E.DB.prepare('SELECT COUNT(*) AS c FROM events').first<{ c: number }>();
    const res = await post({ ...base(), event_format: 'monthly' });
    expect(res.status).toBe(400);
    expect(await code(res)).toBe('INVALID_EVENT_FORMAT');
    const after = await E.DB.prepare('SELECT COUNT(*) AS c FROM events').first<{ c: number }>();
    expect(after!.c).toBe(before!.c);
  });
});

describe('3. update', () => {
  test('it can change, and an unknown value is refused', async () => {
    const { id } = (await (await post(base())).json()) as { id: string };
    const ok = await put(id, { event_format: 'workshop' });
    expect(ok.status, JSON.stringify(await ok.clone().json())).toBe(200);
    expect(((await ok.json()) as { event_format: string }).event_format).toBe('workshop');
    expect(await stored(id)).toBe('workshop');

    const bad = await put(id, { event_format: null });
    expect(bad.status).toBe(400);
    expect(await code(bad)).toBe('INVALID_EVENT_FORMAT');
    expect(await stored(id)).toBe('workshop');
  });
});

describe('4. published', () => {
  test('the projection carries it as one of the five words', () => {
    expect(toPublicEvent({ id: 'x', event_format: 'class' }).event_format).toBe('class');
    expect(toPublicEvent({ id: 'x', event_format: 'DROP' }).event_format).toBe('one_time');
  });

  test('the contract snapshot lists it on both endpoints', () => {
    for (const ep of Object.values(snapshot.endpoints)) {
      expect((ep as { projected_columns: string[] }).projected_columns).toContain('event_format');
    }
  });
});
