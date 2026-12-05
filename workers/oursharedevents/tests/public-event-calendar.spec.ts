import { describe, test, expect, beforeAll } from 'vitest';
import { env, SELF } from 'cloudflare:test';
import { PUBLIC_READ_MAX } from '../src/lib/public-read-limit';
import { EDGE_WINDOW_SECONDS } from '../src/lib/edge-rate-limit';
import { rateLimitKvKey } from '../src/lib/rate-limit';

interface TestEnv {
  DB: D1Database;
  TEST_MIGRATION_STATEMENTS: string;
}

const BRAND = 'ose1358-test';

// The default event starts 02:00Z, 30 days from now, so it is always in the future
// (a fixed date turned these tests red once it passed). Chicago local parts and the
// compact UTC form are derived from the same instant, DST included.
const DEFAULT_START = new Date(Date.now() + 30 * 86_400_000);
DEFAULT_START.setUTCHours(2, 0, 0, 0);
const DEFAULT_END = new Date(DEFAULT_START.getTime() + 2 * 3_600_000);
const startIso = DEFAULT_START.toISOString();
const endIso = DEFAULT_END.toISOString();
const compactUtc = (d: Date): string => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
function chicagoLocal(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(d);
  const get = (t: string): string => parts.find((x) => x.type === t)?.value ?? '';
  return `${get('year')}${get('month')}${get('day')}T${get('hour')}${get('minute')}${get('second')}`;
}

async function applyMigrations(): Promise<void> {
  const tenv = env as unknown as TestEnv;
  const stmts: string[] = JSON.parse(tenv.TEST_MIGRATION_STATEMENTS);
  for (const stmt of stmts) {
    try {
      await tenv.DB.prepare(stmt).run();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      if (
        msg.includes('duplicate column name') ||
        msg.includes('already exists') ||
        msg.includes('no such column')
      ) {
        continue;
      }
      throw e;
    }
  }
}

async function seedEvent(opts: {
  id: string;
  status?: string;
  isPublished?: number;
  startDate?: string | null;
  endDate?: string | null;
  timezone?: string | null;
  startsAt?: string | null;
  title?: string;
  description?: string;
}): Promise<void> {
  const tenv = env as unknown as TestEnv;
  await tenv.DB.prepare(`DELETE FROM shortlinks WHERE event_id = ?`).bind(opts.id).run();
  await tenv.DB.prepare(`DELETE FROM events WHERE id = ?`).bind(opts.id).run();
  await tenv.DB.prepare(
    `INSERT INTO events (id, brand_id, title, slug, status, is_published, location, description,
                         start_date, end_date, timezone, starts_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
  )
    .bind(
      opts.id,
      BRAND,
      opts.title ?? 'Calendar, commas; and details',
      opts.id,
      opts.status ?? 'active',
      opts.isPublished ?? 1,
      'Eagles Bowl',
      opts.description ?? 'Bring friends.',
      opts.startDate === undefined ? startIso : opts.startDate,
      opts.endDate === undefined ? endIso : opts.endDate,
      opts.timezone === undefined ? 'America/Chicago' : opts.timezone,
      opts.startsAt ?? null
    )
    .run();
}

async function seedShortlink(eventId: string, code = 'AbC123', clicks = 0): Promise<void> {
  const tenv = env as unknown as TestEnv;
  await tenv.DB.prepare(
    `INSERT INTO shortlinks (code, event_id, kind, clicks, created_at)
       VALUES (?, ?, 'public', ?, datetime('now'))`
  )
    .bind(code, eventId, clicks)
    .run();
}

beforeAll(async () => {
  await applyMigrations();
});

describe('calendar event seed defaults', () => {
  test('omitted dates and timezone use defaults, while explicit nulls are retained', async () => {
    const defaultsId = 'evt_calendar_seed_defaults';
    const nullsId = 'evt_calendar_seed_nulls';
    await seedEvent({ id: defaultsId });
    await seedEvent({
      id: nullsId,
      startDate: null,
      endDate: null,
      timezone: null,
      startsAt: null,
    });
    const db = (env as unknown as TestEnv).DB;
    const getDates = (id: string) =>
      db
        .prepare('SELECT start_date, end_date, timezone, starts_at FROM events WHERE id = ?')
        .bind(id)
        .first();
    expect(await getDates(defaultsId)).toEqual({
      start_date: startIso,
      end_date: endIso,
      timezone: 'America/Chicago',
      starts_at: null,
    });
    expect(await getDates(nullsId)).toEqual({
      start_date: null,
      end_date: null,
      timezone: null,
      starts_at: null,
    });
    const res = await SELF.fetch(`https://t.test/events/${nullsId}/calendar.ics`);
    expect(res.status).toBe(409);
    expect(await res.text()).toContain('EVENT_TIME_MISSING');
  });
});

describe('OSE-1358 public event calendar action', () => {
  test('public event page renders Add to calendar beside Share', async () => {
    const eventId = 'evt_ose1358_page_action';
    await seedEvent({ id: eventId });

    const res = await SELF.fetch(`https://t.test/events/${eventId}`);
    expect(res.status).toBe(200);
    const html = await res.text();

    expect(html).toContain('data-testid="event-actions"');
    expect(html).toContain('data-testid="share-btn"');
    expect(html).toContain('data-testid="add-to-calendar"');
    expect(html).toContain(`href="/events/${eventId}/calendar.ics"`);
  });

  test('Add to calendar is a disclosure offering Google + .ics deep links', async () => {
    const eventId = 'evt_ose1358_page_menu';
    // Default seed: start 02:00Z 30 days from now, end 04:00Z, America/Chicago.
    await seedEvent({ id: eventId });

    const res = await SELF.fetch(`https://t.test/events/${eventId}`);
    expect(res.status).toBe(200);
    const html = await res.text();

    // CSP-safe <details> disclosure, no inline JS handler.
    expect(html).toContain('class="ose-calendar-menu"');
    // Google Calendar deep link on the event's own UTC instant.
    expect(html).toContain('data-testid="add-to-calendar-google"');
    expect(html).toContain('https://calendar.google.com/calendar/render');
    expect(html).toContain(`dates=${compactUtc(DEFAULT_START)}/${compactUtc(DEFAULT_END)}`);
    // .ics option preserved (Apple / Outlook desktop / everywhere).
    expect(html).toContain('data-testid="add-to-calendar-ics"');
    expect(html).toContain(`href="/events/${eventId}/calendar.ics"`);
    // never-who: the calendar link carries no scan-ingest path or tracking params.
    expect(html).not.toContain('utm_');
  });

  test('a date-only event offers its calendar day as an all-day Google link', async () => {
    const eventId = 'evt_calendar_date_only_google';
    const date = startIso.slice(0, 10);
    const nextDay = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000)
      .toISOString()
      .slice(0, 10);
    await seedEvent({ id: eventId, startDate: date, endDate: date, startsAt: null });

    const res = await SELF.fetch(`https://t.test/events/${eventId}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(
      `dates=${date.replace(/-/g, '')}/${nextDay.replace(/-/g, '')}`
    );
  });
});

describe('OSE-1358 public event calendar download', () => {
  test('server-generates an ICS in the event timezone with the public shortlink', async () => {
    const eventId = 'evt_ose1358_calendar_ics';
    await seedEvent({ id: eventId });
    await seedShortlink(eventId);

    const res = await SELF.fetch(`https://t.test/events/${eventId}/calendar.ics`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/calendar');
    expect(res.headers.get('Content-Disposition')).toContain('.ics');
    expect(res.headers.get('Set-Cookie')).toBeNull();

    const body = await res.text();
    expect(body).toContain('BEGIN:VCALENDAR');
    expect(body).toContain('BEGIN:VEVENT');
    expect(body).toContain(`DTSTART;TZID=America/Chicago:${chicagoLocal(DEFAULT_START)}`);
    expect(body).toContain(`DTEND;TZID=America/Chicago:${chicagoLocal(DEFAULT_END)}`);
    expect(body).toContain('SUMMARY:Calendar\\, commas\\; and details');
    expect(body).toContain('DESCRIPTION:Bring friends.\\n\\nhttps://t.test/s/AbC123');
    expect(body).toContain('URL:https://t.test/s/AbC123');
    expect(body).not.toContain(eventId);
    expect(body).not.toContain('/q/');
    expect(body).not.toContain('utm_');
    expect(body).not.toContain('anon');
    expect(body).not.toContain('cookie');
    expect(body).not.toContain('session');
  });

  // PO decision 2026-10-07 (OSE-1643): a live event's page opens by link while
  // it is off the map, and its calendar file follows the page. The third case
  // here used to be { active, isPublished: 0 } → 404; it is the next test now.
  test('calendar download follows public gating for draft, ready, and not-live off-map events', async () => {
    const cases = [
      { id: 'evt_ose1358_draft', status: 'draft', isPublished: 1 },
      { id: 'evt_ose1358_ready', status: 'ready', isPublished: 1 },
      { id: 'evt_ose1643_draft_offmap', status: 'draft', isPublished: 0 },
      { id: 'evt_ose1643_ready_offmap', status: 'ready', isPublished: 0 },
      { id: 'evt_ose1643_archived_offmap', status: 'archived', isPublished: 0 },
    ];

    for (let i = 0; i < cases.length; i++) {
      const c = cases[i];
      await seedEvent({ id: c.id, status: c.status, isPublished: c.isPublished });
      await seedShortlink(c.id, `Gate${i}A`);
      const res = await SELF.fetch(`https://t.test/events/${c.id}/calendar.ics`);
      expect(res.status, `${c.status}, is_published ${c.isPublished}`).toBe(404);
    }
  });

  test('a live event that is off the map: the calendar file downloads, as its page opens by link', async () => {
    const eventId = 'evt_ose1358_unpublished';
    await seedEvent({ id: eventId, status: 'active', isPublished: 0 });
    await seedShortlink(eventId, 'OffMp1');
    const res = await SELF.fetch(`https://t.test/events/${eventId}/calendar.ics`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/calendar');
    expect(await res.text()).toContain('URL:https://t.test/s/OffMp1');
  });

  test('calendar download requires an existing public shortlink and does not mutate click counts', async () => {
    const missingEventId = 'evt_ose1358_no_shortlink';
    await seedEvent({ id: missingEventId });
    const missing = await SELF.fetch(`https://t.test/events/${missingEventId}/calendar.ics`);
    expect(missing.status).toBe(409);
    expect(await missing.text()).toContain('PUBLIC_SHORTLINK_MISSING');

    const eventId = 'evt_ose1358_no_mutation';
    await seedEvent({ id: eventId });
    await seedShortlink(eventId, 'NoMut8', 0);
    const res = await SELF.fetch(`https://t.test/events/${eventId}/calendar.ics`);
    expect(res.status).toBe(200);

    const row = await (env as unknown as TestEnv).DB.prepare(
      `SELECT clicks FROM shortlinks WHERE code = ?`
    )
      .bind('NoMut8')
      .first<{ clicks: number }>();
    expect(row?.clicks).toBe(0);
  });
});

describe('OSE-2022 the per-event calendar file is rate-limited like other public reads', () => {
  test('a caller past the limit gets 429; another caller is unaffected', async () => {
    const eventId = 'evt_ose2022_calendar_limit';
    await seedEvent({ id: eventId });
    await seedShortlink(eventId, 'Lim2A2');
    const url = `https://t.test/events/${eventId}/calendar.ics`;
    const ip = '203.0.113.221';
    expect((await SELF.fetch(url, { headers: { 'CF-Connecting-IP': ip } })).status).toBe(200);
    // Spend the rest of this caller's minute.
    const E = env as unknown as { RATE_LIMIT_KV: KVNamespace; RATE_LIMIT_KEY_PEPPER?: string };
    const key = await rateLimitKvKey(`publicread:event-calendar:${ip}`, E.RATE_LIMIT_KEY_PEPPER);
    await E.RATE_LIMIT_KV.put(
      key,
      JSON.stringify({ count: PUBLIC_READ_MAX, resetAt: Date.now() + 60_000, max: PUBLIC_READ_MAX })
    );
    const limited = await SELF.fetch(url, { headers: { 'CF-Connecting-IP': ip } });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBe(String(EDGE_WINDOW_SECONDS));
    const other = await SELF.fetch(url, { headers: { 'CF-Connecting-IP': '203.0.113.222' } });
    expect(other.status).toBe(200);
  });
});

describe('OSE-1313 calendar prefers the canonical UTC start instant', () => {
  test('a timed event (starts_at) anchors DTSTART at its wall time in the event zone, not UTC midnight', async () => {
    const eventId = 'evt_ose1313_calendar_starts_at';
    // Date-only start_date + 18:30 in Chicago (CDT, UTC-5) → 23:30Z.
    await seedEvent({
      id: eventId,
      startDate: '2026-10-24',
      endDate: '2026-10-24',
      timezone: 'America/Chicago',
      startsAt: '2026-10-24T23:30:00Z',
    });
    await seedShortlink(eventId, 'Tz13A1');

    const res = await SELF.fetch(`https://t.test/events/${eventId}/calendar.ics`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('DTSTART;TZID=America/Chicago:20261024T183000');
    // A date-only end_date lands before the timed start → one-hour default, never a negative span.
    expect(body).toContain('DTEND;TZID=America/Chicago:20261024T193000');
  });

  test('a date-only event (no starts_at) keeps the prior start_date behaviour', async () => {
    const eventId = 'evt_ose1313_calendar_date_only';
    await seedEvent({
      id: eventId,
      startDate: '2026-10-24',
      endDate: '2026-10-24',
      startsAt: null,
    });
    await seedShortlink(eventId, 'Tz13B1');

    const res = await SELF.fetch(`https://t.test/events/${eventId}/calendar.ics`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('DTSTART;TZID=America/Chicago:20261023T190000');
    expect(body).toContain('DTEND;TZID=America/Chicago:20261023T200000');
  });

  test('a date-only event without timezone uses UTC and a one-hour end', async () => {
    const eventId = 'evt_ose1313_calendar_date_only_utc';
    await seedEvent({
      id: eventId,
      startDate: '2026-10-24',
      endDate: null,
      timezone: null,
      startsAt: null,
    });
    await seedShortlink(eventId, 'Tz13D1');

    const res = await SELF.fetch(`https://t.test/events/${eventId}/calendar.ics`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('DTSTART:20261024T000000Z');
    expect(body).toContain('DTEND:20261024T010000Z');
  });
});

describe('OSE-1313 multi-day timed event: date-only end is a day in the event zone (PR #657 review)', () => {
  test('end_date 2026-10-25 ends at 23:59:59 Chicago, not UTC midnight read back as the 24th', async () => {
    const eventId = 'evt_ose1313_calendar_multiday';
    await seedEvent({
      id: eventId,
      startDate: '2026-10-24',
      endDate: '2026-10-25',
      timezone: 'America/Chicago',
      startsAt: '2026-10-24T23:00:00Z',
    });
    await seedShortlink(eventId, 'Tz13C1');

    const body = await (await SELF.fetch(`https://t.test/events/${eventId}/calendar.ics`)).text();
    expect(body).toContain('DTSTART;TZID=America/Chicago:20261024T180000');
    expect(body).toContain('DTEND;TZID=America/Chicago:20261025T235959');
  });
});
