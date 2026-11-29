/**
 * The TV's league board: GET /api/v2/events/:id/league-board (OSE-528).
 *
 * Next matches by court, latest scores, the bracket and its champion, for one
 * night. Labels, courts, times and game scores only: the display shows no
 * count of people (AGENTS.md invariant 5), and no person, ever. The no-count
 * gate walks every number in the answer and allows only scores and rounds.
 * Only counted scores show, only active or finished competitions, only the
 * event's own brand. Same visibility as display-config: 404 / 403.
 */
import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { describe, test, expect, beforeAll, beforeEach } from 'vitest';
import { route, type RouterEnv } from '../src/router';

interface TestEnv {
  DB: D1Database;
  TEST_MIGRATION_STATEMENTS: string;
}
const tenv = env as unknown as TestEnv;
const routerEnv = env as unknown as RouterEnv;

const BRAND_A = 'brand-lb-a';
const BRAND_B = 'brand-lb-b';
const OWNER_A = 'owner-lb-a@example.com';
const OWNER_B = 'owner-lb-b@example.com';
const NIGHT = 'evt-lb-a1';
const B_NIGHT = 'evt-lb-b1';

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
  return { status: res.status, json, text };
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
    .bind(id, brand, `Bocce weekend ${id}`, id)
    .run();
}

const P = '/api/v2/admin/competitions';

/** A started competition of brand A with n teams, seeded 1..n. */
async function weekend(n: number, extra: Json = {}) {
  const made = await call('POST', P, A, {
    name: 'Bocce Weekend',
    format: 'one_off',
    sport: 'bocce_league',
    ...extra,
  });
  expect(made.status, JSON.stringify(made.json)).toBe(201);
  const id = made.json.id as string;
  const teams: string[] = [];
  for (let i = 1; i <= n; i++) {
    const e = await call('POST', `${P}/${id}/entries`, A, { label: `Team ${i}`, seed: i });
    expect(e.status, JSON.stringify(e.json)).toBe(201);
    teams.push(e.json.id);
  }
  expect((await call('PUT', `${P}/${id}`, A, { status: 'active' })).status).toBe(200);
  return { id, teams };
}

const score = (id: string, fx: string, a: number, b: number) =>
  call('PUT', `${P}/${id}/fixtures/${fx}/result`, A, { score_a: a, score_b: b });

const board = (eventId: string, headers: Record<string, string> = {}) =>
  call('GET', `/api/v2/events/${eventId}/league-board`, headers);

/** Keys whose number is a game score or a round. Nothing else may be a number. */
const NUMBER_KEYS = new Set(['score_a', 'score_b', 'round', 'rounds']);
/** Every key the answer may carry, at any depth. */
const ALLOWED_KEYS = new Set([
  'competitions',
  'name',
  'next',
  'latest',
  'brackets',
  'a',
  'b',
  'court',
  'time',
  'score_a',
  'score_b',
  'bracket',
  'rounds',
  'champion',
  'games',
  'round',
  'bye',
  'through',
]);

/** Walk the answer: every key allowlisted, every number a score or a round. */
function noCountGate(node: unknown, key = '', path = '$'): string[] {
  const bad: string[] = [];
  if (typeof node === 'number' && !NUMBER_KEYS.has(key)) bad.push(`${path} = ${node}`);
  if (Array.isArray(node))
    node.forEach((x, i) => bad.push(...noCountGate(x, key, `${path}[${i}]`)));
  else if (node && typeof node === 'object')
    for (const [k, v] of Object.entries(node)) {
      if (!ALLOWED_KEYS.has(k)) bad.push(`${path}.${k} (key not allowed)`);
      bad.push(...noCountGate(v, k, `${path}.${k}`));
    }
  return bad;
}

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
    'bracket_seeds',
    'fixtures',
    'competition_entries',
    'competition_stages',
    'competitions',
  ])
    await tenv.DB.prepare(`DELETE FROM ${t}`).run();
  await tenv.DB.prepare(`DELETE FROM events WHERE id LIKE 'evt-lb-%'`).run();
  await seedEvent(NIGHT, BRAND_A);
  await seedEvent(B_NIGHT, BRAND_B);
});

/** Four teams, a round robin on NIGHT, the first two matches on courts with times. */
async function roundRobinNight() {
  const { id, teams } = await weekend(4);
  const s = await call('POST', `${P}/${id}/schedule`, A, { event_ids: [NIGHT] });
  expect(s.status, JSON.stringify(s.json)).toBeLessThan(300);
  const fixtures = (await all(
    `SELECT id FROM fixtures WHERE competition_id = ? ORDER BY round, id`,
    id
  )) as { id: string }[];
  expect(fixtures.length).toBeGreaterThanOrEqual(2);
  await call('PUT', `${P}/${id}/fixtures/${fixtures[0].id}`, A, {
    slot_label: 'Court 1',
    slot_time: '10:00',
  });
  await call('PUT', `${P}/${id}/fixtures/${fixtures[1].id}`, A, {
    slot_label: 'Court 2',
    slot_time: '10:00',
  });
  return { id, teams, fixtures: fixtures.map((f) => f.id) };
}

describe('who may see the board', () => {
  test('a missing event is 404; an event that is not live is 403', async () => {
    expect((await board('evt-lb-missing')).status).toBe(404);
    await tenv.DB.prepare(
      `INSERT INTO events (id, brand_id, title, slug, status, location, start_date, end_date, timezone)
       VALUES ('evt-lb-draft', ?, 'Draft night', 'evt-lb-draft', 'draft', 'Hall', '2099-06-06', '2099-06-06', 'America/Detroit')`
    )
      .bind(BRAND_A)
      .run();
    const r = await board('evt-lb-draft');
    expect(r.status).toBe(403);
    expect(r.json.code).toBe('NOT_RENDERABLE');
  });

  test('a night with no league answers an empty list, not an error', async () => {
    const r = await board(NIGHT);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ competitions: [] });
  });
});

describe('what the board shows', () => {
  test('next up by court and time, then the latest scores, by team label', async () => {
    const { id, fixtures } = await roundRobinNight();
    expect((await score(id, fixtures[0], 12, 7)).status).toBe(200);
    const r = await board(NIGHT);
    expect(r.status).toBe(200);
    const [c] = r.json.competitions;
    expect(c.name).toBe('Bocce Weekend');
    expect(c.latest).toHaveLength(1);
    expect(c.latest[0]).toMatchObject({ court: 'Court 1', time: '10:00', score_a: 12, score_b: 7 });
    expect(c.latest[0].a).toMatch(/^Team \d$/);
    expect(c.next[0]).toMatchObject({ court: 'Court 2', time: '10:00', score_a: null });
    // The scored match is no longer "next".
    expect(c.next.some((m: Json) => m.court === 'Court 1')).toBe(false);
  });

  test('a provisional or disputed score waits: it is neither shown nor counted', async () => {
    const { id, fixtures } = await roundRobinNight();
    await score(id, fixtures[0], 12, 7);
    for (const state of ['provisional', 'disputed']) {
      await tenv.DB.prepare(`UPDATE fixture_results SET state = ? WHERE fixture_id = ?`)
        .bind(state, fixtures[0])
        .run();
      const [c] = (await board(NIGHT)).json.competitions;
      expect(c.latest, state).toEqual([]);
      expect(JSON.stringify(c), state).not.toContain('"score_a":12');
    }
  });

  test('a draft competition, and another brand’s competition, never show', async () => {
    const { id } = await roundRobinNight();
    await tenv.DB.prepare(`UPDATE competitions SET status = 'draft' WHERE id = ?`).bind(id).run();
    expect((await board(NIGHT)).json.competitions).toEqual([]);
    await tenv.DB.prepare(`UPDATE competitions SET status = 'active', brand_id = ? WHERE id = ?`)
      .bind(BRAND_B, id)
      .run();
    expect((await board(NIGHT)).json.competitions).toEqual([]);
  });

  test('only matches on this night: a match moved to another night leaves this board', async () => {
    const { fixtures } = await roundRobinNight();
    await seedEvent('evt-lb-a2', BRAND_A);
    await tenv.DB.prepare(`UPDATE fixtures SET event_id = 'evt-lb-a2' WHERE id = ?`)
      .bind(fixtures[0])
      .run();
    const [tonight] = (await board(NIGHT)).json.competitions;
    expect(tonight.next.some((m: Json) => m.court === 'Court 1')).toBe(false);
    expect(tonight.next.some((m: Json) => m.court === 'Court 2')).toBe(true);
    const [other] = (await board('evt-lb-a2')).json.competitions;
    expect(other.next.map((m: Json) => m.court)).toEqual(['Court 1']);
  });

  test('the bracket: who goes through, then the champion', async () => {
    const { id, teams } = await weekend(4);
    const stage = (await call('POST', `${P}/${id}/brackets`, A, { bracket: 'gold', seeds: teams }))
      .json.id as string;
    const sched = (g: string) =>
      call('POST', `${P}/${id}/brackets/${stage}/games/${g}`, A, { event_id: NIGHT });
    const g1 = (await sched('r1g1')).json.id;
    const g2 = (await sched('r1g2')).json.id;
    let [c] = (await board(NIGHT)).json.competitions;
    expect(c.brackets[0]).toMatchObject({ bracket: 'gold', rounds: 2, champion: null });
    expect(c.next.every((m: Json) => m.bracket === 'gold')).toBe(true);
    await score(id, g1, 12, 4);
    await score(id, g2, 12, 6);
    const f = (await sched('r2g1')).json.id;
    await score(id, f, 12, 11);
    [c] = (await board(NIGHT)).json.competitions;
    expect(c.brackets[0].champion).toMatch(/^Team \d$/);
    expect(c.brackets[0].games.find((g: Json) => g.round === 2)).toMatchObject({
      score_a: 12,
      score_b: 11,
    });
  });
});

describe('no count of people, no person', () => {
  test('every number is a score or a round, and every key is allowlisted', async () => {
    const { id, teams, fixtures } = await roundRobinNight();
    await score(id, fixtures[0], 12, 7);
    await call('POST', `${P}/${id}/brackets`, A, { bracket: 'main', seeds: teams });
    const r = await board(NIGHT);
    expect(r.json.competitions[0].brackets).toHaveLength(1);
    expect(noCountGate(r.json)).toEqual([]);
  });

  test('the gate catches a count when one is planted', () => {
    expect(noCountGate({ competitions: [{ name: 'x', teams: 8 }] })).toEqual([
      '$.competitions[0].teams (key not allowed)',
      '$.competitions[0].teams = 8',
    ]);
    expect(noCountGate({ competitions: [{ name: 'x', next: [{ a: 'A', court: 3 }] }] })).toEqual([
      '$.competitions[0].next[0].court = 3',
    ]);
  });

  test('no ids, emails or actors leave: only public words', async () => {
    const { id, teams, fixtures } = await roundRobinNight();
    await score(id, fixtures[0], 12, 7);
    const text = (await board(NIGHT)).text;
    for (const secret of [id, ...teams, ...fixtures, OWNER_A, BRAND_A, '@'])
      expect(text, secret).not.toContain(secret);
  });
});

describe('caching', () => {
  test('a strong ETag: an unchanged board is a bodiless 304; a new score changes it', async () => {
    const { id, fixtures } = await roundRobinNight();
    const ctx = createExecutionContext();
    const first = await route(
      new Request(`https://ose.test/api/v2/events/${NIGHT}/league-board`),
      routerEnv,
      ctx
    );
    await waitOnExecutionContext(ctx);
    const etag = first.headers.get('ETag')!;
    expect(etag).toMatch(/^"/);
    expect(first.headers.get('Cache-Control')).toBe('no-cache');
    await first.text();
    const again = await board(NIGHT, { 'If-None-Match': etag });
    expect(again.status).toBe(304);
    expect(again.text).toBe('');
    await score(id, fixtures[0], 12, 3);
    expect((await board(NIGHT, { 'If-None-Match': etag })).status).toBe(200);
  });
});
