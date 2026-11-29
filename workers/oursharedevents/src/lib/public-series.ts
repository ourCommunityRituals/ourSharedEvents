// ─── The series a public event sits on (OSE-2018, OSE ADR-029 amendment) ──────────
//
// A reader outside admin (ourWKRP building the creator showcase) needs to see
// that an event sits on a series an organizer declared or confirmed. This is
// the one place that decides what such a reader sees.
//
// WHAT IS SHOWN: five fields, the programme's label and schedule, and `next`,
// the next live date on the same series (OSE-2251: "Part of Thursday Trivia,
// next Dec 5"). Not the lifecycle state (only `confirmed` is ever shown, so it
// would say nothing), not the anchor event, not when or how the series began,
// not a rejection reason, and no count. `next` is another public event of the
// same brand: its id (the public page's own address), its date and its start.
//
// WHEN: only a `confirmed` series whose anchor event is in the event's own
// brand. `event_series` has no brand column; a series' brand is its anchor's
// (owner ruling 2026-10-01, OSE-1421). A pending suggestion is the detector's
// guess and a rejected one is the organizer's no; neither is published.
//
// HOW IT TRAVELS: as a sibling of the event (`series` beside `item` / `items`),
// like `sponsor_titles`. The public event projection, its API snapshot and
// brain invariant 16 are untouched, and `series_id` stays off the public
// column list.
//
// Fails to empty, as the sponsor titles do: an event read without its series is
// correct, a public read that errors because of it is not.

import { sessionOf } from './session-number';

/** Every field a public series object carries. Additions are decisions. */
export const PUBLIC_SERIES_FIELDS = [
  'id',
  'name',
  'cadence',
  'day_of_week',
  'hour_of_day',
  'next',
  'run_length',
] as const;

/** The next live date on a series: a public event of the same brand. Three fields. */
export interface PublicSeriesNext {
  id: string;
  start_date: string | null;
  starts_at: string | null;
}

export interface PublicSeries {
  id: string;
  name: string;
  cadence: string | null;
  day_of_week: number | null;
  hour_of_day: number | null;
  /** OSE-2251: the next live date after this one and after now, or null. */
  next: PublicSeriesNext | null;
  /**
   * OSE-2250: how many sessions the run has (`event_series.run_length`), or
   * null when not said. A schedule the organizer wrote, never a count of people.
   */
  run_length: number | null;
}

/** One event on a series, as the next-date picker reads it. */
export interface SeriesDate {
  id: string;
  status: string | null;
  start_date: string | null;
  starts_at: string | null;
  /** OSE-2252: set when the organizer skipped this date; a skipped date is never "next". */
  skipped_at?: string | null;
}

interface PublicSeriesRow
  extends Omit<PublicSeries, 'next' | 'run_length'>, Omit<SeriesDate, 'id'> {
  event_id: string;
  run_length: number | null;
}

/**
 * When a date on a series happens, as an instant to compare. A start time wins;
 * a date alone counts until the end of that day (UTC), so tonight's date-only
 * event is still "next" this evening. Null when the event names no date.
 */
export function seriesDateKey(d: Pick<SeriesDate, 'start_date' | 'starts_at'>): string | null {
  if (typeof d.starts_at === 'string' && d.starts_at) return d.starts_at;
  if (typeof d.start_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.start_date))
    return `${d.start_date}T23:59:59.999Z`;
  return null;
}

/**
 * OSE-2251: the next date on a series, seen from one of its events. It is the
 * earliest LIVE event (status `active`, the one state a public page renders)
 * that is not this event, is not a skipped date (OSE-2252), and that starts
 * after both now and this event, so
 * session 3's page never says "next" about session 2. Pure: the queries below
 * hand it the series' dates and the clock.
 */
export function pickNextInSeries(
  dates: readonly SeriesDate[],
  self: Pick<SeriesDate, 'id' | 'start_date' | 'starts_at'>,
  nowIso: string
): PublicSeriesNext | null {
  const selfKey = seriesDateKey(self);
  const after = selfKey !== null && selfKey > nowIso ? selfKey : nowIso;
  let best: SeriesDate | null = null;
  let bestKey = '';
  for (const d of dates) {
    if (d.id === self.id || d.status !== 'active' || d.skipped_at != null) continue;
    const key = seriesDateKey(d);
    if (key === null || key <= after) continue;
    if (best === null || key < bestKey) {
      best = d;
      bestKey = key;
    }
  }
  return best ? { id: best.id, start_date: best.start_date, starts_at: best.starts_at } : null;
}

// Two statements, each whole: the brand (or the event id held from the path) is
// bound inside the statement itself, so the tenant-isolation gate can read it
// (tests/e2e/0-architecture/tenant-isolation.invariant.spec.ts). Both carry the
// same two rules: `confirmed` only, and the anchor in the event's own brand.
const PUBLIC_SERIES_BY_BRAND_SQL = `SELECT e.id AS event_id, es.id AS id, es.series_name AS name, es.cadence AS cadence,
          es.day_of_week AS day_of_week, es.hour_of_day AS hour_of_day, es.run_length AS run_length,
          e.status AS status, e.start_date AS start_date, e.starts_at AS starts_at,
          e.skipped_at AS skipped_at
     FROM events e
     JOIN event_series es ON es.id = e.series_id
     JOIN events anchor ON anchor.id = es.venue_id AND anchor.brand_id = e.brand_id
    WHERE e.brand_id = ? AND es.state = 'confirmed'
    LIMIT 1000`;

const PUBLIC_SERIES_OF_EVENT_SQL = `SELECT e.id AS event_id, es.id AS id, es.series_name AS name, es.cadence AS cadence,
          es.day_of_week AS day_of_week, es.hour_of_day AS hour_of_day, es.run_length AS run_length,
          e.status AS status, e.start_date AS start_date, e.starts_at AS starts_at, e.brand_id AS brand_id
     FROM events e
     JOIN event_series es ON es.id = e.series_id
     JOIN events anchor ON anchor.id = es.venue_id AND anchor.brand_id = e.brand_id
    WHERE e.id = ? AND es.state = 'confirmed'`;

// OSE-2251: the live dates on one series (OSE-2252: never a skipped one), inside the event's own brand (bound
// here, so another brand's event on a legacy cross-brand row never becomes a
// "next"). Ordered, so the cap keeps the soonest.
const SERIES_DATES_SQL = `SELECT id, status, start_date, starts_at, skipped_at
     FROM events
    WHERE series_id = ? AND brand_id = ? AND status = 'active' AND skipped_at IS NULL
    ORDER BY COALESCE(starts_at, start_date)
    LIMIT 500`;

/** Field by field: a column added to the query does not travel by itself. */
function toPublicSeries(row: PublicSeriesRow, next: PublicSeriesNext | null): PublicSeries {
  return {
    id: row.id,
    name: row.name,
    cadence: row.cadence,
    day_of_week: row.day_of_week,
    hour_of_day: row.hour_of_day,
    next,
    run_length: sessionOf(row.run_length),
  };
}

const selfOf = (r: PublicSeriesRow) => ({
  id: r.event_id,
  start_date: r.start_date,
  starts_at: r.starts_at,
});

/** The confirmed series of each of `brandId`'s events, keyed by event id. */
export async function fetchPublicSeriesByEvent(
  db: D1Database | undefined | null,
  brandId: string
): Promise<Map<string, PublicSeries>> {
  const out = new Map<string, PublicSeries>();
  try {
    if (!db) return out;
    const rs = await db.prepare(PUBLIC_SERIES_BY_BRAND_SQL).bind(brandId).all<PublicSeriesRow>();
    const rows = rs.results ?? [];
    // Every event of the brand on a confirmed series is here, so each series'
    // dates come from this one read: no query per event.
    const bySeries = new Map<string, SeriesDate[]>();
    for (const r of rows) {
      const list = bySeries.get(r.id) ?? [];
      list.push({
        id: r.event_id,
        status: r.status,
        start_date: r.start_date,
        starts_at: r.starts_at,
        skipped_at: r.skipped_at ?? null,
      });
      bySeries.set(r.id, list);
    }
    const now = new Date().toISOString();
    for (const r of rows) {
      out.set(
        r.event_id,
        toPublicSeries(r, pickNextInSeries(bySeries.get(r.id) ?? [], selfOf(r), now))
      );
    }
  } catch {
    /* fail open: no series, never a broken list */
  }
  return out;
}

/** The confirmed series one event sits on, or null. */
export async function fetchPublicSeriesOf(
  db: D1Database | undefined | null,
  eventId: string
): Promise<PublicSeries | null> {
  try {
    if (!db) return null;
    const row = await db
      .prepare(PUBLIC_SERIES_OF_EVENT_SQL)
      .bind(eventId)
      .first<PublicSeriesRow & { brand_id: string }>();
    if (!row) return null;
    let next: PublicSeriesNext | null = null;
    try {
      const dates = await db.prepare(SERIES_DATES_SQL).bind(row.id, row.brand_id).all<SeriesDate>();
      next = pickNextInSeries(dates.results ?? [], selfOf(row), new Date().toISOString());
    } catch {
      /* the series without its next date, never no series */
    }
    return toPublicSeries(row, next);
  } catch {
    return null;
  }
}
