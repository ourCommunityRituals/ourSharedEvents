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
import { isValidHttpsTarget } from '../src/lib/shortlinks';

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

// Owner 2026-11-28: only a brand the platform vetted (mid or enterprise) may
// use link-out. 'root' is vetted for the tests that need a working listing;
// UNVETTED never is.
const UNVETTED = 'brand-linkout-unvetted';
const UNVETTED_OWNER = 'owner-linkout@example.com';

beforeAll(async () => {
  await applyAll(E.DB, E.TEST_MIGRATION_STATEMENTS);
  await applyAll(E.FORMS_DB, E.TEST_FORMS_MIGRATION_STATEMENTS);
  await E.DB.prepare(
    `INSERT OR REPLACE INTO brand_vetting (brand_id, capability, tier, vetted_at, vetted_by)
     VALUES ('root', 'link_out', 'mid', datetime('now'), 'platform')`
  ).run();
  await E.DB.prepare(
    `INSERT OR IGNORE INTO admin_brand_memberships (email, brand_id, role) VALUES (?, ?, 'brand_owner')`
  )
    .bind(UNVETTED_OWNER, UNVETTED)
    .run();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

let n = 0;
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

/** A live, listed event; `settings` is its settings_json. */
async function seed(
  settings: Record<string, unknown>,
  startsIn = 5,
  link: string | null = TRACKED,
  brand = 'root'
) {
  const id = `linkout-${Date.now().toString(36)}-${n++}`;
  await E.DB.prepare(
    `INSERT INTO events (id, brand_id, title, slug, status, is_published, start_date, end_date,
                         location, h3_res7, listed_from, qr_verified, settings_json,
                         what_url, what_url_enabled, what_url_type, who_host, who_image_url,
                         what_video_url, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', 1, ?, ?, 'Hollyhock Library', '872664544ffffff',
             datetime('now', '-2 days'), 1, ?, ?, ?, 'workshop', 'Hollyhock Library', ?, ?,
             datetime('now'), datetime('now'))`
  )
    .bind(
      id,
      brand,
      `Lego club ${id}`,
      id,
      inDays(startsIn),
      inDays(startsIn + 1),
      JSON.stringify(settings),
      link,
      link ? 1 : 0,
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
    expect(html).toContain('data-testid="event-link-out-domain">library.example</p>');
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
      // A link to someone's own network never goes on a public page.
      'https://localhost/kids',
      'https://127.0.0.1/kids',
      'https://2130706433/kids',
      'https://10.0.0.5/kids',
      'https://8.8.8.8/kids',
      'https://192.168.1.1/kids',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/kids',
      'https://printer.local/kids',
      'https://intranet/kids',
      'https://library.example:8443/kids',
      // Control characters and spaces are refused, not trimmed away.
      'https://library.example/kids\n<script>',
      'https://library.example/ki ds',
      'https://library.example/\u2028kids',
      // A look-alike name, and a link past the length cap.
      'https://xn--pple-43d.com/kids',
      `https://library.example/${'a'.repeat(600)}`,
    ]) {
      expect(await put(id, { what_url: bad }), bad).toBe(400);
    }
  });
});

describe('admin setup: turning link-out on and off for an existing event', () => {
  async function put(id: string, body: unknown) {
    const res = await SELF.fetch(`${ORIGIN}/api/v2/admin/events/${id}`, {
      method: 'PUT',
      headers: ADMIN,
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  }
  const linkOutOn = async (id: string) =>
    (
      await E.DB.prepare(
        `SELECT json_extract(settings_json, '$.linkOut') AS v FROM events WHERE id = ?`
      )
        .bind(id)
        .first<{ v: number | null }>()
    )?.v === 1;

  test('the switch is refused without a host link, and nothing changes', async () => {
    const id = await seed({}, 5, null);
    const r = await put(id, { settings: { linkOut: true } });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('LINK_OUT_NEEDS_LINK');
    expect(await linkOutOn(id)).toBe(false);
    expect((await submit(id, 'register')).status).toBe(200);
  });

  test('a link that cannot leave does not turn it on either', async () => {
    const id = await seed({}, 5, null);
    for (const bad of [
      'http://library.example/kids',
      'javascript:alert(1)',
      'https://u:p@library.example/',
    ]) {
      const r = await put(id, {
        what_url: bad,
        what_url_enabled: true,
        settings: { linkOut: true },
      });
      expect(r.status, bad).toBe(400);
      expect(await linkOutOn(id), bad).toBe(false);
    }
    // A clean link that is switched off is not a link the page shows.
    const off = await put(id, {
      what_url: HOST_LINK,
      what_url_enabled: false,
      settings: { linkOut: true },
    });
    expect(off.body.code).toBe('LINK_OUT_NEEDS_LINK');
  });

  test('on with the link: stored clean, answered, audited without the link', async () => {
    const id = await seed({}, 5, null);
    const r = await put(id, {
      what_url: TRACKED,
      what_url_enabled: true,
      settings: { linkOut: true },
    });
    expect(r.status).toBe(200);
    expect(r.body.linkOut).toEqual({ on: true });
    expect(r.body.what_url).toBe(HOST_LINK);
    expect((await submit(id, 'register')).status).toBe(403);
    const audit = await E.DB.prepare(
      `SELECT details FROM admin_audit_log WHERE action = 'EVENT_LINK_OUT_SWITCH' AND resource_id = ?`
    )
      .bind(id)
      .first<{ details: string }>();
    expect(JSON.parse(audit!.details)).toEqual({ link_out: true });
  });

  test('while on, the link cannot be removed or switched off', async () => {
    const id = await seed({ linkOut: true });
    for (const body of [{ what_url: null }, { what_url: '' }, { what_url_enabled: false }]) {
      const r = await put(id, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
    }
    expect((await submit(id, 'register')).status).toBe(403);
  });

  test('off: forms take sign-ups again and the host link is kept', async () => {
    const id = await seed({ linkOut: true });
    const r = await put(id, { settings: { linkOut: false } });
    expect(r.status).toBe(200);
    expect(r.body.linkOut).toEqual({ on: false });
    expect((await submit(id, 'register')).status).toBe(200);
    const row = await E.DB.prepare('SELECT what_url FROM events WHERE id = ?')
      .bind(id)
      .first<{ what_url: string }>();
    expect(row?.what_url).toBe(TRACKED);
  });

  test('create: link-out without a link is refused; the admin list carries the flag', async () => {
    const post = (body: unknown) =>
      SELF.fetch(`${ORIGIN}/api/v2/admin/events`, {
        method: 'POST',
        headers: ADMIN,
        body: JSON.stringify(body),
      });
    const bad = await post({
      title: 'Lego club no link',
      brand_id: 'root',
      attendance_mode: 'in_person',
      settings: { linkOut: true },
    });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { code: string }).code).toBe('LINK_OUT_NEEDS_LINK');

    const good = await post({
      title: 'Lego club with link',
      brand_id: 'root',
      attendance_mode: 'in_person',
      location: 'Hollyhock Library',
      what_url: TRACKED,
      what_url_enabled: true,
      settings: { linkOut: true },
    });
    expect(good.status, await good.clone().text()).toBe(201);
    const { id } = (await good.json()) as { id: string };
    const list = (await (
      await SELF.fetch(`${ORIGIN}/api/v2/admin/events?limit=100`, { headers: ADMIN })
    ).json()) as { items: Array<Record<string, unknown>> };
    const item = list.items.find((i) => i.id === id);
    expect(item?.link_out).toBe(1);
    expect(item?.what_url).toBe(HOST_LINK);
  });
});

describe('vetting: only brands the platform vetted (mid or enterprise) get link-out', () => {
  const KEY = ADMIN;
  function b64url(obj: unknown): string {
    return btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  const now = () => Math.floor(Date.now() / 1000);
  const OWNER_HEADERS = {
    'Cf-Access-Jwt-Assertion': `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({
      email: UNVETTED_OWNER,
      iat: now() - 10,
      exp: now() + 3600,
    })}.sig`,
    'Sec-Fetch-Site': 'same-origin',
    'Content-Type': 'application/json',
  };
  const vet = (headers: Record<string, string>, body: unknown) =>
    SELF.fetch(`${ORIGIN}/api/v2/admin/vetting`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(body),
    });
  const putEvent = (id: string, body: unknown) =>
    SELF.fetch(`${ORIGIN}/api/v2/admin/events/${id}`, {
      method: 'PUT',
      headers: KEY,
      body: JSON.stringify(body),
    });
  const audit = (action: string) =>
    E.DB.prepare(
      `SELECT details FROM admin_audit_log WHERE action = ? AND resource_id = ? ORDER BY rowid DESC`
    )
      .bind(action, UNVETTED)
      .first<{ details: string }>();

  test('a brand cannot vet itself; free, missing or unknown values are refused', async () => {
    await E.DB.prepare('DELETE FROM brand_vetting WHERE brand_id = ?').bind(UNVETTED).run();
    const self = await vet(OWNER_HEADERS, {
      brand_id: UNVETTED,
      capability: 'link_out',
      tier: 'enterprise',
      on: true,
    });
    expect(self.status).toBe(404);
    for (const body of [
      { brand_id: UNVETTED, capability: 'link_out', tier: 'free', on: true },
      { brand_id: UNVETTED, capability: 'link_out', on: true },
      { brand_id: UNVETTED, capability: 'everything', tier: 'mid', on: true },
      { brand_id: UNVETTED, capability: 'link_out', tier: 'mid', on: 'yes' },
    ]) {
      expect((await vet(KEY, body)).status, JSON.stringify(body)).toBe(400);
    }
    const n = await E.DB.prepare('SELECT COUNT(*) AS c FROM brand_vetting WHERE brand_id = ?')
      .bind(UNVETTED)
      .first<{ c: number }>();
    expect(n?.c).toBe(0);
  });

  test('unvetted: link-out is refused at create and on edit, and nothing changes', async () => {
    await E.DB.prepare('DELETE FROM brand_vetting WHERE brand_id = ?').bind(UNVETTED).run();
    const created = await SELF.fetch(`${ORIGIN}/api/v2/admin/events`, {
      method: 'POST',
      headers: KEY,
      body: JSON.stringify({
        title: 'Unvetted link-out',
        brand_id: UNVETTED,
        attendance_mode: 'online',
        what_url: HOST_LINK,
        what_url_enabled: true,
        settings: { linkOut: true },
      }),
    });
    expect(created.status).toBe(403);
    expect(((await created.json()) as { code: string }).code).toBe('LINK_OUT_NOT_VETTED');

    const id = await seed({}, 5, HOST_LINK, UNVETTED);
    const r = await putEvent(id, { settings: { linkOut: true } });
    expect(r.status).toBe(403);
    expect(((await r.json()) as { code: string }).code).toBe('LINK_OUT_NOT_VETTED');
    expect((await submit(id, 'register')).status).toBe(200);
  });

  test('vetted, then revoked: audited both ways; revoked takes the button off and keeps forms closed', async () => {
    const granted = await vet(KEY, {
      brand_id: UNVETTED,
      capability: 'link_out',
      tier: 'mid',
      on: true,
    });
    expect(granted.status).toBe(200);
    expect(await granted.json()).toMatchObject({
      vetting: { link_out: { on: true, tier: 'mid' } },
    });
    expect(JSON.parse((await audit('BRAND_VETTING_GRANTED'))!.details)).toEqual({
      capability: 'link_out',
      tier: 'mid',
    });

    const id = await seed({}, 5, HOST_LINK, UNVETTED);
    expect((await putEvent(id, { settings: { linkOut: true } })).status).toBe(200);
    let html = await (await get(`/events/${id}/${id}`)).text();
    expect(html).toContain('data-testid="event-link-out"');

    const revoked = await vet(KEY, { brand_id: UNVETTED, capability: 'link_out', on: false });
    expect(revoked.status).toBe(200);
    expect(await audit('BRAND_VETTING_REVOKED')).not.toBeNull();

    html = await (await get(`/events/${id}/${id}`)).text();
    expect(html).not.toContain('data-testid="event-link-out"');
    expect(html).not.toContain('library.example');
    expect(html).toContain('data-testid="event-link-out-note"');
    expect((await submit(id, 'register')).status).toBe(403);
    // Turning it off needs no vetting.
    expect((await putEvent(id, { settings: { linkOut: false } })).status).toBe(200);
  });

  test('QR short-link targets are held to the same link rule', () => {
    expect(isValidHttpsTarget(HOST_LINK)).toBe(true);
    for (const bad of [
      'https://localhost/x',
      'https://10.0.0.1/x',
      'https://u:p@library.example/x',
      'https://xn--pple-43d.com/x',
      'https://library.example:444/x',
      'http://library.example/x',
    ]) {
      expect(isValidHttpsTarget(bad), bad).toBe(false);
    }
  });
});
