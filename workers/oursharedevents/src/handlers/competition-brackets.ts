/**
 * Knockout brackets on a competition: the admin API (OSE-530; the bocce weekend
 * shape is round-robin pools, then a Gold and a Silver bracket).
 *
 *   GET    /api/v2/admin/competitions/:id/brackets                        every bracket, its seeds and games
 *   POST   /api/v2/admin/competitions/:id/brackets                        seed one: a list of teams, or table places
 *   DELETE /api/v2/admin/competitions/:id/brackets/:stageId               remove one that has no score yet
 *   POST   /api/v2/admin/competitions/:id/brackets/:stageId/games/:game   put a game on a night once both teams are known
 *
 * A game's score is entered, moved and taken back with the competition's own
 * fixture routes (…/fixtures/:fid and …/fixtures/:fid/result). This file adds
 * three rules to them, through bracketWriteRefusal and pruneBracket:
 *   - a knockout game needs a winner, so a tie is refused;
 *   - a score counts only for the two teams the bracket now puts in the game;
 *   - a score that would change who reached a later game that already has a
 *     score is refused: take the later score back first. So undo runs from the
 *     final backwards, and no stored score ever disagrees with the bracket.
 * After a score changes, a later game with no score whose teams the bracket
 * no longer gives is taken off its night (pruneBracket).
 *
 * THE BRAND WALL. Every route is under /api/v2/admin/competitions/:id, so the
 * router's guardAdminObjectScope has proved the competition is the caller's and
 * the admin write guard has checked every write. A stage, a seed or a game is
 * read only with the path competition as a bound predicate.
 *
 * NEVER WHO. Seeds are entry ids and numbers; a bracket is computed from them
 * and the scores on every read (lib/brackets.ts). No person, no count of anyone.
 */

import {
  bracketState,
  buildBracket,
  champion,
  type Bracket,
  type BracketResult,
  type GameState,
} from '../lib/brackets';
import {
  BRACKET_SEED_COLUMNS,
  computeStandings,
  newFixtureId,
  newStageId,
  parseBracketCreate,
  parseBracketGameId,
  parseBracketGameSchedule,
  parseId,
  rulesetOf,
  type BracketName,
  type CompetitionRow,
  type FixtureRow,
} from '../lib/competitions';
import {
  badNight,
  closedToHost,
  fail,
  loaded,
  nightAllowed,
  readEntries,
  readFixtures,
  readJson,
  reply,
  roundRobinOnly,
  type CompetitionsEnv,
  type FixtureWithResult,
} from './competitions';

interface StageRow {
  id: string;
  bracket: BracketName;
  sort: number;
}

export interface LoadedBracket {
  stage_id: string;
  bracket: BracketName;
  seeds: string[];
  built: Bracket;
  fixtures: FixtureWithResult[];
  state: GameState[];
}

const noBracket = (request: Request) =>
  fail(request, 404, 'BRACKET_NOT_FOUND', 'Bracket not found');

/** A fixture's saved score as the bracket reads it, or null when it has none. */
function resultFor(f: FixtureWithResult): BracketResult | null {
  return f.score_a === null || f.score_b === null || f.state === null
    ? null
    : { a: f.entry_a, b: f.entry_b, score_a: f.score_a, score_b: f.score_b };
}

const samePair = (g: GameState, a: string, b: string) =>
  (g.a === a && g.b === b) || (g.a === b && g.b === a);

async function stageRows(db: D1Database, competitionId: string): Promise<StageRow[]> {
  const rs = await db
    .prepare(
      `SELECT id, bracket, sort FROM competition_stages
        WHERE competition_id = ? AND kind = 'knockout' AND bracket IS NOT NULL
        ORDER BY sort ASC`
    )
    .bind(competitionId)
    .all<StageRow>();
  return rs.results ?? [];
}

async function seedsOf(db: D1Database, stageId: string): Promise<string[]> {
  const rs = await db
    .prepare(
      `SELECT ${BRACKET_SEED_COLUMNS.join(', ')} FROM bracket_seeds WHERE stage_id = ? ORDER BY seed ASC`
    )
    .bind(stageId)
    .all<{ entry_id: string }>();
  return (rs.results ?? []).map((r) => r.entry_id);
}

function assemble(stage: StageRow, seeds: string[], all: FixtureWithResult[]): LoadedBracket {
  const built = buildBracket(seeds);
  const fixtures = all.filter((f) => f.stage_id === stage.id && f.bracket_game);
  const results = fixtures.map(resultFor).filter((r): r is BracketResult => r !== null);
  return {
    stage_id: stage.id,
    bracket: stage.bracket,
    seeds,
    built,
    fixtures,
    state: bracketState(built, results),
  };
}

/** Every bracket of a competition, computed from its seeds and scores. */
export async function readBrackets(
  db: D1Database,
  competitionId: string,
  fixtures?: FixtureWithResult[]
): Promise<LoadedBracket[]> {
  const stages = await stageRows(db, competitionId);
  if (stages.length === 0) return [];
  const all = fixtures ?? (await readFixtures(db, competitionId));
  const out: LoadedBracket[] = [];
  for (const stage of stages) {
    const seeds = await seedsOf(db, stage.id);
    if (seeds.length >= 2) out.push(assemble(stage, seeds, all));
  }
  return out;
}

async function bracketOfStage(
  db: D1Database,
  competitionId: string,
  stageId: string
): Promise<LoadedBracket | null> {
  const stage = (await stageRows(db, competitionId)).find((s) => s.id === stageId);
  if (!stage) return null;
  const seeds = await seedsOf(db, stage.id);
  if (seeds.length < 2) return null;
  return assemble(stage, seeds, await readFixtures(db, competitionId));
}

/** What the admin sees: seeds, and each game with its teams, score and night. */
export function projectBracket(b: LoadedBracket) {
  const byGame = new Map(b.fixtures.map((f) => [f.bracket_game as string, f]));
  return {
    stage_id: b.stage_id,
    bracket: b.bracket,
    rounds: b.built.rounds,
    seeds: b.seeds.map((entry_id, i) => ({ seed: i + 1, entry_id })),
    games: b.state.map((g) => {
      const f = byGame.get(g.id);
      return {
        game: g.id,
        round: g.round,
        index: g.index,
        a: g.a,
        b: g.b,
        bye: g.bye,
        winner: g.winner,
        score_a: g.score_a,
        score_b: g.score_b,
        fixture_id: f?.id ?? null,
        event_id: f?.event_id ?? null,
        slot_label: f?.slot_label ?? null,
        slot_time: f?.slot_time ?? null,
        status: f?.status ?? null,
      };
    }),
    champion: champion(
      b.built,
      b.fixtures.map(resultFor).filter((r): r is BracketResult => r !== null)
    ),
  };
}

/**
 * The bracket rules for a score write on one fixture (next = the new score, or
 * null to take it back). Null when the write may go ahead.
 */
export async function bracketWriteRefusal(
  request: Request,
  db: D1Database,
  fixture: FixtureRow,
  next: { score_a: number; score_b: number } | null
): Promise<Response | null> {
  if (!fixture.bracket_game) return null;
  const b = await bracketOfStage(db, fixture.competition_id, fixture.stage_id);
  if (!b) return null;
  if (next && next.score_a === next.score_b)
    return fail(
      request,
      400,
      'BRACKET_TIE',
      'A bracket game needs a winner; a tie decides nothing'
    );
  const game = b.state.find((g) => g.id === fixture.bracket_game);
  if (next && (!game || !samePair(game, fixture.entry_a, fixture.entry_b)))
    return fail(
      request,
      409,
      'BRACKET_GAME_CHANGED',
      'The bracket no longer puts these two teams in this game'
    );
  // The bracket as it would be after this write.
  const results: BracketResult[] = [];
  for (const f of b.fixtures) {
    if (f.id === fixture.id) {
      if (next) results.push({ a: f.entry_a, b: f.entry_b, ...next });
    } else {
      const r = resultFor(f);
      if (r) results.push(r);
    }
  }
  const after = bracketState(b.built, results);
  for (const f of b.fixtures) {
    if (f.id === fixture.id || !resultFor(f)) continue;
    const g = after.find((x) => x.id === f.bracket_game);
    if (!g || !samePair(g, f.entry_a, f.entry_b))
      return fail(
        request,
        409,
        'BRACKET_LATER_GAME_SCORED',
        'A later game in this bracket already has a score; take that score back first'
      );
  }
  return null;
}

/** Take a later game with no score off its night when the bracket no longer gives it those teams. */
export async function pruneBracket(db: D1Database, stageId: string): Promise<void> {
  const owner = await db
    .prepare(`SELECT competition_id FROM competition_stages WHERE id = ?`)
    .bind(stageId)
    .first<{ competition_id: string }>();
  if (!owner) return;
  const b = await bracketOfStage(db, owner.competition_id, stageId);
  if (!b) return;
  const stale = b.fixtures.filter((f) => {
    if (resultFor(f)) return false;
    const g = b.state.find((x) => x.id === f.bracket_game);
    return !g || !samePair(g, f.entry_a, f.entry_b);
  });
  if (stale.length)
    await db.batch(
      stale.map((f) =>
        db
          .prepare(
            `DELETE FROM fixtures WHERE id = ? AND competition_id = ?
               AND id NOT IN (SELECT fixture_id FROM fixture_results)`
          )
          .bind(f.id, owner.competition_id)
      )
    );
}

// ─── Routes ───────────────────────────────────────────────────────────────────

export function handleListBrackets(request: Request, env: CompetitionsEnv, id: string) {
  return loaded(
    request,
    env,
    id,
    async (db, c) =>
      reply(request, 200, { brackets: (await readBrackets(db, c.id)).map(projectBracket) }),
    'handleListBrackets'
  );
}

async function seedsFromTable(
  db: D1Database,
  c: CompetitionRow,
  from: number,
  to: number
): Promise<string[] | null> {
  const entries = await readEntries(db, c.id);
  const fixtures = roundRobinOnly(await readFixtures(db, c.id));
  const table = computeStandings(
    entries.filter((e) => e.is_active === 1),
    fixtures,
    rulesetOf(c.ruleset, c.rules)
  );
  if (table.length < to) return null;
  return table.slice(from - 1, to).map((r) => r.entry_id);
}

export function handleCreateBracket(request: Request, env: CompetitionsEnv, id: string) {
  return loaded(
    request,
    env,
    id,
    async (db, c) => {
      const json = await readJson(request);
      if (!json.ok) return fail(request, 400, 'INVALID_BODY', 'Send a JSON object');
      const input = parseBracketCreate(json.body);
      if (!input.ok) return fail(request, 400, input.code, input.error);
      const shut = closedToHost(request, c);
      if (shut) return shut;
      const v = input.value;
      const stages = await stageRows(db, c.id);
      if (stages.some((s) => s.bracket === v.bracket))
        return fail(
          request,
          409,
          'BRACKET_EXISTS',
          `This competition already has a ${v.bracket} bracket; remove it first`
        );
      let seeds: string[];
      if (v.seeds) {
        const active = new Set(
          (await readEntries(db, c.id)).filter((e) => e.is_active === 1).map((e) => e.id)
        );
        if (!v.seeds.every((s) => active.has(s)))
          return fail(request, 404, 'ENTRY_NOT_FOUND', 'Team entry not found');
        seeds = v.seeds;
      } else {
        const range = v.from_standings as { from: number; to: number };
        const picked = await seedsFromTable(db, c, range.from, range.to);
        if (!picked)
          return fail(request, 409, 'TOO_FEW_ENTRIES', 'The table does not have that many places');
        seeds = picked;
      }
      // A team plays in one bracket at a time: Gold and Silver never share one.
      for (const s of stages) {
        const taken = new Set(await seedsOf(db, s.id));
        if (seeds.some((e) => taken.has(e)))
          return fail(
            request,
            409,
            'ENTRY_IN_OTHER_BRACKET',
            `A team is already in the ${s.bracket} bracket`
          );
      }
      const maxSort = await db
        .prepare(
          `SELECT COALESCE(MAX(sort), 0) AS m FROM competition_stages WHERE competition_id = ?`
        )
        .bind(c.id)
        .first<{ m: number }>();
      const stageId = newStageId();
      const now = new Date().toISOString();
      await db.batch([
        db
          .prepare(
            `INSERT INTO competition_stages (id, competition_id, kind, sort, created_at, bracket)
             VALUES (?, ?, 'knockout', ?, ?, ?)`
          )
          .bind(stageId, c.id, (maxSort?.m ?? 0) + 1, now, v.bracket),
        ...seeds.map((entry, i) =>
          db
            .prepare(`INSERT INTO bracket_seeds (stage_id, seed, entry_id) VALUES (?, ?, ?)`)
            .bind(stageId, i + 1, entry)
        ),
      ]);
      const made = await bracketOfStage(db, c.id, stageId);
      return reply(request, 201, { id: stageId, bracket: made ? projectBracket(made) : null });
    },
    'handleCreateBracket'
  );
}

export function handleDeleteBracket(
  request: Request,
  env: CompetitionsEnv,
  id: string,
  rawStageId: string
) {
  return loaded(
    request,
    env,
    id,
    async (db, c) => {
      const stageId = parseId(rawStageId);
      const b = stageId ? await bracketOfStage(db, c.id, stageId) : null;
      if (!b) return noBracket(request);
      const shut = closedToHost(request, c);
      if (shut) return shut;
      if (b.fixtures.some((f) => resultFor(f)))
        return fail(
          request,
          409,
          'BRACKET_STARTED',
          'A game in this bracket has a score; take the scores back first'
        );
      await db.batch([
        db
          .prepare(`DELETE FROM fixtures WHERE stage_id = ? AND competition_id = ?`)
          .bind(b.stage_id, c.id),
        db.prepare(`DELETE FROM bracket_seeds WHERE stage_id = ?`).bind(b.stage_id),
        db
          .prepare(
            `DELETE FROM competition_stages WHERE id = ? AND competition_id = ? AND kind = 'knockout'`
          )
          .bind(b.stage_id, c.id),
      ]);
      return reply(request, 200, { deleted: b.stage_id });
    },
    'handleDeleteBracket'
  );
}

export function handleScheduleBracketGame(
  request: Request,
  env: CompetitionsEnv,
  id: string,
  rawStageId: string,
  rawGame: string
) {
  return loaded(
    request,
    env,
    id,
    async (db, c) => {
      const json = await readJson(request);
      if (!json.ok) return fail(request, 400, 'INVALID_BODY', 'Send a JSON object');
      const input = parseBracketGameSchedule(json.body);
      if (!input.ok) return fail(request, 400, input.code, input.error);
      const stageId = parseId(rawStageId);
      const b = stageId ? await bracketOfStage(db, c.id, stageId) : null;
      if (!b) return noBracket(request);
      const gameId = parseBracketGameId(rawGame);
      const game = gameId ? b.state.find((g) => g.id === gameId) : undefined;
      if (!game) return fail(request, 404, 'BRACKET_GAME_NOT_FOUND', 'Bracket game not found');
      const shut = closedToHost(request, c);
      if (shut) return shut;
      if (game.bye)
        return fail(
          request,
          409,
          'BRACKET_BYE',
          'This team goes through on a bye; there is no game'
        );
      if (!game.a || !game.b)
        return fail(
          request,
          409,
          'BRACKET_GAME_NOT_READY',
          'Both teams are not known yet; score the earlier games first'
        );
      if (b.fixtures.some((f) => f.bracket_game === game.id))
        return fail(
          request,
          409,
          'BRACKET_GAME_SCHEDULED',
          'This game is already on a night; move it with the match routes'
        );
      const v = input.value;
      if (v.event_id && !(await nightAllowed(db, c, v.event_id))) return badNight(request);
      const fixtureId = newFixtureId();
      const now = new Date().toISOString();
      await db
        .prepare(
          `INSERT INTO fixtures
             (id, competition_id, stage_id, event_id, round, slot_label, slot_time, entry_a, entry_b, status, created_at, updated_at, bracket_game)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, ?)`
        )
        .bind(
          fixtureId,
          c.id,
          b.stage_id,
          v.event_id,
          game.round,
          v.slot_label,
          v.slot_time,
          game.a,
          game.b,
          now,
          now,
          game.id
        )
        .run();
      const after = await bracketOfStage(db, c.id, b.stage_id);
      return reply(request, 201, {
        id: fixtureId,
        bracket: after ? projectBracket(after) : null,
      });
    },
    'handleScheduleBracketGame'
  );
}
