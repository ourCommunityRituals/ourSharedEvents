/**
 * A series an organizer declares (OSE ADR-029).
 *
 *   GET    /api/v2/admin/events/:id/series          the event's series + the brand's suggestions
 *   POST   /api/v2/admin/events/:id/series          declare a series anchored on this event
 *   PUT    /api/v2/admin/events/:id/series          attach this event to a confirmed series
 *   DELETE /api/v2/admin/events/:id/series          detach it
 *   POST   /api/v2/admin/events/:id/series/confirm  accept a detector suggestion
 *   POST   /api/v2/admin/events/:id/series/reject   turn one down
 *   PUT    /api/v2/admin/events/:id/series/sessions the run's length: run_length (OSE-2250)
 *   GET    /api/v2/admin/series                     the confirmed series a new event can join (OSE-2249)
 *
 * THE ANCHOR IS AN EVENT. `event_series.venue_id` has always held an event id
 * (migration 0033), so a series needs no venue: an online programme declares
 * one on its first event. Promoting a trial is the same call: declare on one of
 * its tries and list the earlier ones in `event_ids`.
 *
 * THE BRAND WALL HAS TWO HALVES.
 *   1. The event in the path. Every route here is under /api/v2/admin/events/:id,
 *      so the router's guardAdminObjectScope has already proved that event is in
 *      the caller's brand scope.
 *   2. Everything the body names. `event_series` has no brand column: a series'
 *      brand is its anchor event's brand (owner ruling 2026-10-01, OSE-1421). So
 *      a series id and every event id in a body are read with the path event's
 *      brand as a bound predicate, and the attach UPDATE repeats it. This half is
 *      about the data, not the caller, so it holds for a key actor too.
 *   A miss on either half is 404, the same for "not yours" and "does not exist".
 *
 * NEVER WHO. This file reads and writes two tables, `events` and `event_series`,
 * and no people table. It writes one column of `events` (`series_id`) and
 * nothing else: not a date, not a count, not `updated_at`. Gate:
 * tests/event-series.spec.ts.
 */

import { extractAdminActor, isDevOpenAdmin, type AdminEnv } from '../auth/admin';
import {
  PUBLIC_BRAND_ID,
  resolveAdminBrandScopeAsync,
  type AdminBrandScopeEnv,
} from '../lib/admin-brand-scope';
import { resolveOwnerRule } from '../lib/admin-owner-scope';
import { corsHeaders } from '../lib/cors';
import { errorLabel } from '../lib/error-label';
import { SESSION_ABOVE_COUNT_MESSAGE, withinCount } from '../lib/session-number';
import {
  parseAttach,
  parseConfirm,
  parseDeclare,
  parseReject,
  parseSessionCount,
  projectSeries,
  type Parsed,
  type SeriesRow,
} from '../lib/event-series';

export interface EventSeriesEnv extends AdminEnv, AdminBrandScopeEnv {
  DB?: D1Database;
}

/**
 * What the caller may reach beside the event in the path: that event's brand,
 * and inside the public brand, for a caller held to their own rows, only rows
 * they created (OSE-1561). The event in the path is already proved by the router
 * guard. These routes also name other events and a series in the BODY, which the
 * guard cannot see, so every read and write below carries this.
 */
interface Reach {
  brandId: string;
  /** The server-verified creator to match, or null when the brand is the whole boundary. */
  creator: string | null;
}

async function reachOf(request: Request, env: EventSeriesEnv, brandId: string): Promise<Reach> {
  const rule = await resolveOwnerRule(request, env);
  const ownRows = brandId === PUBLIC_BRAND_ID && rule.standing === 'own-rows';
  return { brandId, creator: ownRows ? rule.actor : null };
}

/** ` AND <col> = ?` for the creator, when the reach has one. Beside the brand, never instead. */
function creatorClause(reach: Reach, col: string): { sql: string; binds: string[] } {
  return reach.creator === null
    ? { sql: '', binds: [] }
    : { sql: ` AND ${col} = ?`, binds: [reach.creator] };
}

const SERIES_SELECT = `es.id, es.venue_id, es.series_name, es.cadence, es.day_of_week,
  es.hour_of_day, es.state, es.detected_at, es.confirmed_at, es.rejected_reason,
  es.run_length`;

interface EventRef {
  id: string;
  brand_id: string;
  series_id: string | null;
  /** OSE-2250: held to the series' count on attach. */
  run_position?: number | null;
  /** OSE-2252: set when this date of its series is skipped. */
  skipped_at?: string | null;
}

function requestId(): string {
  return crypto.randomUUID ? crypto.randomUUID() : `req-${Date.now()}`;
}

function reply(request: Request, status: number, body: Record<string, unknown>): Response {
  const rid = requestId();
  return Response.json(
    { ok: status < 400, status, ...body, requestId: rid, timestamp: new Date().toISOString() },
    {
      status,
      headers: { ...corsHeaders(request), 'Cache-Control': 'no-store', 'X-Request-Id': rid },
    }
  );
}

const fail = (request: Request, status: number, code: string, error: string): Response =>
  reply(request, status, { code, error });

async function readBody<T>(
  request: Request,
  parse: (body: unknown) => Parsed<T>
): Promise<Parsed<T>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return { ok: false, code: 'INVALID_BODY', error: 'Send a JSON object' };
  }
  return parse(body);
}

async function eventRef(db: D1Database, id: string): Promise<EventRef | null> {
  return db
    .prepare(`SELECT id, brand_id, series_id, run_position, skipped_at FROM events WHERE id = ?`)
    .bind(id)
    .first<EventRef>();
}

/** A series, only when its anchor event is within the caller's reach. */
async function seriesInBrand(
  db: D1Database,
  seriesId: string,
  reach: Reach
): Promise<SeriesRow | null> {
  const mine = creatorClause(reach, 'anchor.created_by');
  return db
    .prepare(
      `SELECT ${SERIES_SELECT}
         FROM event_series es
         JOIN events anchor ON anchor.id = es.venue_id
        WHERE es.id = ? AND anchor.brand_id = ?${mine.sql}`
    )
    .bind(seriesId, reach.brandId, ...mine.binds)
    .first<SeriesRow>();
}

/**
 * The events `ids` names, only those within the caller's reach. A caller
 * compares the count: one missing means an id is unknown, another brand's or
 * (in the public brand) another person's, and the whole request is refused
 * without saying which.
 */
async function eventsInBrand(db: D1Database, ids: string[], reach: Reach): Promise<EventRef[]> {
  if (ids.length === 0) return [];
  const marks = ids.map(() => '?').join(', ');
  const mine = creatorClause(reach, 'created_by');
  const rows = await db
    .prepare(
      `SELECT id, brand_id, series_id, run_position FROM events WHERE id IN (${marks}) AND brand_id = ?${mine.sql}`
    )
    .bind(...ids, reach.brandId, ...mine.binds)
    .all<EventRef>();
  return rows.results ?? [];
}

/** Sets `series_id` and nothing else, on events within the caller's reach. */
function attachStatement(
  db: D1Database,
  seriesId: string,
  ids: string[],
  reach: Reach,
  onlyFrom: 'unattached' | 'any'
): D1PreparedStatement {
  const marks = ids.map(() => '?').join(', ');
  const free = onlyFrom === 'unattached' ? ' AND series_id IS NULL' : '';
  const mine = creatorClause(reach, 'created_by');
  return db
    .prepare(
      `UPDATE events SET series_id = ? WHERE id IN (${marks}) AND brand_id = ?${mine.sql}${free}`
    )
    .bind(seriesId, ...ids, reach.brandId, ...mine.binds);
}

async function guarded(
  request: Request,
  handler: string,
  work: () => Promise<Response>
): Promise<Response> {
  try {
    return await work();
  } catch (err) {
    console.error(
      JSON.stringify({
        type: 'DB_ERROR',
        handler,
        error: errorLabel(err),
        timestamp: new Date().toISOString(),
      })
    );
    return fail(request, 503, 'DB_ERROR', 'The series could not be saved');
  }
}

const noDb = (request: Request) =>
  fail(request, 503, 'DB_NOT_CONFIGURED', 'Database not available');
const noEvent = (request: Request, id: string) =>
  fail(request, 404, 'NOT_FOUND', `Event not found: ${id}`);
const noSeries = (request: Request) => fail(request, 404, 'SERIES_NOT_FOUND', 'Series not found');
const noAttachTarget = (request: Request) =>
  fail(request, 404, 'EVENT_NOT_FOUND', 'An event to attach was not found');
const aboveCount = (request: Request) =>
  fail(request, 409, 'SESSION_ABOVE_COUNT', SESSION_ABOVE_COUNT_MESSAGE);
const taken = (request: Request) =>
  fail(request, 409, 'ALREADY_IN_SERIES', 'An event is already part of a series; detach it first');

/** GET: the event's own series, and the suggestions waiting in its brand. */
export async function handleGetEventSeries(
  request: Request,
  env: EventSeriesEnv,
  eventId: string
): Promise<Response> {
  const db = env.DB;
  if (!db) return noDb(request);
  return guarded(request, 'handleGetEventSeries', async () => {
    const event = await eventRef(db, eventId);
    if (!event) return noEvent(request, eventId);
    const reach = await reachOf(request, env, event.brand_id);
    const own = event.series_id ? await seriesInBrand(db, event.series_id, reach) : null;
    const mine = creatorClause(reach, 'anchor.created_by');
    const pending = await db
      .prepare(
        `SELECT ${SERIES_SELECT}
           FROM event_series es
           JOIN events anchor ON anchor.id = es.venue_id
          WHERE es.state = 'pending' AND anchor.brand_id = ?${mine.sql}
          ORDER BY es.detected_at DESC, es.id
          LIMIT 100`
      )
      .bind(reach.brandId, ...mine.binds)
      .all<SeriesRow>();
    return reply(request, 200, {
      event_id: event.id,
      series: own ? projectSeries(own) : null,
      skipped: own ? event.skipped_at != null : false,
      suggestions: (pending.results ?? []).map(projectSeries),
    });
  });
}

/**
 * POST: declare a series anchored on this event. It is `confirmed` at once: an
 * organizer said so, which is what confirming a suggestion means too. The
 * anchor joins it, with every event in `event_ids` (a trial's earlier tries).
 */
export async function handleDeclareEventSeries(
  request: Request,
  env: EventSeriesEnv,
  eventId: string
): Promise<Response> {
  const db = env.DB;
  if (!db) return noDb(request);
  const input = await readBody(request, parseDeclare);
  if (!input.ok) return fail(request, 400, input.code, input.error);
  return guarded(request, 'handleDeclareEventSeries', async () => {
    const anchor = await eventRef(db, eventId);
    if (!anchor) return noEvent(request, eventId);
    const reach = await reachOf(request, env, anchor.brand_id);
    const others = input.value.event_ids.filter((id) => id !== anchor.id);
    const found = await eventsInBrand(db, others, reach);
    if (found.length !== others.length) return noAttachTarget(request);
    if (anchor.series_id || found.some((e) => e.series_id)) return taken(request);
    if (![anchor, ...found].every((e) => withinCount(e.run_position, input.value.run_length)))
      return aboveCount(request);

    const id = `evtsrs_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const joining = [anchor.id, ...others];
    await db.batch([
      db
        .prepare(
          `INSERT INTO event_series
             (id, venue_id, series_name, cadence, day_of_week, hour_of_day,
              state, detected_at, confirmed_at, created_at, updated_at, run_length)
           VALUES (?, ?, ?, ?, ?, ?, 'confirmed', NULL, ?, ?, ?, ?)`
        )
        .bind(
          id,
          anchor.id,
          input.value.name,
          input.value.cadence,
          input.value.day_of_week,
          input.value.hour_of_day,
          now,
          now,
          now,
          input.value.run_length
        ),
      attachStatement(db, id, joining, reach, 'unattached'),
    ]);
    const made = await seriesInBrand(db, id, reach);
    if (!made) return fail(request, 503, 'DB_ERROR', 'The series could not be saved');
    return reply(request, 201, {
      event_id: anchor.id,
      series: projectSeries(made),
      attached: joining,
    });
  });
}

/** PUT: attach this one event to a confirmed series of its own brand. */
export async function handleAttachEventSeries(
  request: Request,
  env: EventSeriesEnv,
  eventId: string
): Promise<Response> {
  const db = env.DB;
  if (!db) return noDb(request);
  const input = await readBody(request, parseAttach);
  if (!input.ok) return fail(request, 400, input.code, input.error);
  return guarded(request, 'handleAttachEventSeries', async () => {
    const event = await eventRef(db, eventId);
    if (!event) return noEvent(request, eventId);
    const reach = await reachOf(request, env, event.brand_id);
    const series = await seriesInBrand(db, input.value.series_id, reach);
    if (!series) return noSeries(request);
    if (series.state !== 'confirmed')
      return fail(request, 409, 'SERIES_NOT_CONFIRMED', 'Only a confirmed series takes events');
    if (!withinCount(event.run_position, series.run_length)) return aboveCount(request);
    await attachStatement(db, series.id, [event.id], reach, 'any').run();
    return reply(request, 200, { series: projectSeries(series), attached: [event.id] });
  });
}

/**
 * PUT …/series/sessions (OSE-2250): set or clear how many meetings the event's own series has.
 * Writes `event_series.run_length` and nothing else. A count below a
 * session number already on the series is refused, so no page ever reads
 * "Session 7 of 6".
 */
export async function handleSetSeriesSessionCount(
  request: Request,
  env: EventSeriesEnv,
  eventId: string
): Promise<Response> {
  const db = env.DB;
  if (!db) return noDb(request);
  const input = await readBody(request, parseSessionCount);
  if (!input.ok) return fail(request, 400, input.code, input.error);
  return guarded(request, 'handleSetSeriesSessionCount', async () => {
    const event = await eventRef(db, eventId);
    if (!event) return noEvent(request, eventId);
    if (!event.series_id) return noSeries(request);
    const reach = await reachOf(request, env, event.brand_id);
    const series = await seriesInBrand(db, event.series_id, reach);
    if (!series) return noSeries(request);
    const count = input.value.run_length;
    if (count !== null) {
      const top = await db
        .prepare(`SELECT MAX(run_position) AS top FROM events WHERE series_id = ? AND brand_id = ?`)
        .bind(series.id, reach.brandId)
        .first<{ top: number | null }>();
      if (!withinCount(top?.top ?? null, count)) return aboveCount(request);
    }
    await db
      .prepare(
        `UPDATE event_series SET run_length = ?, updated_at = ?
          WHERE id = ? AND venue_id IN (SELECT id FROM events WHERE brand_id = ?)`
      )
      .bind(count, new Date().toISOString(), series.id, reach.brandId)
      .run();
    const now = await seriesInBrand(db, series.id, reach);
    if (!now) return noSeries(request);
    return reply(request, 200, { series: projectSeries(now) });
  });
}

/**
 * POST / DELETE …/series/skip (OSE-2252): skip this one date of its series, or
 * bring it back. Writes `events.skipped_at` on this event and nothing else: the
 * series and every other date on it stay as they are. A skipped date leaves
 * the listings, the map, the series' "Next:" date and the SharedReport trend;
 * its own page still opens and says there is no session that week.
 * Only a date on a confirmed series of the caller's brand can be skipped.
 */
export async function handleSkipSeriesDate(
  request: Request,
  env: EventSeriesEnv,
  eventId: string,
  skip: boolean
): Promise<Response> {
  const db = env.DB;
  if (!db) return noDb(request);
  return guarded(request, 'handleSkipSeriesDate', async () => {
    const event = await eventRef(db, eventId);
    if (!event) return noEvent(request, eventId);
    if (!event.series_id) return noSeries(request);
    const reach = await reachOf(request, env, event.brand_id);
    const series = await seriesInBrand(db, event.series_id, reach);
    if (!series || series.state !== 'confirmed') return noSeries(request);
    const at = skip ? new Date().toISOString() : null;
    await db
      .prepare(`UPDATE events SET skipped_at = ? WHERE id = ? AND brand_id = ? AND series_id = ?`)
      .bind(at, event.id, reach.brandId, series.id)
      .run();
    return reply(request, 200, {
      event_id: event.id,
      skipped: skip,
      series: projectSeries(series),
    });
  });
}

/** DELETE: detach this event. The series, and every other event on it, stay. */
export async function handleDetachEventSeries(
  request: Request,
  env: EventSeriesEnv,
  eventId: string
): Promise<Response> {
  const db = env.DB;
  if (!db) return noDb(request);
  return guarded(request, 'handleDetachEventSeries', async () => {
    const event = await eventRef(db, eventId);
    if (!event) return noEvent(request, eventId);
    await db
      .prepare(`UPDATE events SET series_id = NULL WHERE id = ? AND brand_id = ?`)
      .bind(event.id, event.brand_id)
      .run();
    return reply(request, 200, { series: null, detached: event.series_id ? [event.id] : [] });
  });
}

/**
 * POST …/confirm: accept a suggestion the nightly detector made. Confirming
 * attaches nothing by itself (a suggestion is a prompt, never a promotion); the
 * organizer names the events that join in `event_ids`.
 */
export async function handleConfirmEventSeries(
  request: Request,
  env: EventSeriesEnv,
  eventId: string
): Promise<Response> {
  const db = env.DB;
  if (!db) return noDb(request);
  const input = await readBody(request, parseConfirm);
  if (!input.ok) return fail(request, 400, input.code, input.error);
  return guarded(request, 'handleConfirmEventSeries', async () => {
    const event = await eventRef(db, eventId);
    if (!event) return noEvent(request, eventId);
    const reach = await reachOf(request, env, event.brand_id);
    const series = await seriesInBrand(db, input.value.series_id, reach);
    if (!series) return noSeries(request);
    if (series.state !== 'pending')
      return fail(request, 409, 'SERIES_NOT_PENDING', 'Only a pending suggestion can be confirmed');
    const joining = input.value.event_ids;
    const found = await eventsInBrand(db, joining, reach);
    if (found.length !== joining.length) return noAttachTarget(request);
    if (found.some((e) => e.series_id)) return taken(request);

    const now = new Date().toISOString();
    const statements = [
      db
        .prepare(
          `UPDATE event_series
              SET state = 'confirmed', confirmed_at = ?, updated_at = ?,
                  series_name = ?
            WHERE id = ? AND state = 'pending'`
        )
        .bind(now, now, input.value.name, series.id),
    ];
    if (joining.length > 0)
      statements.push(attachStatement(db, series.id, joining, reach, 'unattached'));
    await db.batch(statements);
    const saved = await seriesInBrand(db, series.id, reach);
    return reply(request, 200, { series: projectSeries(saved ?? series), attached: joining });
  });
}

/** POST …/reject: turn a suggestion down. The detector will not suggest it again. */
export async function handleRejectEventSeries(
  request: Request,
  env: EventSeriesEnv,
  eventId: string
): Promise<Response> {
  const db = env.DB;
  if (!db) return noDb(request);
  const input = await readBody(request, parseReject);
  if (!input.ok) return fail(request, 400, input.code, input.error);
  return guarded(request, 'handleRejectEventSeries', async () => {
    const event = await eventRef(db, eventId);
    if (!event) return noEvent(request, eventId);
    const reach = await reachOf(request, env, event.brand_id);
    const series = await seriesInBrand(db, input.value.series_id, reach);
    if (!series) return noSeries(request);
    if (series.state !== 'pending')
      return fail(request, 409, 'SERIES_NOT_PENDING', 'Only a pending suggestion can be rejected');
    const now = new Date().toISOString();
    await db
      .prepare(
        `UPDATE event_series SET state = 'rejected', rejected_reason = ?, updated_at = ?
          WHERE id = ? AND state = 'pending'`
      )
      .bind(input.value.reason, now, series.id)
      .run();
    const saved = await seriesInBrand(db, series.id, reach);
    return reply(request, 200, { series: projectSeries(saved ?? series) });
  });
}

/** The most series the create form's list offers. */
export const BRAND_SERIES_LIST_MAX = 100;

/**
 * GET /api/v2/admin/series (OSE-2249): the confirmed series a NEW event can
 * join, for the create form's "Weekly" choice. There is no event in the path
 * yet, so the brand is the one a create from this caller lands in, resolved
 * exactly as handleCreateEvent resolves it: the caller's first brand, or
 * 'root' for a caller whose scope is every brand. A caller with no brand gets
 * an empty list. Inside the public brand a caller held to their own rows sees
 * only series anchored on events they created.
 *
 * Names and schedules only: projectSeries, never a row spread; no count.
 */
export async function handleListBrandSeries(
  request: Request,
  env: EventSeriesEnv
): Promise<Response> {
  const db = env.DB;
  if (!db) return noDb(request);
  return guarded(request, 'handleListBrandSeries', async () => {
    const actor = extractAdminActor(request, env);
    const scope =
      actor !== null
        ? await resolveAdminBrandScopeAsync(actor, env)
        : isDevOpenAdmin(env)
          ? ({ mode: 'all' } as const)
          : ({ mode: 'deny' } as const);
    if (scope.mode === 'deny') return reply(request, 200, { brand_id: null, series: [] });
    const brandId = scope.mode === 'scoped' ? scope.brandIds[0] : 'root';
    const reach = await reachOf(request, env, brandId);
    const mine = creatorClause(reach, 'anchor.created_by');
    const rows = await db
      .prepare(
        `SELECT ${SERIES_SELECT}
           FROM event_series es
           JOIN events anchor ON anchor.id = es.venue_id
          WHERE es.state = 'confirmed' AND anchor.brand_id = ?${mine.sql}
          ORDER BY es.series_name COLLATE NOCASE, es.confirmed_at DESC, es.id
          LIMIT ${BRAND_SERIES_LIST_MAX}`
      )
      .bind(reach.brandId, ...mine.binds)
      .all<SeriesRow>();
    return reply(request, 200, {
      brand_id: reach.brandId,
      series: (rows.results ?? []).map(projectSeries),
    });
  });
}
