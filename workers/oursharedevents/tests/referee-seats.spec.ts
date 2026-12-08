/**
 * Referee seats and the referee screen (Part of OSE-2239, migration 0134).
 *
 * The organizer makes a numbered seat and sees its code once; only the hash is
 * kept. A referee with the code alone (no account) reads the league's round
 * and enters a score: confirmed at once, entered_by 'referee' and the seat,
 * audited with the seat as actor. Only the code's own league; never with the
 * add-on off, a taken-back seat or a wrong code; a seat holds no name; another
 * brand gets the same 404 as an unknown id; the public league page never says
 * which seat scored.
 */
import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { describe, test, expect, beforeAll, beforeEach } from 'vitest';
import { route, type RouterEnv } from '../src/router';
import { checkRateLimitAtomic } from '../src/lib/rate-limit-atomic';
import { CODE_ALPHABET, normalizeCode, newRefereeCode } from '../src/lib/referee-seats';

interface TestEnv {
  DB: D1Database;
  TEST_MIGRATION_STATEMENTS: string;
}
const tenv = env as unknown as TestEnv;
const routerEnv = env as unknown as RouterEnv;

const BRAND_A = 'brand-ref-a';
const BRAND_B = 'brand-ref-b';
const OWNER_A = 'owner-ref-a@example.com';
const OWNER_B = 'owner-ref-b@example.com';
const NIGHT = 'evt-ref-a1';
const B_NIGHT = 'evt-ref-b1';

function b64url(obj: unknown): string {
  return btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function asEmail(email: string): Record<string, string> {
  const now = Math.floor(Date.now() / 1000);
  return {
    'Cf-Access-Jwt-Assertion': `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({
      email,
      iat: now - 10,
      exp: now + 3600,
    })}.sig`,
    'Sec-Fetch-Site': 'same-origin',
  };
}
const A = asEmail(OWNER_A);
const B = asEmail(OWNER_B);
const NONE: Record<string, string> = {};

type Json = Record<string, any>;

async function call(method: string, path: string, headers: Record<string, string>, body?: unknown) {
  const ctx = createExecutionContext();
  const res = await route(
    new Request(`https://ose.test${path}`, {
      method,
      headers: body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    routerEnv,
    ctx
  );
  await waitOnExecutionContext(ctx);
  const text = await res.text();
  let json: Json = {};
  try {
    json = JSON.parse(text) as Json;
  } catch {
    /* empty */
  }
  return { status: res.status, json, text, headers: res.headers };
}

async function applyMigrations(): Promise<void> {
  for (const stmt of JSON.parse(tenv.TEST_MIGRATION_STATEMENTS) as string[]) {
    try {
      await tenv.DB.prepare(stmt).run();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/duplicate column name|already exists|no such column/.test(msg)) continue;
      throw e;
    }
  }
}

const all = async (sql: string, ...binds: unknown[]) =>
  (
    await tenv.DB.prepare(sql)
      .bind(...binds)
      .all<Record<string, unknown>>()
  ).results;

async function seedEvent(id: string, brand: string) {
  await tenv.DB.prepare(
    `INSERT INTO events (id, brand_id, title, slug, status, location, start_date, end_date, timezone)
     VALUES (?, ?, ?, ?, 'active', 'Harbor Cabins', '2099-06-06', '2099-06-06', 'America/Detroit')`
  )
    .bind(id, brand, `League night ${id}`, id)
    .run();
}

const addon = (brand: string, on: boolean) =>
  on
    ? tenv.DB.prepare(
        `INSERT OR IGNORE INTO brand_addon_grants (brand_id, addon, granted_at, granted_by)
         VALUES (?, 'referees', '2026-11-29T00:00:00Z', 'platform')`
      )
        .bind(brand)
        .run()
    : tenv.DB.prepare(`DELETE FROM brand_addon_grants WHERE brand_id = ?`).bind(brand).run();

const P = '/api/v2/admin/competitions';

/** A started league with four teams and a scheduled round robin on one night. */
async function league(as = A, night = NIGHT, status = 'active') {
  const made = await call('POST', P, as, { name: 'Tuesday Bocce', format: 'league' });
  expect(made.status, JSON.stringify(made.json)).toBe(201);
  const id = made.json.id as string;
  for (let i = 1; i <= 4; i++)
    expect(
      (await call('POST', `${P}/${id}/entries`, as, { label: `Team ${i}`, seed: i })).status
    ).toBe(201);
  expect((await call('POST', `${P}/${id}/schedule`, as, { event_ids: [night] })).status).toBe(200);
  if (status !== 'draft')
    expect((await call('PUT', `${P}/${id}`, as, { status: 'active' })).status).toBe(200);
  return id;
}

const seat = (id: string, as = A, body: Json = { adult: true }) =>
  call('POST', `${P}/${id}/referee-seats`, as, body);
const matches = (code: string, round?: number) =>
  call('POST', '/api/v2/referee/matches', NONE, round ? { code, round } : { code });
const refScore = (code: string, fixture: string, a: number, b: number) =>
  call('PUT', `/api/v2/referee/fixtures/${fixture}/result`, NONE, {
    code,
    score_a: a,
    score_b: b,
  });

beforeAll(async () => {
  await applyMigrations();
  for (const [email, brand] of [
    [OWNER_A, BRAND_A],
    [OWNER_B, BRAND_B],
  ])
    await tenv.DB.prepare(
      `INSERT OR IGNORE INTO admin_brand_memberships (email, brand_id, role) VALUES (?, ?, 'brand_owner')`
    )
      .bind(email, brand)
      .run();
});

beforeEach(async () => {
  for (const t of [
    'fixture_lineups',
    'fixture_results',
    'referee_seats',
    'bracket_seeds',
    'fixtures',
    'competition_entries',
    'competition_stages',
    'competitions',
    'brand_addon_grants',
    'rate_limit_buckets', // a bucket from one test must not count in the next
  ])
    await tenv.DB.prepare(`DELETE FROM ${t}`).run();
  await tenv.DB.prepare(`DELETE FROM admin_audit_log WHERE action = 'REFEREE_ENTER_RESULT'`).run();
  await tenv.DB.prepare(`DELETE FROM events WHERE id LIKE 'evt-ref-%'`).run();
  await seedEvent(NIGHT, BRAND_A);
  await seedEvent(B_NIGHT, BRAND_B);
  await addon(BRAND_A, true);
});

describe('the code', () => {
  test('12 letters from the no-look-alike alphabet; any case, spaces or dashes read the same', () => {
    const code = newRefereeCode();
    expect(code).toMatch(new RegExp(`^[${CODE_ALPHABET}]{12}$`));
    expect(CODE_ALPHABET).not.toMatch(/[ILOU01]/);
    const dashed = code.match(/.{4}/g)!.join('-').toLowerCase();
    expect(normalizeCode(dashed)).toBe(code);
    expect(normalizeCode(` ${code.slice(0, 6)} ${code.slice(6)} `)).toBe(code);
    expect(normalizeCode('ABCD-EFGH-IJK1')).toBeNull();
    expect(normalizeCode(42)).toBeNull();
  });
});

describe('the organizer makes seats', () => {
  test('a seat is a number and a code shown once; only the hash is stored', async () => {
    const id = await league();
    const r = await seat(id);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.seat).toMatchObject({ number: 1, label: 'Referee 1', games_scored: 0 });
    expect(r.json.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect((await seat(id)).json.seat.number).toBe(2);

    const rows = await all(`SELECT * FROM referee_seats`);
    expect(rows).toHaveLength(2);
    const plain = r.json.code.replace(/-/g, '');
    expect(JSON.stringify(rows)).not.toContain(plain);
    expect(String(rows[0].code_hash)).toMatch(/^[0-9a-f]{64}$/);

    const list = await call('GET', `${P}/${id}/referee-seats`, A);
    expect(list.json.addon).toBe(true);
    expect(list.text).not.toContain(plain);
    expect(list.json.seats.map((s: Json) => s.label)).toEqual(['Referee 1', 'Referee 2']);
  });

  test('a seat takes no name: the only field is the 18+ confirmation, and it is required', async () => {
    const id = await league();
    expect((await seat(id, A, {})).json.code).toBe('ADULT_REQUIRED');
    expect((await seat(id, A, { adult: 'yes' })).json.code).toBe('ADULT_REQUIRED');
    const named = await seat(id, A, { adult: true, name: 'Pat Umpire' });
    expect(named.status).toBe(400);
    expect(named.json.code).toBe('UNKNOWN_FIELD');
    expect(await all(`SELECT id FROM referee_seats`)).toHaveLength(0);
  });

  test('without the add-on a seat cannot be made, and every code of the brand stops', async () => {
    const id = await league();
    const r = await seat(id);
    await addon(BRAND_A, false);
    const refused = await seat(id);
    expect(refused.status).toBe(403);
    expect(refused.json.code).toBe('ADDON_REQUIRED');
    expect((await call('GET', `${P}/${id}/referee-seats`, A)).json.addon).toBe(false);
    const off = await matches(r.json.code);
    expect(off.status).toBe(403);
    expect(off.json.code).toBe('ADDON_OFF');
    await addon(BRAND_A, true);
    expect((await matches(r.json.code)).status).toBe(200);
  });

  test('another brand gets the same 404 as an unknown competition', async () => {
    const id = await league();
    const made = await seat(id);
    for (const r of [
      await call('GET', `${P}/${id}/referee-seats`, B),
      await seat(id, B),
      await call('DELETE', `${P}/${id}/referee-seats/${made.json.id}`, B),
    ]) {
      expect(r.status).toBe(404);
      expect(r.json.code).toBe('NOT_FOUND');
    }
    expect(await all(`SELECT id FROM referee_seats WHERE revoked_at IS NOT NULL`)).toHaveLength(0);
  });

  test('taking a seat back stops its code at once and keeps the scores it entered', async () => {
    const id = await league();
    const r = await seat(id);
    const m = (await matches(r.json.code)).json.matches[0];
    expect((await refScore(r.json.code, m.id, 12, 7)).status).toBe(200);
    const back = await call('DELETE', `${P}/${id}/referee-seats/${r.json.id}`, A);
    expect(back.status).toBe(200);
    expect(back.json.seat.revoked_at).toBeTruthy();
    expect(back.json.seat.games_scored).toBe(1);
    expect((await matches(r.json.code)).json.code).toBe('CODE_NOT_FOUND');
    expect(await all(`SELECT score_a FROM fixture_results`)).toEqual([{ score_a: 12 }]);
  });
});

describe('the referee scores with the code alone', () => {
  test("the round's matches: team labels, court, time; no person, no seat id, no code", async () => {
    const id = await league();
    const r = await seat(id);
    const res = await matches(r.json.code.toLowerCase());
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json.seat).toBe('Referee 1');
    expect(res.json.competition.name).toBe('Tuesday Bocce');
    expect(res.json.round).toBe(1);
    expect(res.json.matches).toHaveLength(2);
    expect(Object.keys(res.json.matches[0]).sort()).toEqual(
      ['a', 'b', 'final', 'id', 'score_a', 'score_b', 'where'].sort()
    );
    expect(res.text).not.toContain(r.json.id);
    expect(res.text).not.toMatch(/@|owner-ref/);
    expect(res.headers.get('Set-Cookie')).toBeNull();
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  test("a score is confirmed at once, records 'referee' and the seat, and is audited with the seat as actor", async () => {
    const id = await league();
    const r = await seat(id);
    const m = (await matches(r.json.code)).json.matches[0];
    const saved = await refScore(r.json.code, m.id, 12, 9);
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect(saved.json.fixture).toEqual({ id: m.id, score_a: 12, score_b: 9, state: 'confirmed' });
    expect(await all(`SELECT entered_by, entered_seat, state FROM fixture_results`)).toEqual([
      { entered_by: 'referee', entered_seat: r.json.id, state: 'confirmed' },
    ]);
    const audit = await all(
      `SELECT actor, brand_id, resource_id, outcome FROM admin_audit_log WHERE action = 'REFEREE_ENTER_RESULT'`
    );
    expect(audit).toEqual([
      {
        actor: `referee-seat:${r.json.id}`,
        brand_id: BRAND_A,
        resource_id: id,
        outcome: 'success',
      },
    ]);
    const table = await call('GET', `${P}/${id}`, A);
    expect(JSON.stringify(table.json)).toContain('"score_a":12');
  });

  test("a host's later correction clears the seat: the row says who last wrote it, by role", async () => {
    const id = await league();
    const r = await seat(id);
    const m = (await matches(r.json.code)).json.matches[0];
    await refScore(r.json.code, m.id, 12, 9);
    const host = await call('PUT', `${P}/${id}/fixtures/${m.id}/result`, A, {
      score_a: 12,
      score_b: 10,
    });
    expect(host.status).toBe(200);
    expect(await all(`SELECT entered_by, entered_seat FROM fixture_results`)).toEqual([
      { entered_by: 'host', entered_seat: null },
    ]);
  });

  test("only the code's own league: another league's match is not found and nothing is written", async () => {
    await addon(BRAND_B, true);
    const mine = await league();
    const theirs = await league(B, B_NIGHT);
    const r = await seat(mine);
    const other = (await call('GET', `${P}/${theirs}`, B)).json.fixtures[0].id as string;
    const res = await refScore(r.json.code, other, 12, 3);
    expect(res.status).toBe(404);
    expect(res.json.code).toBe('FIXTURE_NOT_FOUND');
    expect(await all(`SELECT * FROM fixture_results`)).toHaveLength(0);
  });

  test('a wrong, malformed or missing code gets one answer and writes nothing', async () => {
    const id = await league();
    await seat(id);
    const m = (await call('GET', `${P}/${id}`, A)).json.fixtures[0].id as string;
    for (const code of [newRefereeCode(), 'nope', undefined]) {
      const res = await call('PUT', `/api/v2/referee/fixtures/${m}/result`, NONE, {
        code,
        score_a: 1,
        score_b: 0,
      });
      expect(res.status).toBe(404);
      expect(res.json.code).toBe('CODE_NOT_FOUND');
    }
    expect(await all(`SELECT * FROM fixture_results`)).toHaveLength(0);
  });

  test('the atomic counter stops past its max, starts a new window, keeps callers apart and drops old rows', async () => {
    const e = { DB: tenv.DB, RATE_LIMIT_KEY_PEPPER: 'p'.repeat(40) };
    const hit = (k: string) => checkRateLimitAtomic(e, k, 3);
    expect([await hit('k1'), await hit('k1'), await hit('k1')]).toEqual([false, false, false]);
    expect(await hit('k1')).toBe(true);
    expect(await hit('k2')).toBe(false);
    // A new window: age the stored start by a whole window, so no test waits on a clock.
    await tenv.DB.prepare(
      `UPDATE rate_limit_buckets SET window_start = window_start - 61000`
    ).run();
    expect(await hit('k1')).toBe(false);
    // The row holds a keyed hash, never the key; no address anywhere.
    const rows = await all(`SELECT bucket FROM rate_limit_buckets`);
    expect(JSON.stringify(rows)).not.toContain('k1');
    // A row older than ten windows is deleted by the next write.
    await tenv.DB.prepare(`UPDATE rate_limit_buckets SET window_start = 1`).run();
    await hit('k3');
    expect(await all(`SELECT * FROM rate_limit_buckets`)).toHaveLength(1);
  });

  test('a burst of 44 guesses sent at once is still stopped, and every answer is a plain 404 or 429', async () => {
    await league();
    const burster = { 'CF-Connecting-IP': '203.0.113.91' };
    const answers = await Promise.all(
      Array.from({ length: 44 }, () =>
        call('POST', '/api/v2/referee/matches', burster, { code: newRefereeCode() })
      )
    );
    const statuses = answers.map((a) => a.status);
    // Never a 5xx or a 200: a wrong code is a 404 until the limit, then a 429.
    expect(statuses.filter((s) => s !== 404 && s !== 429)).toEqual([]);
    // Exact, not "at least": 44 at once give exactly the allowed number of plain
    // answers and exactly the rest stopped.
    const plain = statuses.filter((s) => s === 404).length;
    const stopped = statuses.filter((s) => s === 429).length;
    expect(
      plain,
      plain === 44
        ? 'all 44 answered 404: the count did not apply, check the database call first'
        : 'the burst gave a different number of plain answers than allowed'
    ).toBe(30);
    expect(stopped).toBe(14);
  });

  test('repeated wrong codes from one client are stopped with a 429, and the right code does not get around it', async () => {
    const id = await league();
    const r = await seat(id);
    const code = r.json.code as string;
    const m = (await matches(code)).json.matches[0].id as string;
    const guesser = { 'CF-Connecting-IP': '203.0.113.77' };
    const other = { 'CF-Connecting-IP': '203.0.113.78' };
    const guess = (headers: Record<string, string>, c: string) =>
      call('POST', '/api/v2/referee/matches', headers, { code: c });

    // Wrong guesses: every one is the same 404 until the limit, then 429. Never a 200.
    let firstStop = -1;
    for (let i = 1; i <= 45; i++) {
      const res = await guess(guesser, newRefereeCode());
      if (res.status === 429) {
        firstStop = i;
        break;
      }
      expect(res.status).toBe(404);
    }
    expect(firstStop, 'the limit never tripped in 45 guesses').toBeGreaterThan(1);
    expect(firstStop).toBeLessThanOrEqual(35);

    // The right code from the stopped client is stopped too, on both calls.
    expect((await guess(guesser, code)).status).toBe(429);
    const put = await call('PUT', `/api/v2/referee/fixtures/${m}/result`, guesser, {
      code,
      score_a: 1,
      score_b: 0,
    });
    expect(put.status).toBe(429);
    expect(await all(`SELECT * FROM fixture_results`)).toHaveLength(0);

    // Control: another client is not stopped, and the same code works for it.
    expect((await guess(other, code)).status).toBe(200);
  });

  test('hostile scores and bodies get a clean 4xx and write nothing', async () => {
    const id = await league();
    const r = await seat(id);
    const code = r.json.code as string;
    const m = (await matches(code)).json.matches[0].id as string;
    // Each call comes from its own address, so the per-client limit is not what is tested here.
    let n = 0;
    const put = (body: unknown) =>
      call(
        'PUT',
        `/api/v2/referee/fixtures/${m}/result`,
        { 'CF-Connecting-IP': `198.51.100.${++n % 250}` },
        body as Json
      );
    const bad: unknown[] = [
      -1,
      1000,
      1.5,
      '3',
      '٣',
      'NaN',
      null,
      [],
      {},
      true,
      1e21,
      9007199254740993,
    ];
    for (const v of bad) {
      for (const side of ['score_a', 'score_b'] as const) {
        const body: Json = { code, score_a: 2, score_b: 1 };
        body[side] = v;
        const res = await put(body);
        expect(res.status, `${side}=${JSON.stringify(v)}`).toBeGreaterThanOrEqual(400);
        expect(res.status, `${side}=${JSON.stringify(v)}`).toBeLessThan(500);
      }
    }
    // Wrong shapes of the whole body, and a body over the size limit.
    for (const body of [null, [], 'text', 7, { code: { a: 1 }, score_a: 1, score_b: 0 }]) {
      const res = await put(body);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }
    const ctx = createExecutionContext();
    const raw = await route(
      new Request(`https://ose.test/api/v2/referee/fixtures/${m}/result`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.251' },
        // Valid JSON with a valid score, padded with spaces: only the size guard can refuse it.
        body: JSON.stringify({ code, score_a: 2, score_b: 1 }) + ' '.repeat(200_000),
      }),
      routerEnv,
      ctx
    );
    await waitOnExecutionContext(ctx);
    expect(raw.status).toBeGreaterThanOrEqual(400);
    expect(raw.status).toBeLessThan(500);
    expect(await all(`SELECT * FROM fixture_results`)).toHaveLength(0);
    // Control: a clean score from the same seat is taken.
    expect((await refScore(code, m, 2, 1)).status).toBe(200);
  });

  test('the same rules as the host: no tie when the league has none, nothing in a draft or finished league', async () => {
    const id = await league();
    const r = await seat(id);
    const m = (await matches(r.json.code)).json.matches[0];
    expect((await refScore(r.json.code, m.id, 5, 5)).json.code).toBe('DRAW_NOT_ALLOWED');
    const extra = await call('PUT', `/api/v2/referee/fixtures/${m.id}/result`, NONE, {
      code: r.json.code,
      score_a: 1,
      score_b: 0,
      entered_by: 'host',
    });
    expect(extra.json.code).toBe('UNKNOWN_FIELD');
    expect((await call('PUT', `${P}/${id}`, A, { status: 'finished' })).status).toBe(200);
    expect((await refScore(r.json.code, m.id, 3, 1)).json.code).toBe('COMPETITION_FINISHED');

    const draft = await league(A, NIGHT, 'draft');
    const d = await seat(draft);
    const dm = (await call('GET', `${P}/${draft}`, A)).json.fixtures[0].id as string;
    expect((await refScore(d.json.code, dm, 3, 1)).json.code).toBe('COMPETITION_DRAFT');
    expect(await all(`SELECT * FROM fixture_results`)).toHaveLength(0);
  });

  test('the public league page never shows which seat scored', async () => {
    const id = await league();
    const r = await seat(id);
    const m = (await matches(r.json.code)).json.matches[0];
    await refScore(r.json.code, m.id, 12, 4);
    const page = await call('GET', `/competitions/${id}?tab=rounds`, NONE);
    expect(page.status).toBe(200);
    expect(page.text).toContain('12');
    expect(page.text).not.toContain(r.json.id);
    expect(page.text).not.toMatch(/Referee 1|referee-seat/);
  });
});

describe('the referee screen', () => {
  test('a noindex, no-store page with one h1 and a code box, and no cookie', async () => {
    const res = await call('GET', '/referee', NONE);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('X-Robots-Tag')).toContain('noindex');
    expect(res.headers.get('Set-Cookie')).toBeNull();
    expect(res.text.match(/<h1/g)).toHaveLength(1);
    expect(res.text).toContain('data-testid="referee-code-form"');
    // The code is never put in a URL or a cookie by the page.
    expect(res.text).not.toMatch(/document\.cookie|localStorage|\?code=/);
    expect(res.text).toContain('sessionStorage');
  });
});
