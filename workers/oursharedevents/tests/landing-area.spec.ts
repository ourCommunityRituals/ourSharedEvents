/**
 * OSE-1312 slice 2 — landing area renderer.
 *
 * Node-clean: imports the pure renderer and asserts its string output. No DOM,
 * no cloudflare:test, no D1 — runs in the node vitest project (registered in
 * vitest.node-specs.mjs).
 *
 * The area is the CSS-only filter mechanism, so these tests pin the exact tags a
 * card carries (window / type / product / modality) and the default-view rule —
 * the tags ARE the behaviour, and a browser can prove nothing the string can't.
 */

import { describe, it, expect } from 'vitest';
import {
  renderLandingArea,
  renderEmptyLandingArea,
  injectLandingArea,
  orderLandingSections,
  LANDING_AREA_MARKER,
  DEFAULT_WINDOW,
  LIST_MAX,
  type LandingAreaItem,
} from '../src/lib/landing-area';
import { buildEventTypeCatalog, categoryByTypeId } from '../src/lib/event-type-catalog';

// A fixed clock so window math is deterministic.
const NOW = Date.parse('2026-09-13T00:00:00.000Z');
const inDays = (n: number) => new Date(NOW + n * 86_400_000).toISOString();

function ev(overrides: Partial<LandingAreaItem> = {}): LandingAreaItem {
  return {
    id: 'e1',
    name: 'Neighborhood Thing',
    startDateISO: inDays(3),
    phase: 'pre_event',
    venue: 'The Corner Bar',
    lat: 41.9,
    lon: -87.6,
    template_id: 'bar_night',
    ...overrides,
  };
}

const render = (items: LandingAreaItem[]) => renderLandingArea(items, { now: NOW });

// OSE-1362 changed these deliberately: the landing's private 7/30/90-day windows
// (`within-*`, ms-since-now) were replaced by the SHARED /events `when` windows
// (`when-week|month|next-90`, event-local calendar day, lib/event-discovery), so a
// label means the same window on every surface. Same intent, shared definition.
// Assert on the card's class attribute: the window <style> names every class.
const cardClass = (html: string) => html.match(/class="(event-card[^"]*)"/)?.[1] ?? '';

describe('OSE-1312 | window tagging', () => {
  it('tags each shared `when` window the event falls in', () => {
    // NOW = Sep 13 00:00Z = Sep 12 in the home zone.
    const soon = cardClass(render([ev({ id: 's', startDateISO: inDays(3) })]).html);
    expect(soon).toContain('when-week');
    expect(soon).toContain('when-month');
    expect(soon).toContain('when-next-90');

    const mid = cardClass(render([ev({ id: 'm', startDateISO: inDays(20) })]).html);
    expect(mid).not.toContain('when-week');
    expect(mid).not.toContain('when-month'); // Oct 3 is next month
    expect(mid).toContain('when-next-90');

    const far = cardClass(render([ev({ id: 'f', startDateISO: inDays(60) })]).html);
    expect(far).not.toContain('when-week');
    expect(far).toContain('when-next-90');
  });

  it('a live event (phase event) sits in every window', () => {
    const cls = cardClass(
      render([ev({ id: 'live', phase: 'event', startDateISO: inDays(-1) })]).html
    );
    expect(cls).toContain('when-week');
    expect(cls).toContain('when-month');
    expect(cls).toContain('when-next-90');
  });

  it('an event >90 days out carries no window class (hidden until in range)', () => {
    const html = render([ev({ id: 'x', startDateISO: inDays(120) })]).html;
    // still a card, but with no when-* tag
    expect(html).toContain('data-testid="area-card"');
    expect(cardClass(html)).not.toContain('when-');
  });

  it('wrapped (post_event) events are excluded from the area', () => {
    const html = render([ev({ id: 'w', phase: 'post_event' })]).html;
    expect(html).toContain('area-empty'); // nothing forward-looking to show
    expect(html).not.toContain('data-testid="area-card"');
  });
});

// Owner 2026-11-09: "Event Types should be Categories. When clicked you get all
// the event types under this category". The catalog is built by the same pure
// grouping the Create Event picker uses; the rows are a slice of 0024/0076.
// @born-red landing-category-chips | method: the chip named and slugged by the raw
//   type id; the row sorted by label instead of catalog order; the catalog's own
//   "Other" bucket kept as a category (English name on a Spanish page); template_id
//   allowed to decide — each turned a test red | date: 2026-11-09
const CATALOG = categoryByTypeId(
  buildEventTypeCatalog(
    [
      { category_code: 'REC', display_name: 'Sports & Recreation', display_order: 10 },
      { category_code: 'ART', display_name: 'Arts, Culture & Live Music', display_order: 50 },
      { category_code: 'BIZ', display_name: 'Business & Networking', display_order: 80 },
    ],
    [
      {
        id: 'etr-art-music',
        uec_code: 'ART-MUSIC-001',
        name: 'Live Music Event',
        description: null,
        category_code: 'ART',
      },
      {
        id: 'etr-art-gallery',
        uec_code: 'ART-GALLERY-001',
        name: 'Art Show & Gallery Opening',
        description: null,
        category_code: 'ART',
      },
      {
        id: 'etr-biz-mixer',
        uec_code: 'BIZ-MIXER-001',
        name: 'Business Mixer',
        description: null,
        category_code: 'BIZ',
      },
      {
        id: 'etr-rec-bocce',
        uec_code: 'REC-BOCCE-001',
        name: 'Bocce',
        description: null,
        category_code: 'REC',
      },
      // A seed mistake: a cluster with no category row. The catalog puts it in "Other".
      {
        id: 'etr-zzz-orphan',
        uec_code: 'ZZZ-ORPHAN-001',
        name: 'Orphan',
        description: null,
        category_code: 'ZZZ',
      },
    ]
  )
);
const renderCats = (items: LandingAreaItem[]) =>
  renderLandingArea(items, { now: NOW, typeCategories: CATALOG });
const typeCss = (html: string) =>
  html.match(/<style data-testid="area-type-css">([\s\S]*?)<\/style>/)?.[1] ?? '';
const typeChips = (html: string) =>
  [
    ...(
      html.match(/data-testid="toggle-type">([\s\S]*?)<div class="icon-slider-nav"/)?.[1] ?? ''
    ).matchAll(
      /<label class="icon-slider-item" for="([^"]+)"[^>]*><svg[\s\S]*?<\/svg><span class="icon-slider-text">([^<]*)<\/span><\/label>/g
    ),
  ].map((m) => [m[1], m[2]]);

describe('the Type row is the event-type categories (owner 2026-11-09)', () => {
  it('one chip per category present, with its catalog name, All types first', () => {
    const out = renderCats([
      ev({ id: 'a', event_type_id: 'etr-art-music' }),
      ev({ id: 'b', event_type_id: 'etr-art-gallery' }),
      ev({ id: 'c', event_type_id: 'etr-biz-mixer' }),
    ]);
    expect(out.categories).toEqual([
      { slug: 'cat-art', label: 'Arts, Culture & Live Music' },
      { slug: 'cat-biz', label: 'Business & Networking' },
    ]);
    expect(typeChips(out.html)).toEqual([
      ['type-all', 'All types'],
      ['cat-art', 'Arts, Culture &amp; Live Music'],
      ['cat-biz', 'Business &amp; Networking'],
    ]);
    expect(out.html).toContain('id="type-all" class="toggle-radio" checked');
    expect(out.html).not.toMatch(/Etr |Live Music Event<\/label>/);
  });

  it("a category's rule keeps every card of every type in it, and only those", () => {
    const html = renderCats([
      ev({ id: 'a', event_type_id: 'etr-art-music' }),
      ev({ id: 'b', event_type_id: 'etr-art-gallery' }),
      ev({ id: 'c', event_type_id: 'etr-biz-mixer' }),
    ]).html;
    const cls = (id: string) =>
      html
        .match(
          new RegExp(`<article class="([^"]*)" data-testid="area-card" data-event-id="${id}"`)
        )?.[1]
        ?.split(' ') ?? [];
    expect(typeCss(html)).toContain(
      '#cat-art:checked ~ .area .event-card:not(.cat-art),#cat-art:checked ~ .area .amap-f:not([data-amap-event-filters]):not(.cat-art){display:none}'
    );
    expect(typeCss(html)).toContain(
      '#cat-biz:checked ~ .area .event-card:not(.cat-biz),#cat-biz:checked ~ .area .amap-f:not([data-amap-event-filters]):not(.cat-biz){display:none}'
    );
    // Both Arts types carry .cat-art, so #cat-art hides neither; the mixer does not.
    expect(cls('a')).toContain('cat-art');
    expect(cls('b')).toContain('cat-art');
    expect(cls('c')).not.toContain('cat-art');
    expect(cls('c')).toContain('cat-biz');
    // One category per card: no type id leaks in as a class.
    for (const id of ['a', 'b', 'c']) {
      expect(cls(id).filter((k) => k.startsWith('cat-') || k.startsWith('type-'))).toHaveLength(1);
    }
  });

  it('a category with no listed event has no chip, and catalog order wins over the alphabet', () => {
    const out = renderCats([
      ev({ id: 'c', event_type_id: 'etr-biz-mixer' }),
      ev({ id: 'r', event_type_id: 'etr-rec-bocce' }),
    ]);
    // Sports (10) before Business (80), though "B" sorts first; no Arts chip.
    expect(out.categories.map((c) => c.slug)).toEqual(['cat-rec', 'cat-biz']);
    expect(out.html).not.toContain('cat-art');
  });

  it('no type, an unknown type and an orphan type are one "Other", always last', () => {
    const out = renderCats([
      ev({ id: 'o1', event_type_id: null }),
      ev({ id: 'o2', event_type_id: 'not-in-the-catalog' }),
      ev({ id: 'o3', event_type_id: 'etr-zzz-orphan' }),
      ev({ id: 'r', event_type_id: 'etr-rec-bocce' }),
    ]);
    expect(out.categories).toEqual([
      { slug: 'cat-rec', label: 'Sports & Recreation' },
      { slug: 'cat-other', label: 'Other' },
    ]);
  });

  it('"Other" speaks the page language', () => {
    const out = renderLandingArea(
      [ev({ id: 'o', event_type_id: null }), ev({ id: 'r', event_type_id: 'etr-rec-bocce' })],
      { now: NOW, typeCategories: CATALOG, lang: 'es' }
    );
    expect(out.categories.at(-1)).toEqual({ slug: 'cat-other', label: 'Otro' });
    // The catalog's own "Other" bucket (an orphan type) is ours too, not its English name.
    const orphan = renderLandingArea(
      [
        ev({ id: 'o', event_type_id: 'etr-zzz-orphan' }),
        ev({ id: 'r', event_type_id: 'etr-rec-bocce' }),
      ],
      { now: NOW, typeCategories: CATALOG, lang: 'es' }
    );
    expect(orphan.categories.at(-1)).toEqual({ slug: 'cat-other', label: 'Otro' });
  });

  it('template_id never decides the category; without a catalog every event is "Other" and the row is not offered', () => {
    const out = renderCats([ev({ id: 'a', template_id: 'bar_night', event_type_id: null })]);
    expect(out.categories).toEqual([{ slug: 'cat-other', label: 'Other' }]);
    const bare = renderLandingArea(
      [
        ev({ id: 'a', event_type_id: 'etr-art-music' }),
        ev({ id: 'b', event_type_id: 'etr-biz-mixer' }),
      ],
      { now: NOW }
    );
    expect(bare.categories).toEqual([{ slug: 'cat-other', label: 'Other' }]);
    expect(bare.html).not.toContain('data-testid="toggle-type"');
  });

  it('escapes a category name', () => {
    const hostile = new Map([
      ['etr-x', { code: 'XSS', name: '<img src=x onerror=alert(1)>', order: 0 }],
    ]);
    const html = renderLandingArea(
      [ev({ id: 'a', event_type_id: 'etr-x' }), ev({ id: 'b', event_type_id: null })],
      { now: NOW, typeCategories: hostile }
    ).html;
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');
  });
});

describe('OSE-1312 | modality derivation (no column — geo/location heuristic)', () => {
  it('in-person when geo present', () => {
    expect(render([ev({ lat: 41.9, lon: -87.6, venue: '' })]).html).toContain('modality-inperson');
  });
  it('in-person when a venue/location string is present', () => {
    expect(render([ev({ lat: null, lon: null, venue: 'Town Hall' })]).html).toContain(
      'modality-inperson'
    );
  });
  it('online when neither geo nor place is present', () => {
    const html = render([ev({ lat: null, lon: null, venue: '', location: '' })]).html;
    expect(html).toContain('modality-online');
    expect(html).not.toContain('modality-inperson');
  });
});

describe('OSE-1312 | product tagging (anon pole; hybrid inert)', () => {
  it('every OSE event is product-ose', () => {
    expect(render([ev()]).html).toContain('product-ose');
  });
  it('no Kind control (OSE-1520: its only possible answer was "all"), and no card carries product-hybrid', () => {
    const html = render([ev(), ev({ id: 'e2' })]).html;
    expect(html).not.toContain('data-testid="toggle-product"');
    expect(html).not.toContain('id="prod-hybrid"');
    expect(html).not.toContain(' product-hybrid'); // leading space = the card class, not the radio id
  });
});

describe('the landing threshold (LIST_MAX): doors lead below it, the map leads at it', () => {
  it('the threshold is 10', () => {
    expect(LIST_MAX).toBe(10);
  });

  it('below it: the doors lead (list view opens), and the map view is the note with the real count plus the example', () => {
    const items = Array.from({ length: LIST_MAX - 1 }, (_, i) => ev({ id: `e${i}` }));
    const out = render(items);
    expect(out.leadsWithMap).toBe(false);
    expect(out.defaultView).toBe('list');
    expect(out.html).toContain('id="view-list" class="toggle-radio" checked');
    expect(out.html).toContain(`once this area has ${LIST_MAX} events`);
    expect(out.html).toContain(`There are ${LIST_MAX - 1} so far`);
    expect(out.html).toContain('data-testid="amap-example"');
    expect(out.html).not.toContain('data-testid="amap-svg"');
    // The events themselves are still listed.
    expect(out.html.split('data-testid="area-card"').length - 1).toBe(LIST_MAX - 1);
  });

  it('below it but latched: the map still leads and the note is gone (no flapping)', () => {
    const items = Array.from({ length: 3 }, (_, i) => ev({ id: `e${i}` }));
    const out = renderLandingArea(items, { now: NOW, areaLatched: true });
    expect(out.windowCount).toBe(3);
    expect(out.leadsWithMap).toBe(true);
    expect(out.defaultView).toBe('map');
    expect(out.html).not.toContain('once this area has');
  });

  it('a latched area with nothing to show is the plain empty state, doors first', () => {
    const out = renderLandingArea([], { now: NOW, areaLatched: true });
    expect(out.leadsWithMap).toBe(false);
    expect(out).toEqual(renderEmptyLandingArea());
  });

  it('at it: the map leads — counted at the widest window', () => {
    const items = Array.from({ length: LIST_MAX }, (_, i) => ev({ id: `e${i}` }));
    const out = render(items);
    expect(out.windowCount).toBe(LIST_MAX);
    expect(out.leadsWithMap).toBe(true);
    expect(out.defaultView).toBe('map');
    expect(out.html).toContain('id="view-map" class="toggle-radio" checked');
    expect(out.html).not.toContain('once this area has');
  });

  // The map's own address, /map (OSE-1990): the page opens on the map view.
  // Only the open view changes. What the map draws, and `leadsWithMap`, follow
  // the same count and the same latch as on the landing.
  it('mapFirst below it: the map view opens, on the same note, and the rule is not passed', () => {
    const items = Array.from({ length: LIST_MAX - 1 }, (_, i) => ev({ id: `e${i}` }));
    const out = renderLandingArea(items, { now: NOW, mapFirst: true });
    expect(out.defaultView).toBe('map');
    expect(out.leadsWithMap).toBe(false);
    expect(out.html).toContain('id="view-map" class="toggle-radio" checked');
    expect(out.html).not.toContain('id="view-list" class="toggle-radio" checked');
    expect(out.html).toContain(`There are ${LIST_MAX - 1} so far`);
    expect(out.html).toContain('data-testid="amap-example"');
    expect(out.html).not.toContain('data-testid="amap-svg"');
    expect(out.mapCells).toEqual([]);
    expect(out.html.split('data-testid="area-card"').length - 1).toBe(LIST_MAX - 1);
  });

  it('mapFirst off, or not a plain true, leaves the list open below the rule', () => {
    const items = Array.from({ length: 3 }, (_, i) => ev({ id: `e${i}` }));
    for (const mapFirst of [false, undefined, 'yes' as unknown as boolean]) {
      const out = renderLandingArea(items, { now: NOW, mapFirst });
      expect(out.defaultView, String(mapFirst)).toBe('list');
      expect(out.html, String(mapFirst)).toContain('id="view-list" class="toggle-radio" checked');
    }
  });

  it('mapFirst at the rule changes nothing: the map already leads', () => {
    const items = Array.from({ length: LIST_MAX }, (_, i) => ev({ id: `e${i}` }));
    const plain = renderLandingArea(items, { now: NOW });
    expect(renderLandingArea(items, { now: NOW, mapFirst: true })).toEqual(plain);
    expect(renderLandingArea(items, { now: NOW, mapFirst: false })).toEqual(plain);
  });

  it('mapFirst with no events is the plain empty state', () => {
    expect(renderLandingArea([], { now: NOW, mapFirst: true })).toEqual(renderEmptyLandingArea());
  });

  it('events beyond the widest window do not count toward the crossover', () => {
    const near = Array.from({ length: 3 }, (_, i) => ev({ id: `n${i}`, startDateISO: inDays(5) }));
    const far = Array.from({ length: 20 }, (_, i) =>
      ev({ id: `f${i}`, startDateISO: inDays(200) })
    );
    const out = render([...near, ...far]);
    expect(out.windowCount).toBe(3);
    expect(out.leadsWithMap).toBe(false);
    expect(out.html).toContain('There are 3 so far');
  });
});

describe('OSE-1312 | window default is configured', () => {
  it('checks the DEFAULT_WINDOW radio', () => {
    const html = render([ev()]).html;
    expect(html).toContain(`id="win-${DEFAULT_WINDOW}" class="toggle-radio" checked`);
  });
});

describe('OSE-1312 | empty + injection', () => {
  it('empty input renders the empty state, no toggles', () => {
    const out = renderLandingArea([]);
    expect(out.html).toContain('area-empty');
    expect(out.html).not.toContain('area-toggles');
    expect(out).toEqual(renderEmptyLandingArea());
  });

  it('injectLandingArea replaces the marker; a template without it is untouched', () => {
    const area = render([ev()]);
    const shell = `<section><!--OCR_LANDING_AREA--></section>`;
    const out = injectLandingArea(shell, area);
    expect(out).not.toContain(LANDING_AREA_MARKER);
    expect(out).toContain('data-testid="area-card"');
    expect(injectLandingArea('<p>no marker</p>', area)).toBe('<p>no marker</p>');
  });

  it('escapes hostile event names', () => {
    const html = render([ev({ name: '<img src=x onerror=alert(1)>' })]).html;
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img');
  });
});

// A chosen window that holds no events used to leave a blank list: the filter is
// CSS-only, so it hid every card and said nothing. The server now writes one
// message per empty window (the /events copy, with its link to a wider range)
// and the same CSS that hides the cards shows the matching message.
describe('an empty time window says so and links to a wider range', () => {
  const message = (html: string, w: string) =>
    html.match(new RegExp(`<p[^>]*data-testid="area-window-empty-${w}"[^>]*>(.*?)</p>`, 's'))?.[0];

  // NOW = Sat Sep 12 in the home zone. An event 20 days out is inside the next
  // 90 days and outside both this weekend and the next 7 days.
  const midOnly = () => render([ev({ id: 'm', startDateISO: inDays(20) })]).html;

  it('writes the /events message for a window with no events', () => {
    const p = message(midOnly(), 'weekend');
    expect(p, 'weekend message').toBeDefined();
    expect(p).toContain('Nothing this weekend yet.');
    expect(p).toContain('href="/events?when=week"');
    expect(p).toContain('Try the next 7 days');
  });

  it('writes none for a window that has events', () => {
    const html = midOnly();
    expect(message(html, 'next-90')).toBeUndefined();
  });

  it('the widest window, when empty, links to everything', () => {
    // 120 days out: listed on the page, outside every landing window.
    const p = message(render([ev({ id: 'far', startDateISO: inDays(120) })]).html, 'next-90');
    expect(p, 'next-90 message').toBeDefined();
    expect(p).toContain('Nothing in the next 90 days yet.');
    expect(p).toContain('href="/events"');
  });

  it('a message is hidden until its own window is chosen', () => {
    const html = midOnly();
    const css = html.match(/<style data-testid="area-window-css">([\s\S]*?)<\/style>/)?.[1] ?? '';
    expect(css).toContain('.area-window-empty{display:none}');
    expect(css).toContain('#win-weekend:checked ~ .area .win-empty-weekend{display:block}');
    // No rule can show the weekend message under another window.
    expect(css).not.toMatch(/#win-(week|month|next-90):checked ~ \.area \.win-empty-weekend/);
  });

  it('the message sits in the list, so it shows in the list view and under the map', () => {
    const html = midOnly();
    const list = html.slice(html.indexOf('data-testid="area-list"'));
    expect(list).toContain('data-testid="area-window-empty-weekend"');
  });
});

// OSE-1824 widened Stryker to the whole of this file (stryker.conf.mjs); these
// pin the older behaviour its first run found untested: modality from geo and
// place, the venue fallback, ids that are not strings, the post-event cut, the
// latch with nothing in the window, a call with no options, and the section order.
// @born-red landing-area-mutation-kills | method: Stryker — each case below killed
//   a mutant that survived the first run on 2026-11-09 (see the PR) | date: 2026-11-09
describe('OSE-1824 | what the mutation run found untested', () => {
  const card = (html: string, id: string) => {
    const at = html.indexOf(`data-event-id="${id}"`);
    return at < 0 ? '' : html.slice(at, html.indexOf('</article>', at));
  };
  const venue = (html: string, id: string) =>
    card(html, id).match(/data-testid="public-event-venue">([^<]*)</)?.[1] ?? null;
  const bare = { lat: null, lon: null, venue: null, location: null };

  it('no place at all is online, and the card says "Online"', () => {
    const html = render([ev({ id: 'o', ...bare })]).html;
    expect(cardClass(html)).toContain('modality-online');
    expect(venue(html, 'o')).toBe('Online');
  });

  it.each([
    ['NaN coordinates', { lat: Number.NaN, lon: Number.NaN }],
    ['only a latitude', { lat: 41.9 }],
    ['coordinates as text', { lat: '41.9', lon: '-87.6' }],
    ['a blank venue', { venue: '   ' }],
    ['a blank location', { location: '   ' }],
  ])('%s is not a place: online', (_, o) => {
    const html = render([ev({ id: 'x', ...bare, ...o })]).html;
    expect(cardClass(html)).toContain('modality-online');
  });

  it('a location alone is in person, and the card shows it as the venue', () => {
    const html = render([ev({ id: 'l', ...bare, location: 'Town Hall' })]).html;
    expect(cardClass(html)).toContain('modality-inperson');
    expect(venue(html, 'l')).toBe('Town Hall');
  });

  it('coordinates alone are in person, with no venue line (never "Online")', () => {
    const html = render([ev({ id: 'g', ...bare, lat: 41.9, lon: -87.6 })]).html;
    expect(cardClass(html)).toContain('modality-inperson');
    expect(venue(html, 'g')).toBeNull();
  });

  it('a numeric id finds its sponsor by the same text key', () => {
    const html = renderLandingArea([ev({ id: 42 })], {
      now: NOW,
      sponsorTitles: new Map([['42', 'Pizza Co']]),
    }).html;
    expect(card(html, '42')).toContain('data-testid="public-event-sponsor"');
    expect(card(html, '42')).toContain('Pizza Co');
  });

  it('a wrapped (post-event) event is not listed; only wrapped events is the empty area', () => {
    const mixed = render([ev({ id: 'done', phase: 'post_event' }), ev({ id: 'next' })]).html;
    expect(mixed).not.toContain('data-event-id="done"');
    expect(mixed).toContain('data-event-id="next"');
    const onlyDone = render([ev({ id: 'done', phase: 'post_event' })]);
    expect(onlyDone.html).toContain('data-testid="area-empty"');
    expect(onlyDone.windowCount).toBe(0);
  });

  it('a list that is not an array is the empty area, never a throw', () => {
    const out = renderLandingArea(null as unknown as LandingAreaItem[], { now: NOW });
    expect(out.html).toContain('data-testid="area-empty"');
    expect(renderEmptyLandingArea()).toMatchObject({ defaultView: 'list', leadsWithMap: false });
  });

  it('renders with no options at all', () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const out = renderLandingArea([ev({ id: 'n', startDateISO: soon })]);
    expect(out.html).toContain('data-event-id="n"');
    expect(out.categories).toEqual([{ slug: 'cat-other', label: 'Other' }]);
  });

  it('a latched area with nothing in the window still opens on the list', () => {
    const out = renderLandingArea([ev({ id: 'far', startDateISO: inDays(120) })], {
      now: NOW,
      areaLatched: true,
    });
    expect(out.windowCount).toBe(0);
    expect(out.leadsWithMap).toBe(false);
    expect(out.defaultView).toBe('list');
  });

  it('several empty windows each get their own message, side by side', () => {
    const html = render([ev({ id: 'm', startDateISO: inDays(60) })]).html;
    expect(html).toMatch(
      /<\/p><p class="empty-state area-window-empty win-empty-week" data-testid="area-window-empty-week"/
    );
  });
});

describe('OSE-1824 | the landing sections keep their order rules', () => {
  const S = '<!--OCR_DOORS_START-->';
  const E = '<!--OCR_DOORS_END-->';
  const A = '<!--OCR_AFTER_AREA-->';

  it('doors at the very start of the page move under the map on /map, and stay first on the landing', () => {
    expect(orderLandingSections(`${S}D${E}M${A}T`, { mapPage: true })).toBe('MDT');
    expect(orderLandingSections(`${S}D${E}M${A}T`)).toBe('DMT');
  });

  it.each([
    ['no doors start', `x${E}M${A}T`],
    ['doors end before start', `x${E}D${S}M${A}T`],
    ['after-area before doors end', `x${S}D${A}M${E}T`],
  ])('%s: the page comes back unchanged', (_, html) => {
    expect(orderLandingSections(html, { mapPage: true })).toBe(html);
  });

  it('a page without the area marker is not reordered either', () => {
    const page = `${S}D${E}M${A}T`;
    expect(injectLandingArea(page, render([ev()]))).toBe(page);
  });
});

// The attendee-map grade of 2026-11-17 (thread "Improve the attendee map").
// BORN RED (2026-11-17): each block was run against main's landing-area.ts and
// attendee-map.ts and failed; then against this change, green.
describe('the attendee-map grade: phone filters, the search on /map, filters on the hexagons', () => {
  const CELL_A = '872664544ffffff';
  const CELL_B = '87266456dffffff';
  /** Twelve events over two areas, online ones among them, so every row shows. */
  const twelve = (): LandingAreaItem[] =>
    Array.from({ length: 12 }, (_, i) =>
      i < 10
        ? ev({
            id: `p${i}`,
            h3_res7: i % 2 ? CELL_B : CELL_A,
            startDateISO: inDays(i < 5 ? 3 : 40),
          })
        : ev({ id: `o${i}`, venue: '', lat: undefined, lon: undefined, startDateISO: inDays(3) })
    );

  it('the window, type and Where rows sit in one fold, opened by a Filters chip beside List and Map', () => {
    const html = render(twelve()).html;
    const head = html.indexOf('data-testid="area-toggles"');
    const fold = html.indexOf('data-testid="area-filters"');
    expect(head).toBeGreaterThan(-1);
    expect(fold).toBeGreaterThan(head);
    // List, Map and the Filters chip come before the fold; the rows inside it.
    expect(html.indexOf('data-testid="area-filters-btn"')).toBeGreaterThan(head);
    expect(html.indexOf('data-testid="area-filters-btn"')).toBeLessThan(fold);
    expect(html.indexOf('data-testid="toggle-window"')).toBeGreaterThan(fold);
    expect(html.indexOf('data-testid="toggle-modality"')).toBeGreaterThan(fold);
    expect(html).toMatch(
      '<div class="toggles area-filters" data-testid="area-filters" data-tabs="Filter events" data-tabs-on="filter on">'
    );
    // The chip labels a checkbox that sits with the radios, before both rows,
    // so the fold's rule (~) reaches it and nothing is stored.
    const box = html.indexOf('<input type="checkbox" id="filters-open" class="toggle-radio" />');
    expect(box).toBeGreaterThan(-1);
    expect(box).toBeLessThan(head);
    expect(html).toContain(
      '<div class="disc-chips area-filters-btn"><label class="disc-chip" for="filters-open"'
    );
    expect(html).toContain('#filters-open:not(:checked)~.area-filters{display:none}');
    expect(html).toContain('.area-filters-btn,#filters-open{display:none}');
    // A control whose label is off screen takes no focus (WCAG 2.4.7, 4.1.2;
    // the map's accessibility audit of 2026-11-18): the checkbox comes right
    // after the view radios and before every folded radio, and while it is not
    // checked those radios are not displayed; the view radios stay before it.
    // The type radios stay out of it: their labels are the always-visible icon
    // slider (OSE-2207).
    expect(html).toContain('#filters-open:not(:checked)~.toggle-radio:not([name=type]),');
    const firstWin = html.indexOf('id="win-');
    expect(box).toBeLessThan(firstWin);
    expect(html.indexOf('id="view-map"')).toBeLessThan(box);
    expect(html.indexOf('id="mod-all"')).toBeGreaterThan(box);
  });

  it('on /map the search follows the map; on the landing it stays first; the markers go', () => {
    const page = [
      '<h1>x</h1><!--OCR_WHERE_START--><section class="where">W</section><!--OCR_WHERE_END-->',
      '<!--OCR_DOORS_START-->DOORSX<!--OCR_DOORS_END-->',
      `<section>${LANDING_AREA_MARKER}</section><!--OCR_AFTER_AREA-->T`,
    ].join('');
    const area = render(twelve());
    const atMap = injectLandingArea(page, area, { mapFirst: true });
    const atLanding = injectLandingArea(page, area);
    for (const out of [atMap, atLanding]) {
      expect(out).not.toContain('OCR_WHERE_');
      expect(out.match(/class="where"/g)?.length).toBe(1);
    }
    const order = (out: string, ...ids: string[]) => ids.map((s) => out.indexOf(s));
    // /map, twelve events: the map, then the search, then the doors.
    const [mapAt, whereAt, doorsAt] = order(atMap, 'data-testid="area"', 'class="where"', 'DOORSX');
    expect(mapAt).toBeLessThan(whereAt);
    expect(whereAt).toBeLessThan(doorsAt);
    // The landing: the search first, as before.
    expect(atLanding.indexOf('class="where"')).toBeLessThan(
      atLanding.indexOf('data-testid="area"')
    );
  });

  it('the search moves only when both its markers and the end of the area are there', () => {
    const W = '<!--OCR_WHERE_START-->W<!--OCR_WHERE_END-->';
    // No area end to move it to: it stays, and its markers go.
    expect(orderLandingSections(`a${W}bc`, { mapPage: true })).toBe('aWbc');
    // At the very start of the page, too.
    expect(orderLandingSections(`${W}b`)).toBe('Wb');
    // The area's end first in the page: the search still goes just before it.
    expect(orderLandingSections(`<!--OCR_AFTER_AREA-->q${W}`, { mapPage: true })).toBe(
      'W<!--OCR_AFTER_AREA-->q'
    );
    expect(orderLandingSections(`a${W}b`)).toBe('aWb');
    // One marker alone, or the two the wrong way round: the page is left as it is.
    expect(
      orderLandingSections('a<!--OCR_WHERE_START-->W<!--OCR_AFTER_AREA-->', { mapPage: true })
    ).toBe('a<!--OCR_WHERE_START-->W<!--OCR_AFTER_AREA-->');
    const back = 'a<!--OCR_WHERE_END-->W<!--OCR_WHERE_START-->b<!--OCR_AFTER_AREA-->';
    expect(orderLandingSections(back, { mapPage: true })).toBe(back);
    // Both, and the area's end: the search goes just before it.
    expect(orderLandingSections(`a${W}b<!--OCR_AFTER_AREA-->c`, { mapPage: true })).toBe(
      'abW<!--OCR_AFTER_AREA-->c'
    );
  });

  it("each hexagon, legend row and event link carries its events' filter classes", () => {
    const html = render(twelve()).html;
    const hex = (cell: string) =>
      html.match(
        new RegExp(
          `<g class="([^"]*)" data-amap-event-filters="[^"]*" data-testid="amap-area" data-cell="${cell}"`
        )
      )?.[1] ?? '';
    // Area A holds events in this week and in the next 90 days, all in person.
    expect(hex(CELL_A).split(' ')).toEqual(
      expect.arrayContaining(['amap-f', 'when-week', 'when-next-90', 'modality-inperson'])
    );
    expect(hex(CELL_A)).not.toContain('modality-online');
    // Event links retain the per-event class rule; aggregate areas use signatures below.
    expect(html).toContain(
      '#mod-online:checked ~ .area .event-card:not(.modality-online),#mod-online:checked ~ .area .amap-f:not([data-amap-event-filters]):not(.modality-online){display:none}'
    );
    expect(html).toMatch(
      /<li value="\d+" class="amap-f [^"]*" data-amap-event-filters="[^"]*" data-testid="amap-legend-area">/
    );
    expect(html).toMatch(/<span class="amap-f [^"]*">(&middot; )?<a href="\/events\/p\d"/);
    expect(html).toMatch(
      /:is\(#win-week:checked,#win-month:checked[^)]*\) ~ :is\(#mod-all:checked,#mod-online:checked\) ~ \.area \[data-amap-event-filters~="[^"]*modality-online[^"]*when-week"\]\{display:revert\}/
    );
    expect(html).toContain('The filters above narrow the map and the list.');
  });

  it('keeps area and disclosure visibility tied to one event matching every selected filter', () => {
    const items = [
      ...Array.from({ length: 5 }, (_, i) =>
        ev({
          id: `online-${i}`,
          venue: '',
          lat: undefined,
          lon: undefined,
          h3_res7: CELL_A,
          startDateISO: inDays(3),
        })
      ),
      ...Array.from({ length: 5 }, (_, i) =>
        ev({
          id: `inperson-${i}`,
          h3_res7: CELL_A,
          startDateISO: inDays(20),
        })
      ),
    ];
    const html = render(items).html;
    expect(html).toMatch(/data-amap-event-filters="[^"]*modality-online[^"]*when-week/);
    expect(html).toMatch(/data-amap-event-filters="[^"]*modality-inperson[^"]*when-next-90/);
    expect(html).toContain('#win-week:checked ~ .area [data-amap-event-filters]{display:none}');
    expect(html).toContain('#mod-inperson:checked ~ .area [data-amap-event-filters]{display:none}');
    expect(html).not.toContain(
      ':is(#win-week:checked) ~ :is(#mod-all:checked,#mod-inperson:checked)'
    );
    expect(html).toMatch(
      /<details class="deeper-dive [^"]*" data-amap-event-filters="[^"]*modality-inperson[^"]*when-next-90/
    );
  });

  it('under the gate the map note points to the list, which carries the id it names', () => {
    const html = render([ev({ id: 'a', h3_res7: CELL_A })]).html;
    expect(html).toContain(
      'href="#area-list" data-testid="area-map-thin-list">See the list of events</a>'
    );
    expect(html).toContain('<div class="view-list" id="area-list" data-testid="area-list">');
  });
});

// @born-red home before dark filter | method: the class push removed from lib/landing-area.ts, this file run (2 red), restored | date: 2026-11-18
describe('home before dark (owner, 2026-11-18, for attendees aged 55 to 75)', () => {
  // NOW is 2026-09-13; Chicago's sunset on 2026-09-16 is about 23:58Z.
  const day = (hhmm: string, d = 16) => `2026-09-${d}T${hhmm}:00Z`;
  const afternoon = ev({ id: 'aft', startDateISO: day('18:00'), endDateISO: day('20:00') });
  const evening = ev({ id: 'eve', startDateISO: day('23:30'), endDateISO: day('02:00', 17) });
  const classOf = (html: string, id: string) =>
    html.match(
      new RegExp(`class="(event-card[^"]*)"[^>]*>(?:(?!</article>).)*?/events/${id}"`, 's')
    )?.[1] ?? '';

  it('an in-person event over before sunset carries `daylight`; an evening one does not', () => {
    const { html } = render([afternoon, evening]);
    expect(classOf(html, 'aft')).toContain('daylight');
    expect(classOf(html, 'eve')).not.toContain('daylight');
  });

  it('the choice is offered when it can change what is shown, with its hide rule', () => {
    const { html } = render([afternoon, evening]);
    expect(html).toContain('data-testid="toggle-daylight"');
    expect(html).toContain('<legend class="disc-label">Time of day</legend>');
    expect(html).toContain('>Home before dark</label>');
    expect(html).toMatch(
      /<input type="radio" name="day" id="day-all" class="toggle-radio" checked \/>/
    );
    expect(html).toContain(
      '#day-light:checked ~ .area .event-card:not(.daylight),#day-light:checked ~ .area .amap-f:not([data-amap-event-filters]):not(.daylight){display:none}'
    );
    expect(html).toContain('<input type="radio" name="day" id="day-light" class="toggle-radio" />');
    expect(html).toContain(
      "#day-all:checked ~ .toggles label[for='day-all']{background:var(--accent)"
    );
    expect(html).toContain(
      "#day-light:checked ~ .toggles label[for='day-light']{background:var(--accent)"
    );
    // It sits with the other filters, behind the phone's Filters chip.
    const filters = html.indexOf('data-testid="area-filters"');
    expect(html.indexOf('data-testid="toggle-daylight"')).toBeGreaterThan(filters);
  });

  it('not offered when every event, or none, is over before dark', () => {
    expect(render([afternoon]).html).not.toContain('toggle-daylight');
    expect(render([evening]).html).not.toContain('toggle-daylight');
    expect(render([afternoon]).html).not.toContain('id="day-light"');
  });

  it('never promises what the data cannot tell: online, a date with no time, no place', () => {
    const online = ev({
      id: 'onl',
      lat: undefined,
      lon: undefined,
      venue: '',
      startDateISO: day('18:00'),
    });
    const dateOnly = ev({ id: 'dat', startDateISO: '2026-09-16' });
    const { html } = render([afternoon, online, dateOnly]);
    expect(classOf(html, 'onl')).not.toContain('daylight');
    // An online event that names an area is still not "home before dark": nobody travels.
    const onlineArea = ev({
      id: 'ona',
      lat: undefined,
      lon: undefined,
      venue: '',
      h3_res7: '872664c1effffff',
      startDateISO: day('18:00'),
    });
    expect(classOf(render([onlineArea, afternoon, evening]).html, 'ona')).not.toContain('daylight');
    expect(classOf(html, 'dat')).not.toContain('daylight');
  });

  it('an event with no point is reckoned at the middle of its area', () => {
    const cell = '872664c1effffff'; // a res-7 cell on Chicago's South Side
    const byArea = ev({
      id: 'are',
      lat: undefined,
      lon: undefined,
      h3_res7: cell,
      startDateISO: day('18:00'),
    });
    expect(classOf(render([byArea, evening]).html, 'are')).toContain('daylight');
  });

  it('half a point is no point: the area is used, and a string that is no cell is no place', () => {
    const cell = '872664c1effffff';
    const latOnly = ev({ id: 'lat', lon: undefined, h3_res7: cell, startDateISO: day('18:00') });
    const lonOnly = ev({ id: 'lon', lat: undefined, h3_res7: cell, startDateISO: day('18:00') });
    const noCell = ev({
      id: 'bad',
      lat: undefined,
      lon: undefined,
      // Not a cell, though h3 would read it as a point in Chicago.
      h3_res7: '972664c1effffff',
      startDateISO: day('18:00'),
    });
    const { html } = render([latOnly, lonOnly, noCell, evening]);
    expect(classOf(html, 'lat')).toContain('daylight');
    expect(classOf(html, 'lon')).toContain('daylight');
    expect(classOf(html, 'bad')).not.toContain('daylight');
  });

  it('the Time of day row, word for word', () => {
    expect(render([afternoon, evening]).html).toContain(
      '<fieldset class="disc-chips" data-testid="toggle-daylight"><legend class="disc-label">Time of day</legend><label class="disc-chip" for="day-all">Any time</label><label class="disc-chip" for="day-light">Home before dark</label></fieldset>'
    );
  });

  it('in Spanish', () => {
    const { html } = renderLandingArea([afternoon, evening], { now: NOW, lang: 'es' });
    expect(html).toContain('>En casa antes del anochecer</label>');
  });
});
