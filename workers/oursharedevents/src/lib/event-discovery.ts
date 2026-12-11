/**
 * Attendee discovery filters for /events — the attendee corner of the triangle.
 *
 * WHY. The public list was a flat, newest-first dump: no way to ask "what's on
 * tonight", "this weekend", or "the trivia thing at Eagles". A person on a
 * phone in a bar is not going to scroll fifty cards. Discovery is the whole
 * point of the surface, and discovery needs a question.
 *
 * WHAT. Two inputs, both read from the query string and both ALLOWLISTED /
 * CAPPED before they touch anything:
 *   - `when` ∈ WHEN_OPTIONS (default 'all'). Anything else → default.
 *   - `q`    free text, trimmed, capped at Q_MAX_LEN, matched case-insensitively
 *            against the card's name and venue ONLY. A town or a zip ("Oak Lawn",
 *            "Chicago", "60453") is a place instead, and lists that place's
 *            events. The place is read by the landing's own resolver
 *            (readTyped, lib/landing-where.ts), so a name gives the same events
 *            here as on the landing (OSE-2165; owner 2026-11-05, 2026-11-06).
 *            `?where=` and `?zip=`, which the header's Events link carries, are
 *            read as `q` when `q` is empty. Never reaches SQL: the
 *            list is already the brand-scoped, active, published projection the
 *            DataProvider returns, and the filter runs over that in the Worker.
 *            It is reflected into the page exactly once, HTML-escaped, inside a
 *            `value` attribute.
 *
 * The filter bar is server-rendered like the list (marker-based, opt-in), so
 * the served HTML is the truth and a filtered URL is shareable: `/events?when=
 * weekend` is a link someone can text. No client fetch, no loading state.
 *
 * Dates are compared as the event's local calendar date (YYYY-MM-DD from
 * startDateISO) against "today" in the event's own timezone when it has one,
 * falling back to America/Chicago — the platform's home corridor — never the
 * Worker's UTC clock, which would make "today" wrong every evening.
 */

import { renderCodeBox } from './event-code-box';
import { deeperDiveBox } from './deeper-dive';
import { escapeHtml } from './html-escape';
import { injectMarker } from './inject-marker';
import { zonedDatePart } from './event-datetime';
import type { EventListItem } from './event-list';
import { carriedPlaceQuery, readTyped, type WhereState } from './landing-where';
import { inPlaceMatches, type PlaceMatch } from './place-search';
import { normalizeZip, type PlacedEvent } from './zip-areas';
import { fmt, fmtCount, msg, type MessageKey } from './i18n/catalog';
import { DEFAULT_LANG, INTL_LOCALE, type Lang } from './i18n/languages';
import { withLangPrefix } from './i18n/path-prefix';
import {
  EVENT_FORMATS,
  eventFormatLabel,
  eventFormatOf,
  isEventFormat,
  type EventFormat,
} from './event-format';
import {
  AREA_FILTERS_STYLE,
  FILTERS_TOGGLE_ID,
  filtersChip,
  filtersToggle,
} from './area-filters-style';

/**
 * The chips /events offers (OSE-1520: four or five, not eight). The other
 * allowlisted values still parse, so a shared link such as `?when=today` keeps
 * working; the bar then shows that window as the active choice.
 */
export const DISCOVERY_CHIPS = ['all', 'weekend', 'week', 'month', 'past'] as const;

export const WHEN_OPTIONS = [
  'all',
  'today',
  'weekend',
  'week',
  'month',
  'next-month',
  'next-90',
  'past',
] as const;
export type WhenOption = (typeof WHEN_OPTIONS)[number];
export const Q_MAX_LEN = 60;
const HOME_TZ = 'America/Chicago';

export interface DiscoveryFilters {
  when: WhenOption;
  q: string;
  /**
   * `?format=` (owner 2026-11-28): one-time, weekly, league, workshop or class.
   * Absent means every format. Allowlisted: anything else is dropped.
   */
  format?: EventFormat;
}

/** `&amp;format=…` for a link that keeps the chosen format, or nothing. */
function formatParam(f: DiscoveryFilters): string {
  return f.format ? `&amp;format=${f.format}` : '';
}

/** What a search box value resolved to: how the page names it, and its places. */
export interface SearchPlace {
  /** The page's words for it: the town's label, the zip, or the name typed for a name that is many places. */
  label: string;
  /** The places it means, for the events test. */
  matches: readonly PlaceMatch[];
  /** The landing's reading of it, for what the header carries on. */
  where: WhereState;
}

/**
 * The place a search means, or null when it is ordinary text. The landing's own
 * resolver decides (readTyped): a town name, one place or many, then a 5-digit
 * zip. A zip outside the Census table (a PO box zip) is a place that matches only
 * an event that gives it. "Oak" alone, and any other text, is a name search.
 */
export function resolveSearchPlace(q: string): SearchPlace | null {
  if (!q) return null;
  const where = readTyped(q);
  switch (where.kind) {
    case 'place':
      return { label: where.place.label, matches: [where.place], where };
    case 'choose':
      return { label: where.typed, matches: where.matches, where };
    case 'zip':
      return { label: where.area.zip, matches: [zipMatch(where.area.zip)], where };
    case 'unknown-zip': {
      const zip = normalizeZip(where.typed);
      return zip ? { label: zip, matches: [zipMatch(zip)], where } : null;
    }
    default:
      return null;
  }
}

function zipMatch(zip: string): PlaceMatch {
  return { name: zip, state: '', label: zip, zips: [zip] };
}

/** What the header's Events and Map links carry from this search: the place found, or nothing. */
export function carriedSearchQuery(f: DiscoveryFilters): string {
  const place = resolveSearchPlace(f.q);
  return place ? carriedPlaceQuery(place.where) : '';
}

/**
 * OSE-1372: ONE set of words per `when` value drives the chip, the heading, the
 * count line and the empty state, so they cannot disagree (staging showed the
 * Everything chip beside "0 this month" and "Nothing else this month yet.").
 * OSE-1762: the words are in the language catalog, `when.<value>.<part>`.
 */
function whenText(lang: Lang, when: WhenOption, part: 'chip' | 'heading' | 'empty'): string {
  return msg(lang, `when.${when}.${part}` as MessageKey);
}

/**
 * The next wider window an empty state offers (OSE-1520): every dead end links
 * to a range that can hold more. `all` is the widest; it offers nothing. The
 * link reads `disc.try.<to>`.
 */
const WIDER: Partial<Record<WhenOption, WhenOption>> = {
  today: 'weekend',
  weekend: 'week',
  week: 'month',
  month: 'next-90',
  'next-month': 'next-90',
  'next-90': 'all',
  past: 'all',
};

/** /events, with a window (and a format, when one is chosen), in the page's language. */
function eventsHref(lang: Lang, when: WhenOption | null, format?: EventFormat): string {
  const params = [
    ...(when && when !== 'all' ? [`when=${when}`] : []),
    ...(format ? [`format=${format}`] : []),
  ];
  return withLangPrefix(lang, params.length ? `/events?${params.join('&amp;')}` : '/events');
}

/** The page heading follows the filter (OSE-1520). Plain text; the caller escapes. */
export function discoveryHeading(f: DiscoveryFilters, lang: Lang = DEFAULT_LANG): string {
  const place = resolveSearchPlace(f.q);
  if (place) return fmt(lang, 'disc.headingPlace', { place: place.label });
  return f.q ? fmt(lang, 'disc.headingQuery', { q: f.q }) : whenText(lang, f.when, 'heading');
}

/**
 * The one sentence that counts what is listed, for the visible line and the
 * screen-reader live region alike, so they cannot disagree (staging: a hidden
 * "1 upcoming event" beside a visible "2 events"). `wrapped` is how many of the
 * `shown` events are wrapped. Plain text; the caller escapes.
 */
export function discoverySummaryText(
  f: DiscoveryFilters,
  shown: number,
  wrapped = 0,
  lang: Lang = DEFAULT_LANG
): string {
  const place = resolveSearchPlace(f.q);
  if (place) {
    return fmtCount(
      lang,
      shown,
      { one: 'disc.placeCountOne', other: 'disc.placeCount' },
      { place: place.label }
    );
  }
  if (f.q) {
    return fmtCount(
      lang,
      shown,
      { one: 'disc.queryCountOne', other: 'disc.queryCount' },
      { q: f.q }
    );
  }
  if (f.when === 'all') {
    const base = upcomingCountText(shown - wrapped, lang);
    return wrapped > 0
      ? fmtCount(lang, wrapped, { one: 'disc.withWrappedOne', other: 'disc.withWrapped' }, { base })
      : base;
  }
  return discoveryCountLabel(f.when, shown, lang);
}

/** "3 upcoming events": the list's own count line and live region. */
export function upcomingCountText(n: number, lang: Lang = DEFAULT_LANG): string {
  return fmtCount(lang, n, { one: 'disc.upcomingOne', other: 'disc.upcoming' });
}

interface OrderItem extends WhenItem {
  id?: unknown;
  name?: unknown;
}

/**
 * Upcoming first, soonest first, undated last; wrapped apart, most recent first
 * (OSE-1520). A live event that began earlier sorts first by its own start date,
 * so a multi-day event stays at the top while it runs without a rule of its own.
 * Stable on ties: full start instant, then name, then id. Pure: no clock.
 */
export function orderUpcomingFirst<T extends OrderItem>(
  items: readonly T[]
): {
  upcoming: T[];
  wrapped: T[];
} {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  const day = (e: T): string | null => eventDate(e);
  const tie = (a: T, b: T) =>
    s(a.startDateISO).localeCompare(s(b.startDateISO)) ||
    s(a.name).localeCompare(s(b.name)) ||
    s(a.id).localeCompare(s(b.id));
  const upcoming = items
    .filter((e) => e.phase !== 'post_event')
    .sort((a, b) => {
      const da = day(a);
      const db = day(b);
      if (da === db) return tie(a, b);
      if (da === null) return 1;
      if (db === null) return -1;
      return da < db ? -1 : 1;
    });
  const wrapped = items
    .filter((e) => e.phase === 'post_event')
    .sort((a, b) => {
      const da = eventDate(a);
      const db = eventDate(b);
      if (da === db) return tie(a, b);
      if (da === null) return 1;
      if (db === null) return -1;
      return da < db ? 1 : -1;
    });
  return { upcoming, wrapped };
}

/** The count line for a `when` value: "3 events this month", "1 event", "0 events next month". */
export function discoveryCountLabel(
  when: WhenOption,
  n: number,
  lang: Lang = DEFAULT_LANG
): string {
  return fmtCount(lang, n, {
    one: `when.${when}.countOne` as MessageKey,
    other: `when.${when}.count` as MessageKey,
  });
}

/** The chip label for a `when` value. */
export function discoveryChipLabel(when: WhenOption, lang: Lang = DEFAULT_LANG): string {
  return whenText(lang, when, 'chip');
}

/** Parse + sanitise the query string. Never throws; unknown → defaults. */
export function parseDiscoveryFilters(url: URL): DiscoveryFilters {
  const rawWhen = url.searchParams.get('when') ?? '';
  const when = (WHEN_OPTIONS as readonly string[]).includes(rawWhen)
    ? (rawWhen as WhenOption)
    : 'all';
  // `?where=` and `?zip=` are what the header's Events link carries (OSE-2165);
  // the search box shows them as its text.
  const rawQ =
    url.searchParams.get('q') || url.searchParams.get('where') || url.searchParams.get('zip') || '';
  // Collapse whitespace, strip control chars, cap length. The cap counts code
  // points, never UTF-16 units: a cut through an emoji left half a surrogate
  // pair, and encodeURIComponent threw on it, a 500 (CCR 2026-11-07 L3-03). A
  // lone surrogate that came in some other way becomes U+FFFD.
  const q = Array.from(
    rawQ
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '�')
  )
    .slice(0, Q_MAX_LEN)
    .join('')
    .trim();
  const rawFormat = url.searchParams.get('format');
  return isEventFormat(rawFormat) ? { when, q, format: rawFormat } : { when, q };
}

/** YYYY-MM-DD of `now` in `tz` (falls back to HOME_TZ, then UTC). */
function localDate(now: Date, tz: string | null): string {
  for (const zone of [tz, HOME_TZ, 'UTC']) {
    if (!zone) continue;
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(now);
      const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
      return `${get('year')}-${get('month')}-${get('day')}`;
    } catch {
      // unknown zone → next fallback
    }
  }
  return now.toISOString().slice(0, 10);
}

/**
 * Calendar date of the event as YYYY-MM-DD, or null when it has none. A
 * date-only value IS the calendar day; a full instant is read in the event's
 * own zone (UTC fallback) — the same day the card prints (event-list.ts), so a
 * window never files an evening event under the next UTC day.
 */
function eventDate(item: WhenItem): string | null {
  const iso = typeof item.startDateISO === 'string' ? item.startDateISO : '';
  if (!iso) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const tz = typeof item.timezone === 'string' && item.timezone ? item.timezone : null;
  return zonedDatePart(iso, tz) || null;
}

function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** YYYY-MM of the calendar month after `ymd`. */
function nextMonth(ymd: string): string {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(5, 7));
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

function dayOfWeek(ymd: string): number {
  return new Date(`${ymd}T12:00:00Z`).getUTCDay(); // 0 = Sun
}

/**
 * Searchable, human-readable date tokens for an event — so a local who SEES
 * "Saturday, Oct 4" on the card and types "saturday" (or "october", "oct")
 * actually finds it, instead of the anti-anticipatory "nothing matches" on text
 * that is on the screen. The card date is the calendar date pinned to local
 * noon, so weekday/month derive from that same YYYY-MM-DD; full AND abbreviated
 * forms are both included.
 */
function dateSearchTokens(item: EventListItem, locale: string): string {
  const ymd = eventDate(item);
  if (!ymd) return '';
  const d = new Date(`${ymd}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  try {
    const long = new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(d);
    const short = new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC',
      weekday: 'short',
      month: 'short',
    }).format(d);
    return `${long} ${short}`;
  } catch {
    return '';
  }
}

/** The fields a `when` window reads. Both /events cards and landing cards carry them. */
export interface WhenItem {
  startDateISO?: unknown;
  phase?: unknown;
  timezone?: unknown;
}

/** Days in the `next-90` window: today through today+90, event-local (OSE-1362). */
export const NEXT_90_DAYS = 90;

/**
 * THE definition of a `when` window (OSE-1362). /events chips AND the landing
 * "Happening near you" list/map both call this, so a label means the same
 * window on every surface. Pure; `now` is injectable.
 *
 * 'all' = everything listed, wrapped included (they link to their recap). A
 * dated window is forward-looking, so wrapped events drop out; 'past' is only
 * them. A LIVE event (phase 'event') that started before today is happening
 * today, so it is dated today — a multi-day event does not vanish mid-run.
 */
export function inWhenWindow(e: WhenItem, when: WhenOption, now: Date = new Date()): boolean {
  const wrapped = e.phase === 'post_event';
  if (when === 'all') return true;
  if (when === 'past') return wrapped;
  if (wrapped) return false;

  const tz = typeof e.timezone === 'string' && e.timezone ? e.timezone : null;
  const today = localDate(now, tz);
  let ed = eventDate(e);
  // An undated event is "upcoming" but cannot answer a dated question.
  if (!ed) return false;
  if (e.phase === 'event' && ed < today) ed = today;
  switch (when) {
    case 'today':
      return ed === today;
    case 'week':
      return ed >= today && ed <= addDays(today, 7);
    case 'month':
      return ed.slice(0, 7) === today.slice(0, 7);
    case 'next-month':
      // Next calendar month in the event's zone (late-month browsing had no
      // forward window at all).
      return ed.slice(0, 7) === nextMonth(today);
    case 'next-90':
      return ed >= today && ed <= addDays(today, NEXT_90_DAYS);
    case 'weekend': {
      // Next Fri–Sun window that has not fully passed (today if it is the weekend).
      const dow = dayOfWeek(today);
      const toFri = dow === 5 ? 0 : dow === 6 ? -1 : dow === 0 ? -2 : 5 - dow;
      const fri = addDays(today, toFri);
      const sun = addDays(fri, 2);
      return ed >= (fri < today ? today : fri) && ed <= sun;
    }
  }
}

/**
 * Apply the filters. Pure over the enriched list; `now` is injectable so the
 * "today / weekend" boundaries are testable.
 */
export function applyDiscoveryFilters(
  items: readonly EventListItem[],
  f: DiscoveryFilters,
  now: Date = new Date(),
  lang: Lang = DEFAULT_LANG
): EventListItem[] {
  const place = resolveSearchPlace(f.q);
  const inPlace = place ? inPlaceMatches(place.matches) : null;
  const needle = f.q.toLowerCase();
  return items.filter((e) => {
    if (!inWhenWindow(e, f.when, now)) return false;
    // Owner 2026-11-28: the format is its own question; a place search keeps it.
    if (f.format && eventFormatOf(e.event_format) !== f.format) return false;
    // A place or zip lists that place's events, by their map cell and address.
    if (inPlace) return inPlace(e as unknown as PlacedEvent);

    if (needle) {
      const hay = [
        typeof e.name === 'string' ? e.name : '',
        typeof e.venue === 'string' ? e.venue : '',
        dateSearchTokens(e, 'en-US'),
        // A reader types the day as the card shows it, in the page's language.
        lang === DEFAULT_LANG ? '' : dateSearchTokens(e, INTL_LOCALE[lang]),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

/**
 * What /events adds to the home page's Filters fold (area-filters-style.ts): the
 * checkbox out of sight, and the chip's pressed look and focus ring, as the home
 * page's chip has them. Tokens only. The fold itself is AREA_FILTERS_STYLE, so
 * the two pages fold at the same width.
 */
const F = `#${FILTERS_TOGGLE_ID}`;
const CHIP = `.area-filters-btn label`;
export const EVENTS_FILTERS_STYLE = `<style>.toggle-radio{position:absolute;opacity:0;pointer-events:none}${F}:checked~${CHIP}{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}${F}:checked~${CHIP}::before{content:'\\2713';margin-inline-end:.35rem}${F}:focus-visible~${CHIP}{outline:3px solid var(--accent);outline-offset:2px}</style>`;

/** Where the filter bar goes. Template opts in by carrying it. */
export const EVENT_FILTERS_MARKER = '<!--OCR_EVENT_FILTERS-->';

/**
 * Server-render the filter bar. A plain GET form (works with JS off, and the
 * nonce CSP has nothing to allow) plus one chip per `when`, as links that
 * preserve `q`. The active chip carries aria-current so it is announced.
 */
export function renderDiscoveryFilters(
  f: DiscoveryFilters,
  resultCount: number,
  wrappedCount = 0,
  lang: Lang = DEFAULT_LANG
): string {
  const qEsc = escapeHtml(f.q);
  const qParam = f.q ? `&amp;q=${encodeURIComponent(f.q)}` : '';
  const fParam = formatParam(f);
  // The chips, plus the active window when a link carries one that is not a chip.
  const shown: readonly WhenOption[] = (DISCOVERY_CHIPS as readonly string[]).includes(f.when)
    ? DISCOVERY_CHIPS
    : [...DISCOVERY_CHIPS, f.when];
  const chips = shown
    .map((w) => {
      const active = w === f.when;
      return `<a class="disc-chip${active ? ' active' : ''}" href="${withLangPrefix(lang, `/events?when=${w}`)}${qParam}${fParam}" data-testid="disc-when-${w}"${active ? ' aria-current="true"' : ''}>${whenText(lang, w, 'chip')}</a>`;
    })
    .join('');
  // The Format chips (owner 2026-11-28): Any, then the five, as links that keep
  // the window and the search. They sit in the same Filters fold as the window.
  const formatChip = (v: EventFormat | null) => {
    const active = (f.format ?? null) === v;
    const href = `${withLangPrefix(lang, `/events?when=${f.when}`)}${qParam}${v ? `&amp;format=${v}` : ''}`;
    const text = v ? eventFormatLabel(v, lang) : msg(lang, 'area.all');
    return `<a class="disc-chip${active ? ' active' : ''}" href="${href}" data-testid="disc-format-${v ?? 'all'}"${active ? ' aria-current="true"' : ''}>${text}</a>`;
  };
  const formatChips = [formatChip(null), ...EVENT_FORMATS.map(formatChip)].join('');
  const clear =
    f.q || f.when !== 'all' || f.format
      ? `<a class="disc-clear" href="${eventsHref(lang, null)}" data-testid="disc-clear">${msg(lang, 'disc.clear')}</a>`
      : '';
  const summary = escapeHtml(discoverySummaryText(f, resultCount, wrappedCount, lang));
  return `
        <form class="disc-search" method="get" action="${eventsHref(lang, null)}" role="search" data-testid="disc-search">
          <input type="hidden" name="when" value="${escapeHtml(f.when)}" />${
            f.format
              ? `
          <input type="hidden" name="format" value="${f.format}" />`
              : ''
          }
          <label class="sr-only" for="disc-q">${msg(lang, 'disc.searchLabel')}</label>
          <input id="disc-q" class="disc-q" type="search" name="q" value="${qEsc}" maxlength="${Q_MAX_LEN}" placeholder="${msg(lang, 'disc.searchPlaceholder')}" autocomplete="off" data-testid="disc-q" />
          <button type="submit" class="disc-go" data-testid="disc-go">${msg(lang, 'disc.search')}</button>
        </form>
        ${deeperDiveBox(msg(lang, 'code.label'), renderCodeBox(lang), msg(lang, 'deeperDive.label'))}
        ${EVENTS_FILTERS_STYLE}${AREA_FILTERS_STYLE}
        ${filtersToggle(clear !== '')}
        ${filtersChip(msg(lang, 'area.filters'))}
        <nav class="disc-chips area-filters" aria-label="${msg(lang, 'disc.when')}" data-testid="disc-chips">${chips}${clear}</nav>
        <nav class="disc-chips area-filters" aria-label="${msg(lang, 'format.label')}" data-testid="disc-format"><span class="disc-label">${msg(lang, 'format.label')}</span>${formatChips}</nav>
        <p class="disc-summary" data-testid="disc-summary">${summary}</p>`;
}

/** Empty-state copy that names the question that had no answer. */
export function discoveryEmptyCopy(f: DiscoveryFilters, lang: Lang = DEFAULT_LANG): string {
  const place = resolveSearchPlace(f.q);
  if (place) {
    // "See all events" means all of them: no place, no date window.
    const nothing = fmt(lang, 'disc.emptyPlace', { place: escapeHtml(place.label) });
    return `${nothing} <a href="${eventsHref(lang, null)}" data-testid="disc-empty-wider">${msg(lang, 'disc.seeAll')}</a>.`;
  }
  if (f.q) {
    const link = `<a href="${eventsHref(lang, f.when)}" data-testid="disc-empty-wider">${msg(lang, 'disc.clearSearch')}</a>`;
    return fmt(lang, 'disc.emptyQuery', { q: escapeHtml(f.q), link });
  }
  const empty = whenText(lang, f.when, 'empty');
  const wider = WIDER[f.when];
  if (!wider) return empty;
  return `${empty} <a href="${eventsHref(lang, wider, f.format)}" data-testid="disc-empty-wider">${msg(lang, `disc.try.${wider}` as MessageKey)}</a>.`;
}

/** Where the page heading goes (inside the `<h2>`). */
export const EVENTS_HEADING_MARKER = '<!--OCR_EVENTS_HEADING-->';

/** Put the filter's heading at its marker, escaped. A template without the marker is untouched. */
export function injectDiscoveryHeading(
  html: string,
  f: DiscoveryFilters,
  lang: Lang = DEFAULT_LANG
): string {
  return html.includes(EVENTS_HEADING_MARKER)
    ? injectMarker(html, EVENTS_HEADING_MARKER, escapeHtml(discoveryHeading(f, lang)))
    : html;
}

export function injectDiscoveryFilters(html: string, bar: string): string {
  return html.includes(EVENT_FILTERS_MARKER) ? injectMarker(html, EVENT_FILTERS_MARKER, bar) : html;
}
