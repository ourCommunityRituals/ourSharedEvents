/**
 * Link-out listing (owner, 2026-11-28).
 *
 * A library, rec centre or any other host lists an event here and keeps the
 * sign-up on its own site: the host's 5Ws link (the What card's `what_url`) is
 * the page's one button, and OurSharedEvents takes in nothing for the event.
 * The case that needs it most is a class for children, listed for parents, so
 * the tests are about what must never happen:
 *
 *   - no OurSharedEvents form stores anything for the event, whatever the form
 *     type and however the request arrives (router.ts refuses before any
 *     FORMS_DB read or write);
 *   - a printed or saved form link lands on the event page, not on a form;
 *   - the outbound link is https, carries no tracking tags, and leaves with no
 *     referrer; the Worker never fetches it;
 *   - the page offers no Register or Check in, and shows no picture of people.
 *
 * Runtime-bound (SELF.fetch, env.DB, env.FORMS_DB) → workers pool.
 */
import { env, SELF } from 'cloudflare:test';
import { describe, test, expect, beforeAll, vi, afterEach } from 'vitest';
import { eventFormPath } from '../src/lib/canonical';

interface TestEnv {
  DB: D1Database;
  FORMS_DB: D1Database;
  TEST_MIGRATION_STATEMENTS: string;
  TEST_FORMS_MIGRATION_STATEMENTS: string;
}
const E = env as unknown as TestEnv;
const ORIGIN = 'https://localhost';
const ADMIN = {
  Authorization: 'Bearer test-admin-key-e2e-2026',
  'Content-Type': 'application/json',
};
const HOST_LINK = 'https://library.example/kids/lego-club?session=7';
const TRACKED = `${HOST_LINK}&utm_source=flyer&utm_campaign=fall&fbclid=abc123&gclid=xyz`;
const PHOTO = 'https://photos.example/children-at-class.jpg';
const FORM_TYPES = ['register', 'checkin', 'survey', 'email-signup'] as const;

async function applyAll(db: D1Database, statementsJson: string): Promise<void> {
  for (const stmt of JSON.parse(statementsJson) as string[]) {
    try {
      await db.prepare(stmt).run();
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (
        m.includes('duplicate column name') ||
        m.includes('already exists') ||
        m.includes('no such column')
      ) {
        continue;
      }
      throw e;
    }
  }
}

beforeAll(async () => {
  await applyAll(E.DB, E.TEST_MIGRATION_STATEMENTS);
  await applyAll(E.FORMS_DB, E.TEST_FORMS_MIGRATION_STATEMENTS);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

let n = 0;
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

/** A live, listed event; `settings` is its settings_json. */
async function seed(settings: Record<string, unknown>, startsIn = 5) {
  const id = `linkout-${Date.now().toString(36)}-${n++}`;
  await E.DB.prepare(
    `INSERT INTO events (id, brand_id, title, slug, status, is_published, start_date, end_date,
                         location, h3_res7, listed_from, qr_verified, settings_json,
                         what_url, what_url_enabled, what_url_type, who_host, who_image_url,
                         what_video_url, created_at, updated_at)
     VALUES (?, 'root', ?, ?, 'active', 1, ?, ?, 'Hollyhock Library', '872664544ffffff',
             datetime('now', '-2 days'), 1, ?, ?, 1, 'workshop', 'Hollyhock Library', ?, ?,
             datetime('now'), datetime('now'))`
  )
    .bind(
      id,
      `Lego club ${id}`,
      id,
      inDays(startsIn),
      inDays(startsIn + 1),
      JSON.stringify(settings),
      TRACKED,
      PHOTO,
      'https://video.example/class-recap'
    )
    .run();
  return id;
}

const get = (path: string, init: RequestInit = {}) =>
  SELF.fetch(`${ORIGIN}${path}`, { redirect: 'manual', ...init });

async function submit(id: string, type: string) {
  return get(`/api/v2/events/${id}/forms/${type}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'A Parent', email: 'parent@example.com', rating: 5 }),
  });
}

async function storedRows(id: string): Promise<number> {
  let total = 0;
  for (const table of ['form_registrations', 'form_surveys', 'email_signups', 'checkin_counts']) {
    const r = await E.FORMS_DB.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE event_id = ?`)
      .bind(id)
      .first<{ c: number }>();
    total += r?.c ?? 0;
  }
  return total;
}

describe('a link-out listing takes in nothing', () => {
  test('every form type is refused with LINK_OUT_LISTING, and nothing is stored', async () => {
    const id = await seed({ linkOut: true });
    for (const type of FORM_TYPES) {
      const res = await submit(id, type);
      expect(res.status, type).toBe(403);
      expect(((await res.json()) as { code: string }).code, type).toBe('LINK_OUT_LISTING');
    }
    expect(await storedRows(id)).toBe(0);
  });

  test('control: the same event without the switch still takes a registration', async () => {
    const id = await seed({});
    const res = await submit(id, 'register');
    expect(res.status).toBe(200);
    expect(await storedRows(id)).toBeGreaterThan(0);
  });

  test('a stored "true" string or a number does not turn it on (only a JSON true)', async () => {
    for (const v of ['true', 1]) {
      const id = await seed({ linkOut: v });
      expect((await submit(id, 'register')).status, String(v)).toBe(200);
    }
  });

  test('a saved form link lands on the event page, in every form screen', async () => {
    const id = await seed({ linkOut: true });
    for (const type of ['register', 'checkin', 'survey']) {
      const res = await get(eventFormPath(id, type));
      expect(res.status, type).toBe(302);
      expect(new URL(res.headers.get('Location')!).pathname, type).toBe(`/events/${id}/${id}`);
    }
    const old = await get(`/forms/${id}?type=register`);
    expect(old.status).toBe(302);
    expect(new URL(old.headers.get('Location')!).pathname).toBe(`/events/${id}/${id}`);
  });
});

describe('the event page points the way', () => {
  test("the host's link is the one button: clean, https, no referrer; no Register, Check in or photos", async () => {
    const id = await seed({ linkOut: true });
    const res = await get(`/events/${id}/${id}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    const button = /<a [^>]*data-testid="event-link-out"[^>]*>/.exec(html)?.[0] ?? '';
    expect(button).toContain(`href="${HOST_LINK.replace(/&/g, '&amp;')}"`);
    expect(button).toContain('rel="noopener noreferrer nofollow"');
    for (const tag of ['utm_', 'fbclid', 'gclid']) expect(html).not.toContain(tag);
    expect(html).toContain('data-testid="event-link-out-note"');
    for (const testid of [
      'event-rsvp',
      'event-checkin',
      'event-choice-register',
      'event-choice-checkin',
    ]) {
      expect(html, testid).not.toContain(`data-testid="${testid}"`);
    }
    expect(html).not.toContain('/register"');
    expect(html).not.toContain(PHOTO);
    expect(html).not.toContain('video.example');
  });

  test('during the event: still no Check in', async () => {
    const id = await seed({ linkOut: true }, -1);
    await E.DB.prepare('UPDATE events SET end_date = ? WHERE id = ?').bind(inDays(1), id).run();
    const html = await (await get(`/events/${id}/${id}`)).text();
    expect(html).toContain('data-testid="event-link-out"');
    expect(html).not.toContain('data-testid="event-checkin"');
  });

  test('the page makes no outside request for the link (the Worker never fetches it)', async () => {
    const id = await seed({ linkOut: true });
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (u: unknown) => {
      seen.push(String(u instanceof Request ? u.url : u));
      return new Response('', { status: 404 });
    });
    await (await get(`/events/${id}/${id}`)).text();
    expect(seen.filter((u) => u.includes('library.example'))).toEqual([]);
  });
});

describe('writing the switch and the link', () => {
  async function put(id: string, body: unknown) {
    const res = await SELF.fetch(`${ORIGIN}/api/v2/admin/events/${id}`, {
      method: 'PUT',
      headers: ADMIN,
      body: JSON.stringify(body),
    });
    return res.status;
  }

  test('only true or false is taken for linkOut', async () => {
    const id = await seed({});
    for (const bad of ['yes', 1, null, {}]) {
      expect(await put(id, { settings: { linkOut: bad } }), JSON.stringify(bad)).toBe(400);
    }
    expect(await put(id, { settings: { linkOut: true } })).toBe(200);
    expect((await submit(id, 'register')).status).toBe(403);
  });

  test('the link is stored without tracking tags; http, javascript: and credentials are refused', async () => {
    const id = await seed({});
    expect(await put(id, { what_url: TRACKED })).toBe(200);
    const row = await E.DB.prepare('SELECT what_url FROM events WHERE id = ?')
      .bind(id)
      .first<{ what_url: string }>();
    expect(row?.what_url).toBe(HOST_LINK);
    for (const bad of [
      'http://library.example/kids',
      'javascript:alert(1)',
      'data:text/html,hi',
      'https://user:pass@library.example/kids',
    ]) {
      expect(await put(id, { what_url: bad }), bad).toBe(400);
    }
  });
});
