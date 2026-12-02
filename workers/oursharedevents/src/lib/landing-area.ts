// ─── Landing area — server-rendered, CSS-only filterable ─────────────────────────
//
// OSE-1312 slice 2.
//
// The landing page is the SUPPLY side (someone thinking about hosting or
// sponsoring). Slice 1 shipped the two doors, the never-who panel, and a plain
// pointer to `/events`. Slice 2 embeds the real thing: an area view of what is
// happening nearby that a visitor can filter across five dimensions —
//
//   1. view     list | map            (default chosen by count; see LIST_MAX)
//   2. window   LANDING_WINDOWS — the SAME `when` values + labels as the /events
//               chips (lib/event-discovery, OSE-1362), default DEFAULT_WINDOW
//   3. type     one pill per event-type CATEGORY present, plus "All types"
//               (owner 2026-11-09: "Event Types should be Categories. When
//               clicked you get all the event types under this category");
//               offered only when there are two or more categories to choose
//   4. modality All | online | in-person                    ("in reality");
//               offered only when the list holds both kinds
//
// OSE-1520: the old fifth group, "Kind" (All / OSE / Hybrid), is gone. Every OSE
// event is the anonymous pole and no event carries the hybrid composition, so it
// was a control whose only possible answer was "all of them". The tags stay on
// the cards (`product-ose`) for the day an event can be hybrid; the control
// returns with that backing, not before.
//
// TABS AND DISTANCE (OSE-2156). The window, type and Where groups are tab panels
// (`.area-tab`); lib/area-tabs-script.ts turns them into one row of real tabs, one
// group showing at a time, and adds a "Near me" panel (a distance list worked out
// on the phone from the map's own area centres). Without the script the page is
// what it was: the same chips, the same CSS-only radios, the phone's Filters fold.

// WHY A RENDERER, NOT A TEMPLATE EDIT (same reasoning as event-list.ts): the
// filtering is CSS-only — hidden radios + `:checked ~` sibling rules — precisely
// so the page keeps the promise it prints: NO cookies, NO analytics, NO JS that
// records the viewer. That means the *tags a card carries* are the whole
// mechanism, and they are computed here, once, on the server. This is a pure
// function returning a string; every window / type / modality / empty case is a
// synchronous call, not a browser with a settled microtask queue.
//
// The five groups compose correctly without any per-combination logic: each
// group contributes `display:none` rules for cards it excludes, so a card is
// visible iff it survives *every* active filter. `display:none` is idempotent —
// order does not matter, and "All" simply contributes no rule.
//
// DATA BACKING (audited against the events table, 2026-09-13):
//   - window   : inWhenWindow() from lib/event-discovery — one definition for
//                /events and here (event-local calendar day; live = today).
//   - type     : `event_type_id` → its category in the event-type catalog
//                (lib/event-type-catalog, the grouping the Create Event picker
//                shows), passed in as `typeCategories`. No type, a type the
//                catalog does not know, or a type in the catalog's own "Other"
//                bucket → "Other". `template_id` is a layout, not a type, and
//                maps to several types, so it never decides the category.
//   - modality : DERIVED — in-person when the event has geo (`lat`/`lon`) or a
//                `venue`/`location`, else online. There is no modality column;
//                this heuristic is the agreed slice-2 backing (OSE-1312).
//   - product  : every OSE event is the ANONYMOUS pole → `product-ose`. The
//                `product-hybrid` facet is the seam for an event that also
//                carries the OW non-anonymous / profile-template composition
//                (the hybrid composition plane, ADR-009). OSE's events table has
//                no such field today, so the hybrid pill is present-but-inert
//                until that backing exists. Deliberate: the invariant boundary
//                is anon vs non-anon, and it is drawn here.
//
// FORWARD-LOOKING: wrapped (post_event) events are excluded from the area —
// this surface answers "what's coming together near me", and recaps already
// live on `/events` and the event page. `phase` is authoritative.

import { escapeHtml } from './html-escape.js';
import { injectMarker } from './inject-marker.js';
import {
  inWhenWindow,
  discoveryChipLabel,
  discoveryEmptyCopy,
  orderUpcomingFirst,
  type WhenOption,
} from './event-discovery.js';
import { renderEventCard } from './event-list.js';
import {
  AREA_LIST_ID,
  REGION_MAX_RES,
  REGION_MIN_RES,
  renderAttendeeMap,
  type RegionView,
  type ZoomEvent,
} from './attendee-map.js';
import type { PlaceLinks } from './map-place-links.js';
import { cellToLatLng, cellToParent, getResolution, isValidCell, latLngToCell } from 'h3-js';
import { endsBeforeDark } from './sunset.js';
import { CORRIDOR_RES, NODE_RES } from './h3-tagging.js';
import type { StreetLayer } from './street-map.js';
import { toPublicEvent } from './public-event-projection.js';
import { fmt, msg } from './i18n/catalog.js';
import { rowLabel } from './i18n/event-type-names.js';
import {
  AREA_FILTERS_STYLE,
  FILTERS_TOGGLE_ID,
  filtersChip,
  filtersToggle,
} from './area-filters-style.js';
import { AREA_TABS_STYLE } from './area-tabs-style.js';
import {
  EVENT_FORMATS,
  eventFormatClass,
  eventFormatLabel,
  eventFormatOf,
  type EventFormat,
} from './event-format.js';
import { AREA_TABS_SCRIPT } from './area-tabs-script.js';
import { ICON_SLIDER_SCRIPT, renderIconSlider } from './category-slider.js';
import { areaPager } from './area-pager.js';
import { DEFAULT_LANG, type Lang } from './i18n/languages.js';
import { OTHER_CATEGORY_CODE, type TypeCategory } from './event-type-catalog.js';

export interface LandingAreaItem {
  id?: unknown;
  name?: unknown;
  startDateISO?: unknown;
  venue?: unknown;
  location?: unknown;
  phase?: unknown;
  timezone?: unknown;
  lat?: unknown;
  lon?: unknown;
  template_id?: unknown;
  event_type_id?: unknown;
  h3_res7?: unknown;
  /** The block a zoomed map draws the event's dot at (lib/attendee-map mapDots). */
  h3_res9?: unknown;
  endDateISO?: unknown;
  /** Migration 0106: how the zoomed map marks the dot (lib/attendee-map). */
  place_kind?: unknown;
  /** Migration 0129: one-time, weekly, league, workshop or class (the Format filter). */
  event_format?: unknown;
}

// ── Configured defaults (named, not hardcoded at the call site) ─────────────────

/**
 * The landing's window pills (OSE-1362): a subset of the /events `when` set, so
 * "Next 7 days" here is exactly "Next 7 days" there. Widest LAST.
 */
/** The class of an in-person event that is over before sunset (lib/sunset). */
export const DAYLIGHT_CLASS = 'daylight';

export const LANDING_WINDOWS = [
  'weekend',
  'week',
  'month',
  'next-90',
] as const satisfies readonly WhenOption[];
export type LandingWindow = (typeof LANDING_WINDOWS)[number];

/** Default window when the page loads — the widest. */
export const DEFAULT_WINDOW: LandingWindow = 'next-90';

/**
 * The landing's one threshold (owner, 2026-10-03). Counted over the widest
 * window, on the events this page actually lists.
 *
 *   fewer than this  → the page leads with the two doors (Create an event /
 *                      Create a sponsor) and the list opens first; the map view is a note
 *                      with the real count and a labelled example drawing.
 *   this many or more → the page leads with the map, which draws every
 *                      neighbourhood that holds an event; the doors move
 *                      underneath it.
 *
 * This number belongs to this page's display and nothing else. The shared
 * readiness number (CORRIDOR_READY_MIN_EVENTS = 5) and every privacy floor are
 * separate and unchanged.
 */
export const LIST_MAX = 10;

/** Where the whole area block goes. Template opts in by carrying it. */
export const LANDING_AREA_MARKER = '<!--OCR_LANDING_AREA-->';

export interface RenderedLandingArea {
  /** Full inner markup for the area section (radios + toggles + cards). */
  html: string;
  /** Distinct type categories present, by slug, in catalog order ("Other" last). */
  categories: { slug: string; label: string }[];
  /** Cards visible at the widest window — drives the default view. */
  windowCount: number;
  /** 'list' | 'map' — the view the area opens on. */
  defaultView: 'list' | 'map';
  /** True at LIST_MAX or more: the map leads the page and the doors go under it. */
  leadsWithMap: boolean;
  /** The res-7 cells the map draws; empty or absent when no map is drawn. */
  mapCells?: string[];
}

// ── small helpers ────────────────────────────────────────────────────────────

function str(v: unknown): string {
  // String(v) of a string is v itself, so one test covers every kind.
  return v == null ? '' : String(v);
}

function isFiniteNum(v: unknown): boolean {
  // Number.isFinite is false for anything that is not a number, NaN and ±Infinity.
  return Number.isFinite(v);
}

/** CSS-ident-safe slug: lowercase, non-[a-z0-9] → '-', collapsed, trimmed. */
function slugify(raw: string): string {
  const dashed = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  // `dashed` has at most one '-' per run, so one at each end is all there is.
  const s = dashed.replace(/^-|-$/g, '');
  return s || 'other';
}

/** The slug every event without a known category shares. */
const OTHER_SLUG = 'cat-other';

// The bucket's short name in the page's language (lib/i18n/event-type-names.ts),
// else the catalog's own ("Sports & Rec"). "Other" is ours, so
// it is in the page's language, and it always sorts last.
function categoryOf(
  item: LandingAreaItem,
  lang: Lang,
  typeCategories: ReadonlyMap<string, TypeCategory> | undefined
): { slug: string; code: string; label: string; order: number } {
  const cat = typeCategories?.get(str(item.event_type_id));
  if (!cat || cat.code === OTHER_CATEGORY_CODE) {
    return {
      slug: OTHER_SLUG,
      code: OTHER_CATEGORY_CODE,
      label: msg(lang, 'area.otherType'),
      order: Infinity,
    };
  }
  return {
    slug: `cat-${slugify(cat.code)}`,
    code: cat.code,
    label: rowLabel(lang, cat.code, cat.name, cat.short),
    order: cat.order,
  };
}

function modalityOf(item: LandingAreaItem): 'online' | 'inperson' {
  // A place is its cell (OSE-2197): the event's res-9 block, stored or derived.
  const hasGeo = blockOf(item) !== null;
  const hasPlace = str(item.venue).trim() !== '' || str(item.location).trim() !== '';
  return hasGeo || hasPlace ? 'inperson' : 'online';
}

/**
 * Where the sun is reckoned for an event: the centre of its res-9 block (blockOf),
 * else the middle of its area. The place of the event as a cell, never its stored
 * point (OSE-2197, owner 2026-11-19: "it should go to the Res9 if possible"), and
 * never the visitor (invariant 3).
 */
function sunPlace(e: LandingAreaItem): [number, number] | null {
  const block = blockOf(e);
  if (block !== null) return cellToLatLng(block);
  const cell = str(e.h3_res7);
  return isValidCell(cell) ? cellToLatLng(cell) : null;
}

/**
 * The res-9 block a zoomed map draws the event's dot at (owner, 2026-11-09), from
 * the server's own row: its stored `h3_res9`, else the cell the server derives
 * from its stored point, as tagging does on write (a row from before its cells
 * were written). Only this cell goes to the drawing, never the point, and never
 * the public JSON (OSE-2197).
 */
function blockOf(e: LandingAreaItem): string | null {
  const stored = str(e.h3_res9);
  if (isValidCell(stored) && getResolution(stored) === NODE_RES) return stored;
  const lat = Number(e.lat);
  const lon = Number(e.lon);
  const onGlobe =
    isFiniteNum(e.lat) && isFiniteNum(e.lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  return onGlobe ? latLngToCell(lat, lon, NODE_RES) : null;
}

/**
 * Window classes (`when-<value>`), one per LANDING_WINDOWS value the event falls
 * in — decided by the shared inWhenWindow, never by a landing-local rule. An
 * event outside every window carries none and is hidden until it comes into range.
 */
function windowClasses(e: LandingAreaItem, now: Date): string[] {
  return LANDING_WINDOWS.filter((w) => inWhenWindow(e, w, now)).map((w) => `when-${w}`);
}

// ── empty state ────────────────────────────────────────────────────────────────

function emptyHtml(lang: Lang): string {
  return `<div class="empty-state" data-testid="area-empty" role="status">
          <p><strong>${msg(lang, 'area.emptyHeading')}</strong></p>
          <p>${msg(lang, 'area.emptyNote')}</p>
          <p><a class="door" href="/admin" data-testid="area-empty-create">${msg(lang, 'area.create')}</a></p>
        </div>`;
}

/** The empty area, for callers that have no events (or a read error). */
export function renderEmptyLandingArea(lang: Lang = DEFAULT_LANG): RenderedLandingArea {
  return {
    html: emptyHtml(lang),
    categories: [],
    windowCount: 0,
    defaultView: 'list',
    leadsWithMap: false,
  };
}

/** The landing's search parameters a zoom keeps, and the parameter that zooms. */
const KEPT_PARAMS = ['where', 'zip', 'nozip'] as const;
export const AREA_PARAM = 'area';
/**
 * A tapped region (owner, 2026-11-30: the map must be easy to tap). Its value
 * is an H3 cell coarser than an area (res 3 to 6): the parent of the areas it
 * groups, so it says less about where an event is than the area does.
 */
export const REGION_PARAM = 'region';

/**
 * The landing's zoom links (owner, 2026-11-09). `cell` is the `?area=` value
 * when it is a valid res-7 cell, else null (any other value is ignored, so a
 * finer cell can never narrow the map). `href(cell)` opens an area zoomed in and
 * `href()` is the way back; both keep the visitor's search. Only the search
 * parameters are carried, so nothing else in the address is reflected.
 */
/** The written form of an H3 cell: 15 hex digits, nothing around them. */
const H3_CELL_SHAPE = /^[0-9a-f]{15}$/i;

export function landingZoom(
  url: URL | null,
  base: string
): {
  cell: string | null;
  href: (cell?: string) => string;
  region: string | null;
  regionHref: (cell?: string) => string;
} {
  const keep = new URLSearchParams();
  for (const k of KEPT_PARAMS) {
    const v = url?.searchParams.get(k);
    if (v != null) keep.set(k, v);
  }
  // The region keeps the same shape rule as the area, at a coarser size only.
  const rawRegion = String(url?.searchParams.get(REGION_PARAM));
  const region =
    H3_CELL_SHAPE.test(rawRegion) &&
    isValidCell(rawRegion) &&
    getResolution(rawRegion) >= REGION_MIN_RES &&
    getResolution(rawRegion) <= REGION_MAX_RES
      ? rawRegion.toLowerCase()
      : null;
  // The search, without the region: the way back to every region.
  const search = new URLSearchParams(keep);
  // An area opened from a region goes back to that region.
  if (region) keep.set(REGION_PARAM, region);
  // No parameter reads as "null" or "undefined", which the shape below refuses.
  const raw = String(url?.searchParams.get(AREA_PARAM));
  // A cell is exactly 15 hex digits. h3-js reads the string as a number, so it
  // also takes `00<cell>` (any number of zeros): that would zoom on a string no
  // event row holds and echo it into every link. Shape first, then H3.
  const cell =
    H3_CELL_SHAPE.test(raw) && isValidCell(raw) && getResolution(raw) === CORRIDOR_RES
      ? raw.toLowerCase()
      : null;
  const href = (c?: string) => {
    const q = new URLSearchParams(keep);
    if (c) q.set(AREA_PARAM, c);
    const s = q.toString();
    return s ? `${base}?${s}` : base;
  };
  const regionHref = (c?: string) => {
    const q = new URLSearchParams(search);
    if (c) q.set(REGION_PARAM, c);
    const s = q.toString();
    return s ? `${base}?${s}` : base;
  };
  return { cell, href, region, regionHref };
}

/**
 * Zoomed in on an area with no upcoming event: say so, and the way back.
 * The zoom path reads only `zoom.events`, never the items argument.
 */
function renderEmptyZoom(
  zoom: { cell: string; backHref: string },
  now: Date,
  lang: Lang
): RenderedLandingArea {
  const map = renderAttendeeMap(null, {
    now: now.getTime(),
    lang,
    // Stryker disable next-line ArrayDeclaration: equivalent mutant. It puts a string in this list; renderZoom keeps only events in the forward window, which a string never is, so the area still has none and says so.
    zoom: { cell: zoom.cell, backHref: zoom.backHref, events: [] },
  });
  return {
    html: `<div class="area" data-testid="area">${map.html}</div>`,
    categories: [],
    windowCount: 0,
    defaultView: 'map',
    leadsWithMap: true,
    mapCells: [],
  };
}

// ── main ─────────────────────────────────────────────────────────────────────

/**
 * Render the landing area.
 *
 * Accepts the same shape the DataProvider list emits post-`enrichWithPhase`
 * (so the landing area and `GET /api/v2/events` describe the same events), plus
 * `event_type_id` / `lat` / `lon` / `location` for tagging.
 *
 * @param opts.now  injectable clock for deterministic window tests.
 */
export function renderLandingArea(
  items: readonly LandingAreaItem[] | null | undefined,
  opts?: {
    now?: number;
    latched?: ReadonlySet<string>;
    areaLatched?: boolean;
    /** OSE-1522: event id → the consented sponsor's title, shown by the event title. */
    sponsorTitles?: ReadonlyMap<string, string>;
    /** The page's language (OSE-1762). */
    lang?: Lang;
    /** Event type id → its category (lib/event-type-catalog categoryByTypeId). */
    typeCategories?: ReadonlyMap<string, TypeCategory>;
    /** The street map under the hexagons, drawn for `mapCells` of a first pass. */
    streets?: StreetLayer | null;
    /** Each hexagon links here to open its area zoomed in (owner, 2026-11-09). */
    zoomHref?: (cell: string) => string;
    /** Zoomed in on one res-7 area: only its events, the map shows their dots. */
    zoom?: { cell: string; backHref: string };
    /** Each region (nearby areas grouped) links here to show only its areas. */
    regionHref?: (cell: string) => string;
    /** Showing one region: only its events, and the way back to every region. */
    region?: RegionView;
    /** Zoomed in: each event's direct links and share code, for its panel card. */
    placeLinks?: ReadonlyMap<string, PlaceLinks>;
    /** Zoomed in: the site's origin, for the link a Share button carries. */
    origin?: string | null;
    /**
     * The map's own address, /map (owner, 2026-11-11 and 2026-11-17): the page
     * opens on the map view. Only the view that is open changes. What the map
     * draws is decided as on the landing, by the same count and the same latch.
     */
    mapFirst?: boolean;
  }
): RenderedLandingArea {
  const lang = opts?.lang ?? DEFAULT_LANG;
  // An empty list falls through to `live.length === 0` below.
  if (!Array.isArray(items)) return renderEmptyLandingArea(lang);

  const now = new Date(opts?.now ?? Date.now());

  // Forward-looking: wrapped events belong on /events + the event page, not on
  // the "what's coming together" surface. phase is authoritative: `upcoming`
  // leaves out every post_event. Upcoming first, soonest first, undated last
  // (OSE-1520), as on /events. Zoomed in on an area: only that area's events.
  const zoom = opts?.zoom;
  const region = zoom ? undefined : opts?.region;
  const regionRes = region ? getResolution(region.cell) : 0;
  const inRegion = (e: LandingAreaItem) => {
    const c = str(e.h3_res7);
    // h3-js getResolution answers -1 for any invalid cell, so no isValidCell here.
    return getResolution(c) === CORRIDOR_RES && cellToParent(c, regionRes) === region!.cell;
  };
  const live = orderUpcomingFirst(
    zoom
      ? items.filter((e) => str(e.h3_res7) === zoom.cell)
      : region
        ? items.filter(inRegion)
        : items
  ).upcoming;
  if (live.length === 0)
    return zoom ? renderEmptyZoom(zoom, now, lang) : renderEmptyLandingArea(lang);

  const categoryMap = new Map<string, { code: string; label: string; order: number }>(); // by slug
  const modalities = new Set<string>();
  // The formats listed (owner 2026-11-28): one-time, weekly, league, workshop, class.
  const formats = new Set<EventFormat>();
  // How many listed events are over before dark (owner, 2026-11-18).
  let daylightCount = 0;
  let windowCount = 0;
  // Each card's filter classes, so a zoomed map's dots can carry the same ones.
  const classesOf = new Map<LandingAreaItem, string[]>();
  // Windows that hold at least one listed event. The rest get a message.
  const filledWindows = new Set<string>();

  // The same card /events renders (OSE-1520): date, venue, state-aware button,
  // and the consented sponsor by the title (OSE-1522). The tags the CSS-only
  // filters hang on ride along as extra classes.
  const cards = live
    .map((e) => {
      const windows = windowClasses(e, now);
      if (windows.includes(`when-${DEFAULT_WINDOW}`)) windowCount += 1;
      for (const w of windows) filledWindows.add(w);

      const category = categoryOf(e, lang, opts?.typeCategories);
      categoryMap.set(category.slug, {
        code: category.code,
        label: category.label,
        order: category.order,
      });
      const modality = modalityOf(e);
      modalities.add(modality);
      const format = eventFormatOf(e.event_format);
      formats.add(format);
      const classes = [
        ...windows,
        category.slug,
        'product-ose',
        `modality-${modality}`,
        eventFormatClass(format),
      ];
      // Home before dark: in person and over before sunset where it is held.
      const sun = modality === 'inperson' ? sunPlace(e) : null;
      if (sun && endsBeforeDark(e, ...sun)) {
        classes.push(DAYLIGHT_CLASS);
        daylightCount += 1;
      }
      classesOf.set(e, classes);

      return renderEventCard(
        { ...e, venue: str(e.venue) || str(e.location) },
        {
          variant: 'landing',
          extraClasses: classes,
          sponsorTitle: opts?.sponsorTitles?.get(str(e.id)),
          venueFallback: modality === 'online' ? msg(lang, 'area.online') : '',
          lang,
        }
      );
    })
    .join('');

  // Catalog order (the picker's display_order), so the row reads the way the
  // Create Event picker does; "Other" last.
  const categories = [...categoryMap.entries()]
    .sort(([, a], [, b]) => a.order - b.order || a.label.localeCompare(b.label))
    .map(([slug, { code, label }]) => ({ slug, code, label }));

  // Once the area has been recorded at LIST_MAX (nightly, lib/corridor-latch) it
  // keeps leading with the map while it has anything to show.
  const areaLatched = opts?.areaLatched === true && windowCount > 0;
  // A zoom was asked for with a tap: it opens on the map.
  const leadsWithMap =
    windowCount >= LIST_MAX || areaLatched || zoom !== undefined || region !== undefined;
  const defaultView: 'list' | 'map' = leadsWithMap || opts?.mapFirst === true ? 'map' : 'list';

  // The map is drawn from the same `live` set as the cards, at corridor (res-7)
  // precision only, and gated on how many events it would actually show.
  // Fed through the public event projection (the allowlist behind
  // GET /api/v2/events), so a location-precision policy (OSE-1245) that narrows
  // what the public sees narrows the map with it.
  const map = renderAttendeeMap(
    live.map((e) => toPublicEvent(e as Record<string, unknown>)),
    {
      now: now.getTime(),
      latched: opts?.latched,
      area: { count: windowCount, min: LIST_MAX, latched: areaLatched },
      sponsorTitles: opts?.sponsorTitles,
      lang,
      streets: opts?.streets,
      zoomHref: opts?.zoomHref,
      regionHref: opts?.regionHref,
      region,
      placeLinks: opts?.placeLinks,
      origin: opts?.origin,
      // The pills narrow the hexagons as they narrow the cards (grade, 2026-11-17).
      filterClasses: new Map(live.map((e) => [str(e.id), classesOf.get(e)!])),
      // Zoomed in: each event's place and filter classes, for its dot. The
      // place is the event's res-9 cell (blockOf), beside the projection rather
      // than through it: the public answer stays at res 7 and carries no point
      // (OSE-2197), and this page draws a block centre, never a cell id or a
      // coordinate (owner, 2026-11-09).
      zoom: zoom && {
        cell: zoom.cell,
        backHref: zoom.backHref,
        events: live.map((e) => ({
          ...toPublicEvent(e as Record<string, unknown>),
          h3_res9: blockOf(e),
          place_kind: e.place_kind,
          classes: classesOf.get(e)!, // set for every card above
        })),
      },
    }
  );
  const mapHtml = map.html;

  const html = buildAreaMarkup({
    cards,
    categories,
    defaultView,
    mapHtml,
    mapFilterSignatures: [...new Set(live.map((e) => classesOf.get(e)!.slice().sort().join('.')))],
    mixedModality: modalities.size > 1,
    // Offered only when it can change what is shown, in the five's own order.
    formats: formats.size > 1 ? EVENT_FORMATS.filter((f) => formats.has(f)) : [],
    // Offered only when it can change what is shown.
    mixedDaylight: daylightCount > 0 && daylightCount < live.length,
    emptyWindows: LANDING_WINDOWS.filter((w) => !filledWindows.has(`when-${w}`)),
    lang,
  });
  return {
    html,
    // The icon key stays inside the markup; callers see slug and name.
    categories: categories.map(({ slug, label }) => ({ slug, label })),
    windowCount,
    defaultView,
    leadsWithMap,
    mapCells: map.areas.map((a) => a.cell),
  };
}

// ── markup assembly ──────────────────────────────────────────────────────────
//
// All radios are emitted as siblings that PRECEDE `.toggles` and `.area`, so the
// `#id:checked ~ .toggles label` / `~ .area .event-card` rules resolve. The
// rules are emitted here, from the same lists that emit the radios (inline style
// elements; CSP allows style-src 'unsafe-inline'), so a pill can never exist
// without its selected look, its focus ring and its hide rule.
//
// The pills are the shared filter chips (`.disc-chip`, lib/event-list's
// stylesheet), the same control /events renders as links.

function radio(id: string, group: string, checked: boolean): string {
  return `<input type="radio" name="${group}" id="${id}" class="toggle-radio"${checked ? ' checked' : ''} />`;
}

function fmtId(format: EventFormat): string {
  return `fmt-${format.replace('_', '-')}`;
}

function pill(id: string, text: string): string {
  return `<label class="disc-chip" for="${id}">${text}</label>`;
}

/**
 * The selected chip look, plus a keyboard focus ring. The radios sit before
 * `.toggles`, not next to their labels, so `:focus-visible + label` can never
 * match; the ring is a general-sibling rule per radio id instead.
 */
function chipRules(id: string): string {
  const label = `.toggles label[for='${id}']`;
  return (
    `#${id}:checked ~ ${label}{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}` +
    `#${id}:checked ~ ${label}::before{content:'\\2713';margin-inline-end:.35rem}` +
    `#${id}:focus-visible ~ ${label}{outline:3px solid var(--accent);outline-offset:2px}`
  );
}

/**
 * The chosen look and the keyboard focus ring of an icon slider item whose radio
 * sits before the slider (lib/category-slider.ts). Tokens only; a tick before the
 * name says "chosen" without colour (WCAG 1.4.1).
 */
function sliderRules(id: string): string {
  const label = `.icon-slider label[for='${id}']`;
  return (
    `#${id}:checked ~ ${label}{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}` +
    `#${id}:checked ~ ${label} .icon-slider-icon{color:inherit}` +
    `#${id}:checked ~ ${label} .icon-slider-text::before{content:'\\2713\\00a0'}` +
    `#${id}:focus-visible ~ ${label}{outline:3px solid var(--accent);outline-offset:2px}`
  );
}

/**
 * The chosen look and the focus ring of a "Near me" chip. Its radio is the label's
 * immediate previous sibling, so the rules are adjacent-sibling ones; tokens only.
 */
function nearChipRules(id: string): string {
  return (
    `#${id}:checked + label{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}` +
    `#${id}:checked + label::before{content:'\\2713';margin-inline-end:.35rem}` +
    `#${id}:focus-visible + label{outline:3px solid var(--accent);outline-offset:2px}`
  );
}

/**
 * A filter pill's hide rule: the cards, and the zoomed map's dots and list rows
 * (`.amap-f`, lib/attendee-map), that lack the chosen class.
 */
function hide(id: string, cls: string): string {
  return `#${id}:checked ~ .area .event-card:not(.${cls}),#${id}:checked ~ .area .amap-f:not([data-amap-event-filters]):not(.${cls}){display:none}`;
}

function mapFilterRules({
  signatures,
  categories,
  formats,
  mixedModality,
  mixedDaylight,
}: {
  signatures: readonly string[];
  categories: { slug: string }[];
  formats: readonly EventFormat[];
  mixedModality: boolean;
  mixedDaylight: boolean;
}): string[] {
  const activeFilters = [
    ...LANDING_WINDOWS.map((w) => `win-${w}`),
    ...(categories.length > 1 ? categories.map((c) => c.slug) : []),
    ...(formats.length ? formats.map((f) => fmtId(f)) : []),
    ...(mixedModality ? ['mod-online', 'mod-inperson'] : []),
    ...(mixedDaylight ? ['day-light'] : []),
  ];
  const hide = activeFilters.map(
    (id) => `#${id}:checked ~ .area [data-amap-event-filters]{display:none}`
  );
  const allow = [...new Set(signatures)]
    .map((signature) => {
      const classes = new Set(signature.split('.'));
      const groups = [
        LANDING_WINDOWS.filter((w) => classes.has(`when-${w}`)).map((w) => `#win-${w}:checked`),
        ...(categories.length > 1
          ? [
              [
                '#type-all:checked',
                ...categories
                  .filter((category) => classes.has(category.slug))
                  .map((category) => `#${category.slug}:checked`),
              ],
            ]
          : []),
        ...(formats.length
          ? [
              [
                '#fmt-all:checked',
                ...formats
                  .filter((format) => classes.has(eventFormatClass(format)))
                  .map((format) => `#${fmtId(format)}:checked`),
              ],
            ]
          : []),
        ...(mixedModality
          ? [
              [
                '#mod-all:checked',
                ...(['online', 'inperson'] as const)
                  .filter((modality) => classes.has(`modality-${modality}`))
                  .map((modality) => `#mod-${modality}:checked`),
              ],
            ]
          : []),
        ...(mixedDaylight
          ? [['#day-all:checked', ...(classes.has(DAYLIGHT_CLASS) ? ['#day-light:checked'] : [])]]
          : []),
      ];
      if (groups[0]!.length === 0) return '';
      const selected = groups.map((group) => `:is(${group.join(',')})`).join(' ~ ');
      const escapedSignature = signature.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      return `${selected} ~ .area [data-amap-event-filters~="${escapedSignature}"]{display:revert}`;
    })
    .filter(Boolean);
  return [...hide, ...allow];
}

function buildAreaMarkup(args: {
  cards: string;
  categories: { slug: string; code: string; label: string }[];
  defaultView: 'list' | 'map';
  mapHtml: string;
  mapFilterSignatures: readonly string[];
  /** Both online and in-person events are listed, so the Where choice can differ. */
  mixedModality: boolean;
  /** The formats listed, when more than one is (owner 2026-11-28); else empty. */
  formats: readonly EventFormat[];
  /** Some listed events end before dark and some do not, so the choice can differ. */
  mixedDaylight: boolean;
  /** Windows with no listed event: each gets a message instead of a blank list. */
  emptyWindows: readonly LandingWindow[];
  lang: Lang;
}): string {
  const {
    cards,
    categories,
    defaultView,
    mapHtml,
    mapFilterSignatures,
    mixedModality,
    formats,
    mixedDaylight,
    emptyWindows,
    lang,
  } = args;
  const listChecked = defaultView === 'list';
  // A refinement is offered only when it can change what is shown.
  const showTypes = categories.length > 1;

  // ── radios (all groups, before .toggles / .area) ──
  const viewRadios =
    radio('view-list', 'view', listChecked) + radio('view-map', 'view', !listChecked);
  const winRadios = LANDING_WINDOWS.map((w) => radio(`win-${w}`, 'win', w === DEFAULT_WINDOW)).join(
    ''
  );
  const typeRadios = showTypes
    ? radio('type-all', 'type', true) + categories.map((c) => radio(c.slug, 'type', false)).join('')
    : '';
  const modRadios = mixedModality
    ? radio('mod-all', 'mod', true) +
      radio('mod-online', 'mod', false) +
      radio('mod-inperson', 'mod', false)
    : '';
  const fmtRadios = formats.length
    ? radio('fmt-all', 'fmt', true) + formats.map((f) => radio(fmtId(f), 'fmt', false)).join('')
    : '';
  const dayRadios = mixedDaylight
    ? radio('day-all', 'day', true) + radio('day-light', 'day', false)
    : '';

  // ── generated rules: selected look + focus ring + (for filters) the hide rule ──
  const rules: string[] = [];
  for (const id of ['view-list', 'view-map', FILTERS_TOGGLE_ID]) rules.push(chipRules(id));
  for (const d of [0, ...NEAR_MILES]) rules.push(nearChipRules(`near-${d}`));
  for (const w of LANDING_WINDOWS) {
    rules.push(chipRules(`win-${w}`) + hide(`win-${w}`, `when-${w}`));
  }
  // An empty window's message is written by the server and shown by the same
  // radio that hides the cards, so the choice still never leaves the device.
  if (emptyWindows.length) rules.push('.area-window-empty{display:none}');
  for (const w of emptyWindows) {
    rules.push(`#win-${w}:checked ~ .area .win-empty-${w}{display:block}`);
  }
  if (mixedModality) {
    rules.push(chipRules('mod-all'));
    rules.push(chipRules('mod-online') + hide('mod-online', 'modality-online'));
    rules.push(chipRules('mod-inperson') + hide('mod-inperson', 'modality-inperson'));
  }
  if (formats.length) {
    rules.push(chipRules('fmt-all'));
    for (const f of formats) rules.push(chipRules(fmtId(f)) + hide(fmtId(f), eventFormatClass(f)));
  }
  if (mixedDaylight) {
    rules.push(chipRules('day-all'));
    rules.push(chipRules('day-light') + hide('day-light', DAYLIGHT_CLASS));
  }
  rules.push(
    ...mapFilterRules({
      signatures: mapFilterSignatures,
      categories,
      formats,
      mixedModality,
      mixedDaylight,
    })
  );
  const winStyle = `<style data-testid="area-window-css">\n${rules.join('\n')}\n</style>`;
  // Category pills are dynamic, so their rules are too. A card (and a map dot)
  // carries the one class of its category, so a category's rule keeps every
  // type under it.
  const typeCss = [
    sliderRules('type-all'),
    ...categories.map((c) => sliderRules(c.slug) + hide(c.slug, c.slug)),
  ].join('\n');
  const typeStyle = showTypes ? `<style data-testid="area-type-css">\n${typeCss}\n</style>` : '';

  // ── toggle bar (labels) ──
  // View and When say what they are to assistive tech; Type and Where are the
  // refinements, so they carry a visible label (the old bar had four groups,
  // two of them unlabelled, such as "All / OSE / Hybrid").
  // The category choice is the icon slider (OSE-2207, owner 2026-11-22): always
  // on screen above the cards, never folded behind Filters, one picture per
  // category. Its items are the labels of the type radios above, so the radios
  // still do the filtering and nothing is stored.
  const typeSlider = showTypes
    ? renderIconSlider({
        label: msg(lang, 'area.kinds'),
        // Owner 2026-11-28 (event type buckets, D5): no visible heading, the
        // pictures say it; a screen reader still hears the name.
        showLabel: false,
        testid: 'toggle-type',
        prevLabel: msg(lang, 'slider.prev'),
        nextLabel: msg(lang, 'slider.next'),
        items: [
          {
            icon: 'ALL',
            text: msg(lang, 'area.allTypes'),
            forId: 'type-all',
            testid: 'type-item-all',
          },
          ...categories.map((c) => ({
            icon: c.code,
            text: c.label,
            forId: c.slug,
            testid: `type-item-${c.slug}`,
          })),
        ],
      })
    : '';
  const modPills = mixedModality
    ? `<fieldset class="disc-chips" data-testid="toggle-modality"><legend class="disc-label">${msg(lang, 'area.where')}</legend>${pill('mod-all', msg(lang, 'area.all'))}${pill('mod-online', msg(lang, 'area.online'))}${pill('mod-inperson', msg(lang, 'area.inPerson'))}</fieldset>`
    : '';
  const fmtPills = formats.length
    ? `<fieldset class="disc-chips" data-testid="toggle-format"><legend class="disc-label">${msg(lang, 'format.label')}</legend>${pill('fmt-all', msg(lang, 'area.all'))}${formats.map((f) => pill(fmtId(f), eventFormatLabel(f, lang))).join('')}</fieldset>`
    : '';
  const dayPills = mixedDaylight
    ? `<fieldset class="disc-chips" data-testid="toggle-daylight"><legend class="disc-label">${msg(lang, 'area.timeOfDay')}</legend>${pill('day-all', msg(lang, 'area.anyTime'))}${pill('day-light', msg(lang, 'area.beforeDark'))}</fieldset>`
    : '';

  // On a phone the window, type and Where groups fold behind one Filters chip,
  // so the map starts near the top (the grade of 2026-11-17; area-filters-style.ts).
  // The chip is a checkbox's label, beside List and Map; wider screens show the
  // groups and no chip.
  const toggles = `<div class="toggles" data-testid="area-toggles">
          <fieldset class="disc-chips" data-testid="toggle-view"><legend class="sr-only">${msg(lang, 'area.view')}</legend>${pill('view-list', msg(lang, 'area.list'))}${pill('view-map', msg(lang, 'area.map'))}</fieldset>
          ${filtersChip(msg(lang, 'area.filters'))}
        </div>
        <div class="toggles area-filters" data-testid="area-filters" data-tabs="${escapeHtml(msg(lang, 'area.tabs'))}" data-tabs-on="${escapeHtml(msg(lang, 'area.tabsOn'))}">
          ${tab('when', msg(lang, 'disc.when'), `<fieldset class="disc-chips" data-testid="toggle-window"><legend class="sr-only">${msg(lang, 'disc.when')}</legend>${LANDING_WINDOWS.map((w) => pill(`win-${w}`, discoveryChipLabel(w, lang))).join('')}</fieldset>`)}
          ${fmtPills ? tab('format', msg(lang, 'format.label'), fmtPills) : ''}
          ${modPills || dayPills ? tab('where', msg(lang, 'area.where'), `${modPills}${dayPills}`) : ''}
          ${nearPanel(lang)}
        </div>`;

  // OSE-1354: the map view never hides the cards. The map (lib/attendee-map) sits
  // ABOVE the same list, so every listed event stays one tap from its page.
  // The /events sentence and its link to a wider range (lib/event-discovery), one
  // per empty window, so the two pages cannot word the same dead end differently.
  const emptyMessages = emptyWindows
    .map(
      (w) =>
        `<p class="empty-state area-window-empty win-empty-${w}" data-testid="area-window-empty-${w}" role="status">${discoveryEmptyCopy({ when: w, q: '' }, lang)}</p>`
    )
    .join('');

  const area = `<div class="area" data-testid="area">
          <div class="view-map" data-testid="area-map">
            ${mapHtml}
          </div>
          <div class="view-list" id="${AREA_LIST_ID}" data-testid="area-list">${emptyMessages}${cards}
          </div>
          ${areaPager(lang)}
        </div>`;

  return `${viewRadios}${filtersToggle()}${winRadios}${typeRadios}${fmtRadios}${modRadios}${dayRadios}
        ${winStyle}${typeStyle}${AREA_FILTERS_STYLE}${AREA_TABS_STYLE}
        ${typeSlider}
        ${toggles}
        ${area}${AREA_TABS_SCRIPT}${showTypes ? ICON_SLIDER_SCRIPT : ''}`;
}

/**
 * One filter group as a tab panel (OSE-2156). Without the script it is a plain
 * block around the group's chips; the script (lib/area-tabs-script.ts) makes the
 * tab row from `data-tab-label` and gives the panel its tab roles.
 */
function tab(name: string, label: string, inner: string): string {
  return `<div class="area-tab" data-tab="${name}" data-tab-label="${escapeHtml(label)}">${inner}</div>`;
}

/**
 * The distances the "Near me" tab offers, in miles (the map's scale bar is in
 * miles too). Owner, 2026-11-19: "<2, 5, 10, 25, 50", no unit given; read as
 * "within N miles" (a US product), to be confirmed by the owner, and the label
 * says "in miles" so the unit is never a guess on the screen.
 */
export const NEAR_MILES = [2, 5, 10, 25, 50] as const;

/**
 * The "Near me" tab's panel: a distance list and the words the script says. It
 * is hidden and only the script shows it, and only where the page carries the map's
 * area centres and the browser can give a position. The choices are the shared
 * filter chips (`.disc-chip`, 44 px targets) on radios: "Any distance", then
 * "Within 2 mi" and so on. Each radio sits just before its label, so its chosen
 * look and focus ring are sibling rules (`nearChipRules`).
 */
function nearPanel(lang: Lang): string {
  const say = (key: Parameters<typeof msg>[1]) => escapeHtml(msg(lang, key));
  // The script fills the distance in; `%d` so the page holds no `{slot}` left unfilled.
  const sayD = (key: Parameters<typeof msg>[1]) => say(key).replace('{d}', '%d');
  const chip = (d: number, text: string) =>
    `<input type="radio" name="near" id="near-${d}" value="${d}" class="toggle-radio"${d === 0 ? ' checked' : ''} /><label class="disc-chip" for="near-${d}">${text}</label>`;
  const chips = [
    chip(0, say('area.nearAny')),
    ...NEAR_MILES.map((d) => chip(d, escapeHtml(fmt(lang, 'area.nearWithin', { d })))),
  ].join('');
  return `<div class="area-tab" data-tab="near" data-tab-label="${say('area.near')}" data-testid="near-panel" hidden data-locating="${say('area.nearLocating')}" data-off="${say('area.nearOff')}" data-shown="${sayD('area.nearShown')}" data-none="${sayD('area.nearNone')}" data-away="${sayD('area.nearAway')}">
            <fieldset id="near-radius" class="disc-chips near-chips" data-testid="near-radius"><legend class="disc-label">${say('area.nearLabel')}</legend>${chips}</fieldset>
            <p class="near-note" data-testid="near-privacy">${say('area.nearPrivacy')}</p>
            <p class="near-note" role="status" aria-live="polite" data-testid="near-status"></p>
          </div>`;
}

// ── injection ────────────────────────────────────────────────────────────────

/**
 * Place a rendered area into the landing shell. Marker-based and opt-in, like
 * injectEventList / injectLegalFooter: a template without the marker comes back
 * byte-identical.
 */
export function injectLandingArea(
  html: string,
  area: RenderedLandingArea,
  opts?: { mapFirst?: boolean }
): string {
  if (!html.includes(LANDING_AREA_MARKER)) return html;
  return injectMarker(
    orderLandingSections(html, { mapPage: opts?.mapFirst === true }),
    LANDING_AREA_MARKER,
    area.html
  );
}

const DOORS_START = '<!--OCR_DOORS_START-->';
const DOORS_END = '<!--OCR_DOORS_END-->';
const AFTER_AREA = '<!--OCR_AFTER_AREA-->';
const WHERE_START = '<!--OCR_WHERE_START-->';
const WHERE_END = '<!--OCR_WHERE_END-->';

/**
 * The search box ("Town or zip code") on /map follows the map (the grade of
 * 2026-11-17: on a phone the map started about two screens down). It moves to
 * just after the area, ahead of anything the doors rule puts there. Anywhere
 * else, and in a template without the markers, only the markers go.
 */
function placeWhere(html: string, afterArea: boolean): string {
  const a = html.indexOf(WHERE_START);
  const b = html.indexOf(WHERE_END);
  // Stryker disable next-line EqualityOperator: equivalent mutant. Two markers never share an index, so `b <= a` and `b < a` agree.
  if (a < 0 || b < a) return html;
  const where = html.slice(a + WHERE_START.length, b);
  const rest = html.slice(0, a) + html.slice(b + WHERE_END.length);
  const c = rest.indexOf(AFTER_AREA);
  if (!afterArea || c < 0) return html.slice(0, a) + where + html.slice(b + WHERE_END.length);
  return rest.slice(0, c) + where + rest.slice(c);
}

/**
 * Where the two create doors go (owner, 2026-11-21: "the Create event and Create
 * Sponsor button would get moved to the top of the screen"). On the landing they
 * stay where the template puts them, at the top under the heading, whatever the
 * count, the view or a search. On /map the map leads, so the search and then the
 * doors follow it. Markers are always removed; a template without them is
 * returned unchanged.
 */
export function orderLandingSections(page: string, opts?: { mapPage?: boolean }): string {
  const mapPage = opts?.mapPage === true;
  const html = placeWhere(page, mapPage);
  const a = html.indexOf(DOORS_START);
  const b = html.indexOf(DOORS_END);
  const c = html.indexOf(AFTER_AREA);
  if (a < 0) return html;
  // Two markers never share an index, so `<` and `<=` agree here: the two
  // `<=` mutants of this line are equivalent and survive (OSE-1824 floor).
  if (b < a || c < b) return html;
  const doors = html.slice(a + DOORS_START.length, b);
  const before = html.slice(0, a);
  const middle = html.slice(b + DOORS_END.length, c);
  const after = html.slice(c + AFTER_AREA.length);
  return mapPage ? before + middle + doors + after : before + doors + middle + after;
}
