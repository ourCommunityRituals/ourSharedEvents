/**
 * Knockout brackets: the admin API (OSE-530, migration 0131).
 *
 * Seeds from a list or from table places; byes; a game goes on a night only
 * once both teams are known; a tie is refused; undo runs from the final
 * backwards; a later unscored game whose teams change comes off its night;
 * bracket games never count in the round-robin table and survive a
 * regenerated schedule; the brand wall holds; no person anywhere.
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

const BRAND_A = 'brand-brk-a';
const BRAND_B = 'brand-brk-b';
const OWNER_A = 'owner-brk-a@example.com';
const OWNER_B = 'owner-brk-b@example.com';
const NIGHT = 'evt-brk-a1';
const B_NIGHT = 'evt-brk-b1';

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

const game = (bracket: Json, g: string) => bracket.games.find((x: Json) => x.game === g);
const schedule = (id: string, stage: string, g: string, body: Json = { event_id: NIGHT }) =>
  call('POST', `${P}/${id}/brackets/${stage}/games/${g}`, A, body);
const score = (id: string, fx: string, a: number, b: number) =>
  call('PUT', `${P}/${id}/fixtures/${fx}/result`, A, { score_a: a, score_b: b });
const unscore = (id: string, fx: string) => call('DELETE', `${P}/${id}/fixtures/${fx}/result`, A);
const brackets = async (id: string) => (await call('GET', `${P}/${id}/brackets`, A)).json.brackets;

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
  await tenv.DB.prepare(`DELETE FROM events WHERE id LIKE 'evt-brk-%'`).run();
  await seedEvent(NIGHT, BRAND_A);
  await seedEvent(B_NIGHT, BRAND_B);
});

describe('seeding a bracket', () => {
  test('six teams: seeds 1 and 2 get byes, and the four others play round 1', async () => {
    const { id, teams } = await weekend(6);
    const r = await call('POST', `${P}/${id}/brackets`, A, { bracket: 'gold', seeds: teams });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const b = r.json.bracket;
    expect(b.bracket).toBe('gold');
    expect(b.rounds).toBe(3);
    expect(b.seeds.map((s: Json) => s.entry_id)).toEqual(teams);
    const byes = b.games.filter((g: Json) => g.round === 1 && g.bye).map((g: Json) => g.winner);
    expect(byes.sort()).toEqual([teams[0], teams[1]].sort());
    expect(b.champion).toBeNull();
    expect(await all(`SELECT seed, entry_id FROM bracket_seeds ORDER BY seed`)).toHaveLength(6);
  });

  test('from the round-robin table: places 1 to 4 go to Gold and 5 to 8 to Silver, never both', async () => {
    const { id, teams } = await weekend(8);
    await call('POST', `${P}/${id}/schedule`, A, { event_ids: [NIGHT] });
    const gold = await call('POST', `${P}/${id}/brackets`, A, {
      bracket: 'gold',
      from_standings: { from: 1, to: 4 },
    });
    expect(gold.status, JSON.stringify(gold.json)).toBe(201);
    const silver = await call('POST', `${P}/${id}/brackets`, A, {
      bracket: 'silver',
      from_standings: { from: 5, to: 8 },
    });
    expect(silver.status).toBe(201);
    const g = gold.json.bracket.seeds.map((s: Json) => s.entry_id);
    const s = silver.json.bracket.seeds.map((x: Json) => x.entry_id);
    expect([...g, ...s].sort()).toEqual([...teams].sort());
    // A second Gold, a team in two brackets, or more places than the table has, are refused.
    expect(
      (await call('POST', `${P}/${id}/brackets`, A, { bracket: 'gold', seeds: teams.slice(0, 2) }))
        .json.code
    ).toBe('BRACKET_EXISTS');
    expect(
      (await call('POST', `${P}/${id}/brackets`, A, { bracket: 'main', seeds: [g[0], s[0]] })).json
        .code
    ).toBe('ENTRY_IN_OTHER_BRACKET');
    await call('DELETE', `${P}/${id}/brackets/${silver.json.id}`, A);
    expect(
      (
        await call('POST', `${P}/${id}/brackets`, A, {
          bracket: 'silver',
          from_standings: { from: 5, to: 9 },
        })
      ).json.code
    ).toBe('TOO_FEW_ENTRIES');
  });

  test('bad input is refused: a stranger team, a field outside the list, both seed forms', async () => {
    const { id, teams } = await weekend(4);
    const other = await weekend(2);
    const cases: [Json, string][] = [
      [{ bracket: 'gold', seeds: [teams[0], other.teams[0]] }, 'ENTRY_NOT_FOUND'],
      [{ bracket: 'gold', seeds: teams, captain_email: 'a@b.co' }, 'UNKNOWN_FIELD'],
      [{ bracket: 'gold', seeds: teams, from_standings: { from: 1, to: 4 } }, 'INVALID_SEEDS'],
      [{ bracket: 'Gold Cup', seeds: teams }, 'INVALID_BRACKET'],
      [{ bracket: 'gold', seeds: [teams[0]] }, 'INVALID_SEEDS'],
      [{ bracket: 'gold', seeds: [teams[0], teams[0]] }, 'INVALID_SEEDS'],
    ];
    for (const [body, code] of cases) {
      const r = await call('POST', `${P}/${id}/brackets`, A, body);
      expect(r.json.code, JSON.stringify(body)).toBe(code);
    }
    expect(await all(`SELECT 1 FROM bracket_seeds`)).toEqual([]);
  });
});

describe('playing a bracket', () => {
  async function four() {
    const { id, teams } = await weekend(4);
    const made = await call('POST', `${P}/${id}/brackets`, A, { bracket: 'gold', seeds: teams });
    return { id, teams, stage: made.json.id as string };
  }

  test('a game goes on a night only once both teams are known, and only once', async () => {
    const { id, stage } = await four();
    expect((await schedule(id, stage, 'r2g1')).json.code).toBe('BRACKET_GAME_NOT_READY');
    const s1 = await schedule(id, stage, 'r1g1', {
      event_id: NIGHT,
      slot_label: 'Court 1',
      slot_time: '10:00',
    });
    expect(s1.status, JSON.stringify(s1.json)).toBe(201);
    expect(game(s1.json.bracket, 'r1g1').slot_label).toBe('Court 1');
    expect((await schedule(id, stage, 'r1g1')).json.code).toBe('BRACKET_GAME_SCHEDULED');
    expect((await schedule(id, stage, 'r9g1')).status).toBe(404);
    expect((await schedule(id, stage, 'r1g2', { event_id: B_NIGHT })).json.code).toBe(
      'INVALID_EVENT'
    );
  });

  test('winners go through, a tie is refused, and the final crowns a champion', async () => {
    const { id, teams, stage } = await four();
    const g1 = (await schedule(id, stage, 'r1g1')).json.id;
    const g2 = (await schedule(id, stage, 'r1g2')).json.id;
    // Win-loss refuses a draw on its own; a ruleset that scores draws still cannot tie a knockout.
    expect(['DRAW_NOT_ALLOWED', 'BRACKET_TIE']).toContain((await score(id, g1, 7, 7)).json.code);
    expect((await score(id, g1, 12, 5)).status).toBe(200);
    expect((await score(id, g2, 3, 12)).status).toBe(200);
    let b = (await brackets(id))[0];
    const final = game(b, 'r2g1');
    const winners = [game(b, 'r1g1').winner, game(b, 'r1g2').winner];
    expect([final.a, final.b].sort()).toEqual(winners.sort());
    expect(winners).toContain(teams[0]);
    const f = (await schedule(id, stage, 'r2g1')).json.id;
    await score(id, f, 12, 10);
    b = (await brackets(id))[0];
    expect(b.champion).toBe(game(b, 'r2g1').a);
  });

  test('undo runs from the final backwards, and a later unscored game comes off its night', async () => {
    const { id, stage } = await four();
    const g1 = (await schedule(id, stage, 'r1g1')).json.id;
    const g2 = (await schedule(id, stage, 'r1g2')).json.id;
    await score(id, g1, 12, 5);
    await score(id, g2, 12, 3);
    const f = (await schedule(id, stage, 'r2g1')).json.id;
    await score(id, f, 12, 9);
    // Changing a semi-final's winner, or taking it back, while the final has a score: refused.
    expect((await score(id, g1, 5, 12)).json.code).toBe('BRACKET_LATER_GAME_SCORED');
    expect((await unscore(id, g1)).json.code).toBe('BRACKET_LATER_GAME_SCORED');
    // The same winner by a new score is fine.
    expect((await score(id, g1, 12, 8)).status).toBe(200);
    // Final first, then the semi: the final, now unscored and with a changed team, comes off.
    expect((await unscore(id, f)).status).toBe(200);
    expect((await score(id, g1, 5, 12)).status).toBe(200);
    expect(await all(`SELECT 1 FROM fixtures WHERE id = ?`, f)).toEqual([]);
    const b = (await brackets(id))[0];
    expect(game(b, 'r2g1').fixture_id).toBeNull();
  });

  test('a bracket game keeps its teams and round; its night and court move', async () => {
    const { id, teams, stage } = await four();
    const g1 = (await schedule(id, stage, 'r1g1')).json.id;
    expect(
      (await call('PUT', `${P}/${id}/fixtures/${g1}`, A, { entry_a: teams[3] })).json.code
    ).toBe('BRACKET_GAME_FIXED');
    expect((await call('PUT', `${P}/${id}/fixtures/${g1}`, A, { round: 3 })).json.code).toBe(
      'BRACKET_GAME_FIXED'
    );
    expect(
      (await call('PUT', `${P}/${id}/fixtures/${g1}`, A, { slot_label: 'Court 3' })).status
    ).toBe(200);
  });

  test('a bracket with a score cannot be removed; one without can', async () => {
    const { id, stage } = await four();
    const g1 = (await schedule(id, stage, 'r1g1')).json.id;
    await score(id, g1, 12, 1);
    expect((await call('DELETE', `${P}/${id}/brackets/${stage}`, A)).json.code).toBe(
      'BRACKET_STARTED'
    );
    await unscore(id, g1);
    expect((await call('DELETE', `${P}/${id}/brackets/${stage}`, A)).status).toBe(200);
    expect(await all(`SELECT 1 FROM fixtures WHERE stage_id = ?`, stage)).toEqual([]);
    expect(await all(`SELECT 1 FROM bracket_seeds WHERE stage_id = ?`, stage)).toEqual([]);
  });
});

describe('a knockout game needs a winner', () => {
  test('even where the ruleset gives a draw points, a bracket game cannot end level', async () => {
    const { id, teams } = await weekend(2, { ruleset: 'three_one_zero' });
    const stage = (await call('POST', `${P}/${id}/brackets`, A, { bracket: 'main', seeds: teams }))
      .json.id;
    const fx = (await schedule(id, stage, 'r1g1')).json.id;
    const r = await score(id, fx, 6, 6);
    expect(r.status).toBe(400);
    expect(r.json.code).toBe('BRACKET_TIE');
    expect(await all(`SELECT 1 FROM fixture_results`)).toEqual([]);
  });
});

describe('brackets and the round robin stay apart', () => {
  test('a bracket game never counts in the table, and a new schedule leaves it alone', async () => {
    const { id, teams } = await weekend(4);
    await call('POST', `${P}/${id}/schedule`, A, { event_ids: [NIGHT, NIGHT, NIGHT] });
    const stage = (await call('POST', `${P}/${id}/brackets`, A, { bracket: 'main', seeds: teams }))
      .json.id;
    const g1 = (await schedule(id, stage, 'r1g1')).json.id;
    const g2 = (await schedule(id, stage, 'r1g2')).json.id;
    await score(id, g1, 12, 0);
    const detail = (await call('GET', `${P}/${id}`, A)).json;
    expect(detail.standings.every((r: Json) => r.played === 0)).toBe(true);
    expect(detail.fixtures.find((f: Json) => f.id === g1).bracket_game).toBe('r1g1');
    // Make the round robin again: the bracket game and its score stay.
    expect((await call('POST', `${P}/${id}/schedule`, A, { event_ids: [NIGHT] })).status).toBe(200);
    expect(await all(`SELECT 1 FROM fixtures WHERE id = ?`, g1)).toHaveLength(1);
    // An unscored bracket game stays on its night too.
    expect(await all(`SELECT 1 FROM fixtures WHERE id = ?`, g2)).toHaveLength(1);
    const rr = await all(`SELECT round FROM fixtures WHERE bracket_game IS NULL`);
    expect(rr.length).toBe(6);
  });
});

describe('the public league page shows the round robin only', () => {
  test('a scored bracket game is not a round and not in the table', async () => {
    const { id, teams } = await weekend(4);
    await call('POST', `${P}/${id}/schedule`, A, { event_ids: [NIGHT, NIGHT, NIGHT] });
    const stage = (await call('POST', `${P}/${id}/brackets`, A, { bracket: 'main', seeds: teams }))
      .json.id;
    const g1 = (await schedule(id, stage, 'r1g1')).json.id;
    await score(id, g1, 12, 7);
    const table = (await call('GET', `/competitions/${id}?tab=table`, {})).text;
    expect(table).toContain('data-testid="competition-standings"');
    expect(table).not.toMatch(/>1<\/td>\s*<td[^>]*>1<\/td>/);
    const rounds = (await call('GET', `/competitions/${id}?tab=rounds&round=1`, {})).text;
    expect(rounds).not.toContain('data-score="12-7"');
  });
});

describe('the brand wall and no person', () => {
  test('another brand sees and changes nothing', async () => {
    const { id, teams } = await weekend(4);
    const stage = (await call('POST', `${P}/${id}/brackets`, A, { bracket: 'gold', seeds: teams }))
      .json.id;
    for (const [m, path, body] of [
      ['GET', `${P}/${id}/brackets`, undefined],
      ['POST', `${P}/${id}/brackets`, { bracket: 'silver', seeds: teams }],
      ['DELETE', `${P}/${id}/brackets/${stage}`, undefined],
      ['POST', `${P}/${id}/brackets/${stage}/games/r1g1`, {}],
    ] as const) {
      const r = await call(m, path, B, body);
      expect(r.status, `${m} ${path}`).toBe(404);
    }
    expect(await all(`SELECT 1 FROM fixtures`)).toEqual([]);
  });

  test('a bracket answer names teams by entry id only', async () => {
    const { id, teams } = await weekend(4);
    const r = await call('POST', `${P}/${id}/brackets`, A, { bracket: 'gold', seeds: teams });
    expect(r.text).not.toMatch(/email|phone|captain|player|roster|@example/i);
  });
});
