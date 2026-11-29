/**
 * The public event response says which confirmed series an event sits on (OSE-2018).
 *
 *   GET /api/v2/events?brand=   { items, sponsor_titles, series: { <event id>: {...} } }
 *   GET /api/v2/events/:id      { item, series: {...} | null }
 *
 * ourWKRP builds the creator showcase from these two reads. Its rule "a
 * programme event sits on a declared series" needs to see the series; until
 * this change only an admin could.
 *
 * `series` is a SIBLING of the event, like `sponsor_titles`, so the public
 * event projection (the allowlist, the API snapshot, brain invariant 16) is
 * untouched. It is five fields, and it is there only for a `confirmed` series
 * whose anchor is in the event's own brand.
 *
 * @born-red OSE-2018 | method: written before lib/public-series.ts existed
 * (neither response had a `series` key), then four faults, one at a time: the
 * `confirmed` predicate removed; the anchor-brand predicate removed; the row
 * spread into the object; `series_id` added to the public column list.
 * date: 2026-11-13
 */

import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { describe, test, expect, beforeAll, beforeEach } from 'vitest';
import { route, type RouterEnv } from '../src/router';
import { PUBLIC_EVENT_FIELDS } from '../src/lib/public-event-projection';
import { PUBLIC_SERIES_FIELDS } from '../src/lib/public-series';

interface TestEnv {
  DB: D1Database;
  TEST_MIGRATION_STATEMENTS: string;
}
const tenv = env as unknown as TestEnv;
const routerEnv = env as unknown as RouterEnv;

const BRAND_A = 'brand-pubser-a';
const BRAND_B = 'brand-pubser-b';
const ON = 'evt-pubser-on';
const OFF = 'evt-pubser-off';
const PENDING = 'evt-pubser-pending';
const REJECTED = 'evt-pubser-rejected';
const FOREIGN = 'evt-pubser-foreign';
const B_ANCHOR = 'evt-pubser-b-anchor';

type Json = Record<string, any>;

let nextIp = 1;
async function get(path: string): Promise<{ status: number; json: Json }> {
  const ctx = createExecutionContext();
  const res = await route(
    new Request(`https://ose.test${path}`, {
      // Public reads are limited per caller: each call is its own caller.
      headers: { 'CF-Connecting-IP': `203.0.113.${nextIp++ % 250}` },
    }),
    routerEnv,
    ctx
  );
  await waitOnExecutionContext(ctx);
  return { status: res.status, json: (await res.json()) as Json };
}

async function applyMigrations(): Promise<void> {
  for (const stmt of JSON.parse(tenv.TEST_MIGRATION_STATEMENTS) as string[]) {
    try {
      await tenv.DB.prepare(stmt).run();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      if (
        msg.includes('duplicate column name') ||
        msg.includes('already exists') ||
        msg.includes('no such column')
      )
        continue;
      throw e;
    }
  }
}

async function seedEvent(id: string, brand: string): Promise<void> {
  await tenv.DB.prepare(
    `INSERT INTO events (id, brand_id, title, slug, status, is_published, start_date, end_date, timezone)
     VALUES (?, ?, ?, ?, 'active', 1, '2099-06-01', '2099-06-01', 'America/Chicago')`
  )
    .bind(id, brand, `Public series fixture ${id}`, id)
    .run();
}

async function seedSeries(id: string, anchor: string, state: string, event: string): Promise<void> {
  await tenv.DB.prepare(
    `INSERT INTO event_series (id, venue_id, series_name, cadence, day_of_week, hour_of_day, state,
                               detected_at, confirmed_at, rejected_reason)
     VALUES (?, ?, ?, 'weekly', 1, 17, ?, '2026-10-01T00:00:00.000Z', '2026-10-02T00:00:00.000Z', 'duplicate')`
  )
    .bind(id, anchor, `Name of ${id}`, state)
    .run();
  await tenv.DB.prepare(`UPDATE events SET series_id = ? WHERE id = ?`).bind(id, event).run();
}

beforeAll(applyMigrations);

beforeEach(async () => {
  const db = tenv.DB;
  await db.prepare(`UPDATE events SET series_id = NULL WHERE id LIKE 'evt-pubser-%'`).run();
  await db.prepare(`DELETE FROM event_series WHERE id LIKE 'srs-pubser-%'`).run();
  await db.prepare(`DELETE FROM events WHERE id LIKE 'evt-pubser-%'`).run();
  for (const id of [ON, OFF, PENDING, REJECTED, FOREIGN]) await seedEvent(id, BRAND_A);
  await seedEvent(B_ANCHOR, BRAND_B);
  await seedSeries('srs-pubser-ok', ON, 'confirmed', ON);
  await seedSeries('srs-pubser-pending', PENDING, 'pending', PENDING);
  await seedSeries('srs-pubser-rejected', REJECTED, 'rejected', REJECTED);
  // A legacy cross-brand row: brand A's event on a series anchored in brand B.
  await seedSeries('srs-pubser-foreign', B_ANCHOR, 'confirmed', FOREIGN);
});

const EXPECTED = {
  id: 'srs-pubser-ok',
  name: 'Name of srs-pubser-ok',
  cadence: 'weekly',
  day_of_week: 1,
  hour_of_day: 17,
  next: null,
  run_length: null,
};

describe('GET /api/v2/events/:id carries the event’s confirmed series', () => {
  test('an event on a confirmed series carries exactly the seven fields', async () => {
    const res = await get(`/api/v2/events/${ON}`);
    expect(res.status).toBe(200);
    expect(res.json.series).toEqual(EXPECTED);
  });

  test.each([
    ['on no series', OFF],
    ['on a pending suggestion', PENDING],
    ['on a rejected suggestion', REJECTED],
    ['on a series anchored in another brand', FOREIGN],
  ])('an event %s carries series: null', async (_label, id) => {
    const res = await get(`/api/v2/events/${id}`);
    expect(res.status).toBe(200);
    expect(res.json).toHaveProperty('series', null);
  });

  test('the event item itself is unchanged: no series key, no series_id', async () => {
    const { json } = await get(`/api/v2/events/${ON}`);
    expect(json.item).not.toHaveProperty('series');
    expect(json.item).not.toHaveProperty('series_id');
  });
});

describe('GET /api/v2/events carries a series map beside the items', () => {
  test('only the event on a confirmed, same-brand series is in the map', async () => {
    const res = await get(`/api/v2/events?brand=${BRAND_A}`);
    expect(res.status).toBe(200);
    expect(res.json.items.map((i: Json) => i.id).sort()).toEqual(
      [FOREIGN, OFF, ON, PENDING, REJECTED].sort()
    );
    expect(res.json.series).toEqual({ [ON]: EXPECTED });
  });

  test('another brand’s list never shows this brand’s series', async () => {
    const res = await get(`/api/v2/events?brand=${BRAND_B}`);
    expect(res.status).toBe(200);
    expect(res.json.series).toEqual({});
    expect(JSON.stringify(res.json)).not.toContain('srs-pubser');
  });

  test('no item carries a series key or series_id', async () => {
    const { json } = await get(`/api/v2/events?brand=${BRAND_A}`);
    for (const item of json.items) {
      expect(item).not.toHaveProperty('series');
      expect(item).not.toHaveProperty('series_id');
    }
  });
});

describe('what the public series object can never carry', () => {
  test('the field list is the five, next and run_length, and none is a state, a time, a reason or a count', () => {
    expect([...PUBLIC_SERIES_FIELDS]).toEqual([
      'id',
      'name',
      'cadence',
      'day_of_week',
      'hour_of_day',
      'next',
      'run_length',
    ]);
  });

  test('neither response leaks the lifecycle, the anchor or the audit times', async () => {
    const one = JSON.stringify((await get(`/api/v2/events/${ON}`)).json.series);
    const many = JSON.stringify((await get(`/api/v2/events?brand=${BRAND_A}`)).json.series);
    for (const text of [one, many]) {
      for (const banned of [
        'state',
        'venue_id',
        'anchor',
        'detected_at',
        'confirmed_at',
        'rejected_reason',
        'duplicate',
        'origin',
        'count',
      ]) {
        expect(text, banned).not.toContain(banned);
      }
    }
  });

  test('series_id is not a public event column', () => {
    expect(PUBLIC_EVENT_FIELDS.has('series_id')).toBe(false);
    expect(PUBLIC_EVENT_FIELDS.has('series')).toBe(false);
  });
});

// OSE-2251: "Part of Thursday Trivia, next Dec 5". `next` is the next LIVE date
// on the same series, after this one and after now, in the same brand.
describe('series.next: the next live date on the series', () => {
  const NEXT1 = 'evt-pubser-next1';
  const NEXT2 = 'evt-pubser-next2';
  const DRAFT = 'evt-pubser-draft';
  const PAST = 'evt-pubser-past';
  const OTHER_BRAND = 'evt-pubser-nextb';

  async function onSeries(id: string, brand: string, date: string, status: string) {
    await tenv.DB.prepare(
      `INSERT INTO events (id, brand_id, title, slug, status, is_published, start_date, end_date, timezone, series_id)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, 'America/Chicago', 'srs-pubser-ok')`
    )
      .bind(id, brand, `Public series fixture ${id}`, id, status, date, date)
      .run();
  }

  beforeEach(async () => {
    await onSeries(NEXT1, BRAND_A, '2099-06-08', 'active');
    await onSeries(NEXT2, BRAND_A, '2099-06-15', 'active');
    await onSeries(DRAFT, BRAND_A, '2099-06-02', 'draft');
    await onSeries(PAST, BRAND_A, '2020-06-01', 'active');
    // A legacy row: another brand's event pointing at brand A's series.
    await onSeries(OTHER_BRAND, BRAND_B, '2099-06-03', 'active');
  });

  test('skips drafts, past dates and other brands; picks the soonest after this one', async () => {
    const res = await get(`/api/v2/events/${ON}`);
    expect(res.json.series.next).toEqual({ id: NEXT1, start_date: '2099-06-08', starts_at: null });
  });

  test('a later date points further on; the last date has no next', async () => {
    expect((await get(`/api/v2/events/${NEXT1}`)).json.series.next.id).toBe(NEXT2);
    expect((await get(`/api/v2/events/${NEXT2}`)).json.series.next).toBeNull();
  });

  test('the list map carries the same next for each event', async () => {
    const res = await get(`/api/v2/events?brand=${BRAND_A}`);
    expect(res.json.series[ON].next.id).toBe(NEXT1);
    expect(res.json.series[NEXT1].next.id).toBe(NEXT2);
    expect(res.json.series[NEXT2].next).toBeNull();
    expect(JSON.stringify(res.json.series)).not.toContain(OTHER_BRAND);
    expect(JSON.stringify(res.json.series)).not.toContain(DRAFT);
  });

  test('the event page says "Part of" with the escaped name and links the next date', async () => {
    await tenv.DB.prepare(`UPDATE event_series SET series_name = ? WHERE id = 'srs-pubser-ok'`)
      .bind('<b>Trivia</b> & co')
      .run();
    const ctx = createExecutionContext();
    const res = await route(
      new Request(`https://ose.test/events/${ON}`, {
        headers: { 'CF-Connecting-IP': `203.0.113.${nextIp++ % 250}` },
      }),
      routerEnv,
      ctx
    );
    await waitOnExecutionContext(ctx);
    const html = await res.text();
    expect(html).toContain('data-testid="event-series"');
    expect(html).toContain('Part of <strong>&lt;b&gt;Trivia&lt;/b&gt; &amp; co</strong>');
    expect(html).not.toContain('<b>Trivia</b>');
    expect(html).toMatch(new RegExp(`data-testid="event-series-next" href="/events/${NEXT1}"`));
  });
});

// OSE-2250: "Session 2 of 6". The event's place and the run's length are
// labels the organizer writes: no person, no count of people.
describe('run_position and run_length: "Session 2 of 6" on the public side', () => {
  // Its own event: the public read of ON is cached by earlier tests in this file.
  const SESS = 'evt-pubser-session';

  async function page(id: string): Promise<string> {
    const ctx = createExecutionContext();
    const res = await route(
      new Request(`https://ose.test/events/${id}`, {
        headers: { 'CF-Connecting-IP': `203.0.113.${nextIp++ % 250}` },
      }),
      routerEnv,
      ctx
    );
    await waitOnExecutionContext(ctx);
    return res.text();
  }

  beforeEach(async () => {
    await tenv.DB.prepare(
      `UPDATE event_series SET run_length = 6 WHERE id = 'srs-pubser-ok'`
    ).run();
    await tenv.DB.prepare(
      `INSERT INTO events (id, brand_id, title, slug, status, is_published, start_date, end_date, timezone, series_id, run_position)
       VALUES (?, ?, ?, ?, 'active', 1, '2099-07-01', '2099-07-01', 'America/Chicago', 'srs-pubser-ok', 2)`
    )
      .bind(SESS, BRAND_A, `Public series fixture ${SESS}`, SESS)
      .run();
  });

  test('the event read carries run_position and the series its run_length', async () => {
    const res = await get(`/api/v2/events/${SESS}`);
    expect(res.json.series.run_length).toBe(6);
    expect(res.json.item.run_position).toBe(2);
  });

  test('the page says "Session 2 of 6"', async () => {
    const html = await page(SESS);
    expect(html).toContain('data-testid="event-session"');
    expect(html).toContain('Session 2 of 6');
  });

  test('no length on the series: the page says "Session 2"; no number: no line', async () => {
    await tenv.DB.prepare(
      `UPDATE event_series SET run_length = NULL WHERE id = 'srs-pubser-ok'`
    ).run();
    const html = await page(SESS);
    expect(html).toContain('Session 2');
    expect(html).not.toContain('Session 2 of');
    await tenv.DB.prepare(`UPDATE events SET run_position = NULL WHERE id = ?`).bind(SESS).run();
    expect(await page(SESS)).not.toContain('data-testid="event-session"');
  });
});

// OSE-2252: a skipped date leaves the list and the "Next:" pointer; its own
// page still opens and says there is no session that week.
describe('a skipped date on the public side', () => {
  const WK1 = 'evt-pubser-skip1';
  const WK2 = 'evt-pubser-skip2';
  const WK3 = 'evt-pubser-skip3';

  async function onSeries(id: string, date: string, skipped: string | null) {
    await tenv.DB.prepare(
      `INSERT INTO events (id, brand_id, title, slug, status, is_published, start_date, end_date, timezone, series_id, skipped_at)
       VALUES (?, ?, ?, ?, 'active', 1, ?, ?, 'America/Chicago', 'srs-pubser-ok', ?)`
    )
      .bind(id, BRAND_A, `Public series fixture ${id}`, id, date, date, skipped)
      .run();
  }

  async function page(id: string): Promise<string> {
    const ctx = createExecutionContext();
    const res = await route(
      new Request(`https://ose.test/events/${id}`, {
        headers: { 'CF-Connecting-IP': `203.0.113.${nextIp++ % 250}` },
      }),
      routerEnv,
      ctx
    );
    await waitOnExecutionContext(ctx);
    return res.text();
  }

  beforeEach(async () => {
    await onSeries(WK1, '2099-08-05', null);
    await onSeries(WK2, '2099-08-12', '2026-11-28T12:00:00.000Z');
    await onSeries(WK3, '2099-08-19', null);
  });

  test('"Next:" passes over the skipped week', async () => {
    expect((await get(`/api/v2/events/${WK1}`)).json.series.next.id).toBe(WK3);
    const list = await get(`/api/v2/events?brand=${BRAND_A}`);
    expect(list.json.series[WK1].next.id).toBe(WK3);
  });

  test('the list leaves the skipped date out; the others stay', async () => {
    const list = await get(`/api/v2/events?brand=${BRAND_A}`);
    const ids = (list.json.items as Array<{ id: string }>).map((e) => e.id);
    expect(ids).toContain(WK1);
    expect(ids).toContain(WK3);
    expect(ids).not.toContain(WK2);
  });

  test('its own page still opens and says there is no session that week', async () => {
    const html = await page(WK2);
    expect(html).toContain('data-testid="event-skipped"');
    expect(html).toContain('No session this week. The series goes on.');
    expect(html).toContain('data-testid="event-series"');
    expect(await page(WK1)).not.toContain('data-testid="event-skipped"');
  });
});
