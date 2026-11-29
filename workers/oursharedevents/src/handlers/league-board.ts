/**
 * GET /api/v2/events/:id/league-board: the TV's league card (OSE-528).
 *
 * For one event night, every competition with a match on it: what is next on
 * each court, the latest scores, and the knockout brackets with who goes
 * through. The TV (/events/<id>/tv) shows it in the `league` pane and checks
 * it every 30 seconds, so a score saved on the score screen reaches the room
 * within about half a minute. The ETag makes an unchanged check a bodiless 304.
 *
 * WHAT IT CARRIES: competition names, team labels, court and time labels, and
 * game scores. A game score is not a count of people, so it may show.
 *   - NO COUNT OF PEOPLE. The display shows no counts (AGENTS.md invariant 5):
 *     no check-ins, sign-ups, players or teams-in-play numbers. Gate:
 *     tests/league-board.spec.ts walks every number in the answer and allows
 *     only scores, rounds, slot times and seed places.
 *   - NO PERSON. Team labels are a team's public words (migration 0125); no
 *     roster, no referee, no actor id. A disputed or provisional score waits.
 *   - The admin rows never leave: the answer is built field by field here,
 *     never a spread of a row (lib/public-event-projection.ts rule).
 *
 * Same visibility as display-config: a missing event is 404, one that is not
 * live is 403. Only active or finished competitions show (never a draft), and
 * only matches on this night. Public read, rate-limited at the route.
 */

import { corsHeaders } from '../lib/cors';
import { parseEventState, assertRenderable } from '../domain/event-state';
import { readBrackets, type LoadedBracket } from './competition-brackets';
import { readCompetition, readEntries, readFixtures, type FixtureWithResult } from './competitions';
import { etagMatches, strongEtag } from './display-config';

export interface LeagueBoardEnv {
  DB: D1Database;
}

/** How many matches each list shows: a TV screen, not a report. */
export const BOARD_NEXT_MAX = 8;
export const BOARD_LATEST_MAX = 6;

export interface BoardMatch {
  a: string;
  b: string;
  court: string | null;
  time: string | null;
  score_a: number | null;
  score_b: number | null;
  /** 'gold', 'silver' or 'main' for a bracket game, else null (round robin). */
  bracket: string | null;
}

export interface BoardBracketGame {
  round: number;
  a: string | null;
  b: string | null;
  bye: boolean;
  /** The team that goes through, or null while undecided. */
  through: string | null;
  score_a: number | null;
  score_b: number | null;
}

export interface BoardBracket {
  bracket: string;
  rounds: number;
  champion: string | null;
  games: BoardBracketGame[];
}

export interface BoardCompetition {
  name: string;
  next: BoardMatch[];
  latest: BoardMatch[];
  brackets: BoardBracket[];
}

const counted = (f: FixtureWithResult) => f.state === 'confirmed' || f.state === 'final';

function bySlot(x: FixtureWithResult, y: FixtureWithResult): number {
  return (
    (x.slot_time ?? '99:99').localeCompare(y.slot_time ?? '99:99') ||
    (x.slot_label ?? '').localeCompare(y.slot_label ?? '') ||
    x.id.localeCompare(y.id)
  );
}

/** One competition's card for one night: labels, courts, times and scores only. */
export function boardFor(
  name: string,
  labels: Map<string, string>,
  fixtures: FixtureWithResult[],
  brackets: LoadedBracket[],
  eventId: string
): BoardCompetition {
  const label = (id: string | null) => (id ? (labels.get(id) ?? 'Team') : null);
  const stageBracket = new Map(brackets.map((b) => [b.stage_id, b.bracket]));
  const tonight = fixtures.filter((f) => f.event_id === eventId);
  const match = (f: FixtureWithResult): BoardMatch => ({
    a: label(f.entry_a) as string,
    b: label(f.entry_b) as string,
    court: f.slot_label,
    time: f.slot_time,
    score_a: counted(f) ? f.score_a : null,
    score_b: counted(f) ? f.score_b : null,
    bracket: f.bracket_game ? (stageBracket.get(f.stage_id) ?? null) : null,
  });
  const next = tonight
    .filter((f) => f.status === 'scheduled' && !counted(f))
    .sort(bySlot)
    .slice(0, BOARD_NEXT_MAX)
    .map(match);
  const latest = tonight
    .filter(counted)
    .sort((x, y) => y.updated_at.localeCompare(x.updated_at) || bySlot(y, x))
    .slice(0, BOARD_LATEST_MAX)
    .map(match);
  return {
    name,
    next,
    latest,
    brackets: brackets.map((b) => ({
      bracket: b.bracket,
      rounds: b.built.rounds,
      champion: label(b.state[b.state.length - 1]?.winner ?? null),
      games: b.state.map((g) => {
        // Only a counted score shows; a provisional or disputed one waits.
        const f = b.fixtures.find((x) => x.bracket_game === g.id);
        const shown = !f || counted(f);
        return {
          round: g.round,
          a: label(g.a),
          b: label(g.b),
          bye: g.bye,
          through: shown ? label(g.winner) : null,
          score_a: shown ? g.score_a : null,
          score_b: shown ? g.score_b : null,
        };
      }),
    })),
  };
}

export async function handleLeagueBoard(
  request: Request,
  env: LeagueBoardEnv,
  eventId: string
): Promise<Response> {
  const headers = { ...corsHeaders(request) };
  const row = await env.DB.prepare(`SELECT id, status, brand_id FROM events WHERE id = ?`)
    .bind(eventId)
    .first<{ id: string; status: string; brand_id: string }>();
  if (!row)
    return Response.json(
      { ok: false, status: 404, error: 'Event not found' },
      { status: 404, headers }
    );
  const { allowed, reason } = assertRenderable(parseEventState(row.status), 'display');
  if (!allowed)
    return Response.json(
      { ok: false, status: 403, code: 'NOT_RENDERABLE', error: reason },
      { status: 403, headers }
    );

  // The competitions of the event's own brand with a match on this night.
  const ids = await env.DB.prepare(
    `SELECT DISTINCT c.id FROM fixtures f JOIN competitions c ON c.id = f.competition_id
      WHERE f.event_id = ? AND c.brand_id = ? AND c.status IN ('active', 'finished')
      ORDER BY c.id LIMIT 4`
  )
    .bind(row.id, row.brand_id)
    .all<{ id: string }>();
  const competitions: BoardCompetition[] = [];
  for (const { id } of ids.results ?? []) {
    const c = await readCompetition(env.DB, id);
    if (!c) continue;
    const entries = await readEntries(env.DB, c.id);
    const fixtures = await readFixtures(env.DB, c.id);
    const brackets = await readBrackets(env.DB, c.id, fixtures);
    competitions.push(
      boardFor(c.name, new Map(entries.map((e) => [e.id, e.label])), fixtures, brackets, row.id)
    );
  }
  const body = JSON.stringify({ competitions });
  const etag = await strongEtag(body);
  const cacheHeaders = { ...headers, ETag: etag, 'Cache-Control': 'no-cache' };
  if (etagMatches(request.headers.get('If-None-Match'), etag))
    return new Response(null, { status: 304, headers: cacheHeaders });
  return new Response(body, {
    headers: { ...cacheHeaders, 'Content-Type': 'application/json; charset=utf-8' },
  });
}
