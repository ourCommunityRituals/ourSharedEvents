/**
 * The landing map groups nearby areas into regions, so every shape on it can
 * be tapped (owner, 2026-11-30: "Please fix the map", "more easily useable and
 * clickable").
 *
 * Before this, staging held 96 areas from Rockford into Indiana. The landing
 * drew the busiest 60, each too small to be a link, and hid the list: there was
 * no way into an area at all (T4k, map-place-panel.spec.ts, went red).
 *
 * Now, when the areas cannot each be tapped, the landing draws the finest
 * grouping by H3 parent cell whose regions can be. A tap on a region shows only
 * its areas (`?region=`), grouped again when they still cannot be tapped.
 *
 * @born-red | method: ran against main's renderer — the wide map drew 60 areas
 * and no link, and `?region=` was ignored | date: 2026-11-30
 */
import { describe, expect, test } from 'vitest';
import { cellToParent, getResolution, latLngToCell } from 'h3-js';
import {
  MAX_MAP_AREAS,
  REGION_MAX_RES,
  REGION_MIN_RES,
  groupAreas,
  inRegion,
  renderAttendeeMap,
  type AttendeeMapItem,
} from '../src/lib/attendee-map';
import { landingZoom } from '../src/lib/landing-area';

const NOW = Date.parse('2026-12-01T12:00:00Z');

/**
 * A coarser cell at (lat, lon): the parent of its res-7 area, the way a region
 * is made (the geo gate allows latLngToCell at res 7 and 9 only).
 */
const cellAt = (lat: number, lon: number, res: number) =>
  cellToParent(latLngToCell(lat, lon, 7), res);

/** One event a week out in the res-7 area at (lat, lon). */
function eventAt(i: number, lat: number, lon: number): AttendeeMapItem {
  return {
    id: `evt_r${i}`,
    name: `Region test ${i}`,
    h3_res7: latLngToCell(lat, lon, 7),
    startDateISO: '2026-12-08',
    phase: 'pre_event',
  } as AttendeeMapItem;
}

/** 96 areas over a box about 200 km across, as staging held on 2026-11-29. */
const WIDE: AttendeeMapItem[] = [];
for (let r = 0; r < 8; r++)
  for (let c = 0; c < 12; c++) WIDE.push(eventAt(r * 12 + c, 41.2 + r * 0.22, -89.2 + c * 0.2));

/** Four areas side by side: few and large, drawn as themselves. */
const NEAR: AttendeeMapItem[] = [0, 1, 2, 3].map((i) => eventAt(i, 41.66, -87.68 + i * 0.03));

const areaHref = (c: string) => `/?area=${c}`;
const regionHref = (c: string) => `/?region=${c}`;
const filterClasses = (items: AttendeeMapItem[]) => new Map(items.map((e) => [e.id, []]));

function landing(items: AttendeeMapItem[], region?: string) {
  return renderAttendeeMap(items, {
    now: NOW,
    area: { count: items.length, min: 1 },
    zoomHref: areaHref,
    regionHref,
    filterClasses: filterClasses(items),
    region: region ? { cell: region, backHref: '/' } : undefined,
  });
}

const count = (html: string, testid: string) =>
  (html.match(new RegExp(`data-testid="${testid}"`, 'g')) ?? []).length;

describe('the landing groups areas it cannot draw large enough to tap', () => {
  test('96 areas far apart: fewer, larger regions, and every one is a link', () => {
    const map = landing(WIDE);
    expect(map.areas.length).toBeGreaterThan(1);
    expect(map.areas.length).toBeLessThan(WIDE.length);
    expect(map.areas.length).toBeLessThanOrEqual(MAX_MAP_AREAS);
    for (const a of map.areas) {
      expect(getResolution(a.cell)).toBeGreaterThanOrEqual(REGION_MIN_RES);
      expect(getResolution(a.cell)).toBeLessThanOrEqual(REGION_MAX_RES);
    }
    expect(count(map.html, 'amap-area')).toBe(map.areas.length);
    expect(count(map.html, 'amap-area-link')).toBe(map.areas.length);
    expect(map.html).toContain(`href="/?region=${map.areas[0]!.cell}"`);
    expect(map.html).not.toContain('href="/?area=');
    // The words say the areas are grouped and a tap opens a group, and no
    // longer that each hexagon is a few square kilometres.
    expect(map.html).toContain('neighborhoods near each other grouped together');
    expect(map.html).not.toContain('a few square kilometres');
  });

  test('no event is lost: the regions hold every area, none twice', () => {
    const map = landing(WIDE);
    const events = map.areas.flatMap((a) => a.events.map((e) => e.id));
    expect(events).toHaveLength(WIDE.length);
    expect(new Set(events).size).toBe(WIDE.length);
  });

  test('the list under the map links each region too, and stays in the page unseen', () => {
    const map = landing(WIDE);
    expect(count(map.html, 'amap-legend-area')).toBe(map.areas.length);
    expect(map.html).toContain('amap-legend amap-quiet');
  });

  test('a few areas close together are drawn as themselves, as before', () => {
    const map = landing(NEAR);
    expect(map.areas.map((a) => getResolution(a.cell))).toEqual([7, 7, 7, 7]);
    expect(count(map.html, 'amap-area-link')).toBe(4);
    expect(map.html).toContain('href="/?area=');
    expect(map.html).not.toContain('?region=');
  });

  test('without a region link, nothing is grouped (the /map page and the corridor map)', () => {
    const map = renderAttendeeMap(WIDE, {
      now: NOW,
      area: { count: WIDE.length, min: 5 },
      zoomHref: areaHref,
    });
    expect(map.areas.every((a) => getResolution(a.cell) === 7)).toBe(true);
    expect(map.areas.length).toBe(MAX_MAP_AREAS);
  });
});

describe('a tapped region shows only its areas', () => {
  test('each step down is a link, and it ends at an area that opens zoomed in', () => {
    const target = WIDE[40]!.h3_res7 as string;
    let region: string | undefined;
    for (let step = 0; step < 5; step++) {
      const map = landing(WIDE, region);
      expect(count(map.html, 'amap-area-link'), `step ${step}`).toBe(map.areas.length);
      if (map.areas.some((a) => a.cell === target)) {
        expect(map.html).toContain(`href="/?area=${target}"`);
        return;
      }
      const next = map.areas.find((a) => cellToParent(target, getResolution(a.cell)) === a.cell);
      expect(next, `step ${step}: a region holds the target`).toBeDefined();
      if (region) expect(getResolution(next!.cell)).toBeGreaterThan(getResolution(region));
      region = next!.cell;
    }
    throw new Error('never reached the area');
  });

  test('the region draws none of the areas outside it, and has the way back', () => {
    const top = landing(WIDE);
    const region = top.areas[0]!.cell;
    const map = landing(WIDE, region);
    const res = getResolution(region);
    for (const a of map.areas) {
      const firstEvent = WIDE.find((e) => e.id === a.events[0]!.id)!;
      expect(cellToParent(firstEvent.h3_res7 as string, res)).toBe(region);
    }
    expect(map.areas.reduce((n, a) => n + a.events.length, 0)).toBe(top.areas[0]!.events.length);
    expect(map.html).toContain('data-testid="amap-region-back"');
    expect(map.html).toContain(`data-region="${region}"`);
  });

  test('a region with no area in it says so, with the way back', () => {
    const empty = cellAt(10, 10, 5);
    const map = landing(WIDE, empty);
    expect(map.state).toBe('thin');
  });
});

describe('groupAreas and inRegion', () => {
  const areas = landing(NEAR).areas;
  test('grouping by a coarse parent makes one region of nearby areas', () => {
    const groups = groupAreas(areas, 4);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.events).toHaveLength(4);
    expect(groups[0]!.n).toBe(1);
  });
  test('inRegion keeps the areas whose parent is the region', () => {
    const parent = cellToParent(areas[0]!.cell, 5);
    expect(inRegion(areas, parent).every((a) => cellToParent(a.cell, 5) === parent)).toBe(true);
    expect(inRegion(areas, cellAt(10, 10, 5))).toEqual([]);
  });
});

describe('landingZoom reads `?region=`', () => {
  const at = (q: string) => landingZoom(new URL(`https://t.test/${q}`), '/');
  const r5 = cellAt(41.66, -87.68, 5);

  test('a region is a valid H3 cell from res 3 to res 6', () => {
    expect(at(`?region=${r5}`).region).toBe(r5);
    expect(at(`?region=${cellAt(41.66, -87.68, 3)}`).region).not.toBeNull();
    expect(at(`?region=${cellAt(41.66, -87.68, 6)}`).region).not.toBeNull();
  });

  test.each([
    ['an area (res 7)', latLngToCell(41.66, -87.68, 7)],
    ['a block (res 9)', latLngToCell(41.66, -87.68, 9)],
    ['too coarse (res 2)', cellAt(41.66, -87.68, 2)],
    ['junk', 'not-a-cell'],
    ['leading zeros', `00${r5}`],
    ['a coordinate', '41.66,-87.68'],
  ])('refuses %s', (_what, v) => {
    expect(at(`?region=${encodeURIComponent(v)}`).region).toBeNull();
  });

  test('an area opened inside a region keeps the region, so Back returns to it', () => {
    const z = at(`?zip=60406&region=${r5}`);
    expect(z.href('872664405ffffff')).toBe(`/?zip=60406&region=${r5}&area=872664405ffffff`);
    expect(z.href()).toBe(`/?zip=60406&region=${r5}`);
  });

  test('the way back from a region keeps the search and drops the region', () => {
    const z = at(`?zip=60406&region=${r5}&area=872664405ffffff`);
    expect(z.regionHref()).toBe('/?zip=60406');
    expect(z.regionHref(r5)).toBe(`/?zip=60406&region=${r5}`);
  });
});
