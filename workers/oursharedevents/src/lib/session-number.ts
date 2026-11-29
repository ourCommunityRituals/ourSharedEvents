/**
 * "Session 2 of 6" (OSE-2250): which meeting of a run an event is, and how
 * many meetings the run has.
 *
 * `events.run_position` and `event_series.run_length` (migration 0131).
 * Both are optional labels the organizer writes; NULL is "not said". Neither
 * holds a person or a count of people: the run's length is a schedule, not an
 * attendance figure, so it is published as written (no under-5 floor applies).
 *
 * The one rule that spans both tables, a number above its run's count, is
 * checked here: the database CHECKs only bound each column to 1..999.
 *
 * Pure: no request, no DB. tests/session-number.spec.ts drives it.
 */

import { fmt } from './i18n/catalog';
import { DEFAULT_LANG, type Lang } from './i18n/languages';

/** The largest number or count either column takes (the migration's CHECK). */
export const SESSION_MAX = 999;

export type SessionParse =
  { ok: true; value: number | null } | { ok: false; code: string; error: string };

/**
 * A session number or count as a request sends it: a whole number from 1 to
 * 999, or null to clear it. Zero, a negative, a fraction, a numeric string or
 * anything else is refused, never coerced.
 */
export function parseSessionValue(raw: unknown, field: string): SessionParse {
  if (raw === null) return { ok: true, value: null };
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > SESSION_MAX) {
    return {
      ok: false,
      code: 'INVALID_SESSION',
      error: `${field} must be a whole number from 1 to ${SESSION_MAX}, or null`,
    };
  }
  return { ok: true, value: raw };
}

/** True when a number sits inside its run: no count, no number, or number <= count. */
export function withinCount(
  number: number | null | undefined,
  count: number | null | undefined
): boolean {
  if (number == null || count == null) return true;
  return number <= count;
}

export const SESSION_ABOVE_COUNT_MESSAGE =
  'This session number is above the number of sessions in the series. Raise the number of sessions first.';

/** A stored value as the page reads it: a whole number from 1 to 999, else not said. */
export function sessionOf(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= SESSION_MAX ? v : null;
}

/**
 * "Session 2 of 6", "Session 2" without a count, or '' without a number. A
 * count below the number (data from before the rule) shows the number alone,
 * never "Session 7 of 6".
 */
export function sessionLabel(number: unknown, count: unknown, lang: Lang = DEFAULT_LANG): string {
  const n = sessionOf(number);
  if (n === null) return '';
  const c = sessionOf(count);
  return c !== null && n <= c
    ? fmt(lang, 'session.ofCount', { n, count: c })
    : fmt(lang, 'session.number', { n });
}
