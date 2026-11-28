/**
 * How an event repeats over time: one-time, weekly, league, workshop or class
 * (owner request 2026-11-28: a Format filter inside Filters on the home page
 * and /events).
 *
 * `events.event_format` (migration 0129). Every row from before the migration
 * is 'one_time'. The create API takes it and falls back to 'one_time' when a
 * create leaves it out; an unknown value is refused, never stored.
 *
 * It is a label the organizer picks. It does not make a repeat, a series
 * (event_series) or a league (competitions, 0125): those keep their own
 * tables. It carries no person and no count, so the public projection
 * publishes it as one of five words.
 */

import { msg, type MessageKey } from './i18n/catalog';
import { DEFAULT_LANG, type Lang } from './i18n/languages';

export const EVENT_FORMATS = ['one_time', 'weekly', 'league', 'workshop', 'class'] as const;

export type EventFormat = (typeof EVENT_FORMATS)[number];

/** What a row from before migration 0129 reads as, and the column's default. */
export const DEFAULT_EVENT_FORMAT: EventFormat = 'one_time';

export const INVALID_EVENT_FORMAT_MESSAGE =
  "event_format must be one of 'one_time', 'weekly', 'league', 'workshop' or 'class'";

export function isEventFormat(v: unknown): v is EventFormat {
  return typeof v === 'string' && (EVENT_FORMATS as readonly string[]).includes(v);
}

/** The format of a stored row. Anything else (an older query, a fixture) reads as one-time. */
export function eventFormatOf(v: unknown): EventFormat {
  return isEventFormat(v) ? v : DEFAULT_EVENT_FORMAT;
}

/** "One-time", "Weekly", "League", "Workshop" or "Class", in the page's language. */
export function eventFormatLabel(v: unknown, lang: Lang = DEFAULT_LANG): string {
  return msg(lang, `format.${eventFormatOf(v)}` as MessageKey);
}

/** The card class the home page's CSS-only Format filter hangs on. */
export function eventFormatClass(v: unknown): string {
  return `format-${eventFormatOf(v).replace('_', '-')}`;
}
