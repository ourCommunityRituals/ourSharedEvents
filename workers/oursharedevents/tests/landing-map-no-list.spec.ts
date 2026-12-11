/**
 * The landing map has no numbered list under it (owner, 2026-12-11: "I really am
 * asking for this whole list to be removed. This is the purpose of the cards").
 * This replaces the 2026-12-07 rule that showed the list on a phone whose
 * hexagons were too small to tap.
 *
 * What stays: the list is still in the page, because the "Near me" distance and
 * the card pager read each area's row (lib/area-tabs-script.ts, lib/area-pager.ts),
 * but it is never shown and cannot take focus (`inert`), so no keyboard stop
 * makes it appear. What replaces it as the way in: every hexagon is a link
 * with a name ("Area 1, 3 events") at every width, and the map's own + and -
 * make a small hexagon larger.
 *
 * Node project: pure rendering.
 */
// @born-red landing map without its list | method: the same small-hexagon landing map rendered before the change (list shown below 480/640/760 px, hexagons plain at those widths, no `inert`), each assertion below seen failing | date: 2026-12-11
import { describe, expect, it } from 'vitest';
import { latLngToCell } from 'h3-js';
import { renderAttendeeMap, type AttendeeMapItem } from '../src/lib/attendee-map';
import { MAP_LIST_STYLE } from '../src/lib/map-list-style';
import { readFileSync } from 'node:fs';

const NOW = Date.parse('2026-09-13T00:00:00.000Z');
const inDays = (n: number) => new Date(NOW + n * 86_400_000).toISOString();
/** A distinct res-7 area per index, walking east: ten of them draw small hexagons. */
const cellAt = (i: number) => latLngToCell(41.7, -87.9 + i * 0.05, 7);

function items(n: number): AttendeeMapItem[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `e${i}`,
    name: `Event ${i}`,
    startDateISO: inDays(3 + i),
    phase: 'pre_event',
    h3_res7: cellAt(i),
  }));
}

function landing(n: number, zoom = true): string {
  const list = items(n);
  return renderAttendeeMap(list, {
    now: NOW,
    area: { count: 10, min: 10 },
    filterClasses: new Map(list.map((e) => [e.id, ['when-week']])),
    zoomHref: zoom ? (c) => `/?area=${c}` : undefined,
  }).html;
}

const legend = (html: string) => /<ol class="amap-legend[^"]*"[^>]*>/.exec(html)?.[0] ?? '';

describe.each([
  ['a few large hexagons', 3],
  ['ten small hexagons', 10],
])('the landing map with %s', (_name, n) => {
  it('keeps the list in the page, never shown and never focusable', () => {
    const html = landing(n);
    expect(legend(html)).toMatch(/class="amap-legend amap-quiet"/);
    expect(legend(html)).toContain(' inert');
    expect(html).toContain(MAP_LIST_STYLE);
    // The rows the distance and the card pager read are still there.
    expect(html.match(/data-testid="amap-legend-area"/g)).toHaveLength(n);
  });

  it('is not shown from any width: no wide-screen step is sent', () => {
    const html = landing(n);
    expect(html).not.toMatch(/amap-q[123]/);
    expect(html).not.toContain('min-width:480px');
  });

  it('draws every hexagon as one link at every width, not a link and a plain copy', () => {
    const html = landing(n);
    const hexagons = html.match(/data-testid="amap-area"/g) ?? [];
    const links = html.match(/<a href="\/\?area=[0-9a-f]{15}" data-testid="amap-area-link">/g);
    expect(links).toHaveLength(hexagons.length);
    expect(html).not.toMatch(/amap-n\d/);
    expect(html).not.toMatch(/class="amap-w\d"/);
  });

  it('names each hexagon link for a screen reader (its title: area, number of events)', () => {
    const html = landing(n);
    const names = [...html.matchAll(/data-testid="amap-area-link"><title>([^<]+)<\/title>/g)].map(
      (m) => m[1]
    );
    expect(names).toHaveLength(n);
    for (const name of names) expect(name).toMatch(/\d/);
  });
});

describe('the list is hidden without a zoom link too, and still shown elsewhere', () => {
  it('the landing without a zoom link hides it the same way', () => {
    expect(legend(landing(10, false))).toMatch(/class="amap-legend amap-quiet"/);
    expect(legend(landing(10, false))).toContain(' inert');
  });

  it('a map without the landing filters keeps its visible list', () => {
    const html = renderAttendeeMap(items(10), { now: NOW, area: { count: 10, min: 10 } }).html;
    expect(legend(html)).toBe('<ol class="amap-legend" data-testid="amap-legend">');
  });
});

describe('the code that showed the list on a phone is gone', () => {
  it('map-list-style.ts has no wide-screen rule left', () => {
    const src = readFileSync(new URL('../src/lib/map-list-style.ts', import.meta.url), 'utf8');
    expect(src).not.toContain('mapListWideStyle');
    expect(src).not.toContain('MAP_LIST_WIDE_CLASS');
  });
});
