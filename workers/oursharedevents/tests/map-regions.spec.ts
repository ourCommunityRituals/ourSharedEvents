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
import {
  cellToCenterChild,
  cellToChildren,
  cellToParent,
  getRes0Cells,
  getResolution,
  gridDisk,
  latLngToCell,
} from 'h3-js';
import {
  MAX_MAP_AREAS,
  REGION_MAX_RES,
  REGION_MIN_RES,
  groupAreas,
  groupForTaps,
  inRegion,
  renderAttendeeMap,
  type AttendeeMapItem,
} from '../src/lib/attendee-map';
import { landingZoom, renderLandingArea } from '../src/lib/landing-area';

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

  test('the list under the map still holds each region, never shown; each region is a link at every width', () => {
    const map = landing(WIDE);
    expect(count(map.html, 'amap-legend-area')).toBe(map.areas.length);
    // Owner, 2026-12-11: no list under the landing map. The regions are the way in.
    expect(count(map.html, 'amap-area-link')).toBe(map.areas.length);
    expect(map.html).not.toMatch(/class="amap-w[123]"/);
    expect(map.html).not.toMatch(/amap-q[123]/);
    expect(map.html).toMatch(/class="amap-legend amap-quiet"[^>]* inert>/);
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
    expect(map.html).toContain('data-testid="amap-region-back">Back to all areas</a>');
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

  test('a region is a valid H3 cell from res 1 to res 6', () => {
    expect(at(`?region=${cellAt(41.66, -87.68, 1)}`).region).not.toBeNull();
    expect(at(`?region=${cellAt(41.66, -87.68, 2)}`).region).not.toBeNull();
    expect(at(`?region=${r5}`).region).toBe(r5);
    expect(at(`?region=${cellAt(41.66, -87.68, 3)}`).region).not.toBeNull();
    expect(at(`?region=${cellAt(41.66, -87.68, 6)}`).region).not.toBeNull();
  });

  test.each([
    ['an area (res 7)', latLngToCell(41.66, -87.68, 7)],
    ['a block (res 9)', latLngToCell(41.66, -87.68, 9)],
    ['too coarse (res 0)', cellAt(41.66, -87.68, 0)],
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

/** Map areas for groupForTaps: one event in each cell, busiest first. */
const asAreas = (cells: string[]) =>
  cells.map((cell, i) => ({
    cell,
    n: i + 1,
    name: `Area ${i}`,
    events: [{ id: `evt_a${i}` }],
  })) as never as Parameters<typeof groupForTaps>[0];

/** 30 areas far apart around the world: each hexagon a speck, at every grouping. */
const GLOBE: string[] = Array.from({ length: 30 }, (_, i) =>
  latLngToCell(-50 + (i % 6) * 20, -170 + Math.floor(i / 6) * 60, 7)
);

describe('groupForTaps picks what can be tapped', () => {
  const disk = gridDisk(latLngToCell(41.66, -87.68, 7), 4); // 61 areas side by side

  test('areas each large enough for the narrowest phone are drawn as themselves', () => {
    const shown = groupForTaps(asAreas(disk.slice(0, 3)), 'en', regionHref);
    expect(shown).toHaveLength(3);
    expect(shown.every((a) => getResolution(a.cell) === 7)).toBe(true);
  });

  // Owner, 2026-12-11: a hexagon is a link at every width, so one that is 44 px
  // only on a wide screen is grouped into a region instead.
  test('60 areas side by side, 44 px only on a wide screen, are grouped', () => {
    const shown = groupForTaps(asAreas(disk.slice(0, MAX_MAP_AREAS)), 'en', regionHref);
    expect(shown.length).toBeLessThan(MAX_MAP_AREAS);
    expect(shown.every((a) => getResolution(a.cell) < 7)).toBe(true);
  });

  test('61 areas side by side, one over the limit, are grouped', () => {
    const shown = groupForTaps(asAreas(disk), 'en', regionHref);
    expect(shown.length).toBeLessThan(disk.length);
    // The finest grouping that can be tapped, not a coarser one.
    expect(shown.every((a) => getResolution(a.cell) === REGION_MAX_RES)).toBe(true);
  });

  test('a few areas too small to tap are grouped, to the coarsest region when nothing is large enough', () => {
    const shown = groupForTaps(asAreas(GLOBE), 'en', regionHref);
    expect(shown).toHaveLength(GLOBE.length);
    expect(shown.every((a) => getResolution(a.cell) === REGION_MIN_RES)).toBe(true);
  });

  test('exactly as many regions as the map holds, none large enough: those regions', () => {
    const sixty = Array.from({ length: MAX_MAP_AREAS }, (_, i) =>
      latLngToCell(-60 + (i % 10) * 13, -170 + Math.floor(i / 10) * 55, 7)
    );
    expect(new Set(sixty.map((c) => cellToParent(c, REGION_MIN_RES))).size).toBe(MAX_MAP_AREAS);
    const shown = groupForTaps(asAreas(sixty), 'en', regionHref);
    expect(shown).toHaveLength(MAX_MAP_AREAS);
    expect(shown.every((a) => getResolution(a.cell) === REGION_MIN_RES)).toBe(true);
  });

  test('two areas far apart stay two regions, never the areas themselves', () => {
    const two = [latLngToCell(41.66, -87.68, 7), latLngToCell(34.05, -118.24, 7)];
    const shown = groupForTaps(asAreas(two), 'en', regionHref);
    expect(shown).toHaveLength(2);
    expect(shown.every((a) => getResolution(a.cell) === REGION_MIN_RES)).toBe(true);
  });

  // Hyperlocal first (owner, 2026-12-08): a neighbourhood or town stays as its own
  // areas; only a national spread rolls up, and never loses an event.
  const events = (list: { events: unknown[] }[]) => list.reduce((s, a) => s + a.events.length, 0);

  test('a dense urban view keeps its areas as they are, and counts every event', () => {
    const metro = Array.from({ length: 45 }, (_, i) =>
      latLngToCell(41.6 + (i % 9) * 0.02, -87.8 + Math.floor(i / 9) * 0.03, 7)
    );
    const input = asAreas([...new Set(metro)]);
    const shown = groupForTaps(input, 'en', regionHref);
    expect(shown.length).toBeLessThanOrEqual(MAX_MAP_AREAS);
    expect(events(shown)).toBe(events(input));
    expect(shown.every((a) => getResolution(a.cell) >= REGION_MIN_RES)).toBe(true);
  });

  test('a sparse national spread, urban and rural, rolls up past res 3 and still counts every event', () => {
    const us: string[] = [];
    for (let lat = 26; lat <= 48; lat += 2) {
      for (let lon = -122; lon <= -70; lon += 3) us.push(latLngToCell(lat, lon, 7));
    }
    const input = asAreas([...new Set(us)]);
    expect(new Set(us.map((c) => cellToParent(c, REGION_MIN_RES))).size).toBeGreaterThan(
      MAX_MAP_AREAS
    );
    const shown = groupForTaps(input, 'en', regionHref);
    expect(shown.length).toBeLessThanOrEqual(MAX_MAP_AREAS);
    expect(shown.every((a) => getResolution(a.cell) < REGION_MIN_RES)).toBe(true);
    expect(events(shown)).toBe(events(input));
  });

  describe('past res 3, each roll-up is the finest that fits', () => {
    const res7 = (cell: string) => cellToCenterChild(cell, 7);

    test('60 regions at res 1, 61 at res 2: res 1, every event counted', () => {
      const res1 = getRes0Cells()
        .flatMap((c) => cellToChildren(c, 1))
        .slice(0, 60);
      const second = cellToChildren(res1[0]!, 2)
        .slice(0, 2)
        .map((c) => cellToCenterChild(c, 7));
      const areas = asAreas([...res1.map(res7).slice(1), ...second]);
      const shown = groupForTaps(areas, 'en', regionHref);
      expect(shown).toHaveLength(60);
      expect(shown.every((a) => getResolution(a.cell) === 1)).toBe(true);
      expect(events(shown)).toBe(60 - 1 + 2);
    });

    test('50 regions at res 2, over 60 at res 3: res 2, not res 1', () => {
      const res2 = getRes0Cells()
        .flatMap((c) => cellToChildren(c, 1))
        .flatMap((c) => cellToChildren(c, 2))
        .slice(0, 50);
      const cells = res2.flatMap((c) => cellToChildren(c, 3).slice(0, 2)).map(res7);
      expect(new Set(cells.map((c) => cellToParent(c, 3))).size).toBeGreaterThan(MAX_MAP_AREAS);
      const shown = groupForTaps(asAreas(cells), 'en', regionHref);
      expect(shown).toHaveLength(50);
      expect(shown.every((a) => getResolution(a.cell) === 2)).toBe(true);
      expect(events(shown)).toBe(cells.length);
    });

    test('70 regions at res 1 under fewer than 60 at res 0: no coarser than res 1, the busiest 60 areas', () => {
      const res1 = getRes0Cells()
        .slice(0, 12)
        .flatMap((c) => cellToChildren(c, 1))
        .slice(0, 70);
      expect(new Set(res1.map((c) => cellToParent(c, 0))).size).toBeLessThan(MAX_MAP_AREAS);
      const cells = res1.map(res7);
      const shown = groupForTaps(asAreas(cells), 'en', regionHref);
      expect(shown.map((a) => a.cell)).toEqual(cells.slice(0, MAX_MAP_AREAS));
    });
  });

  test('inside a region, groups only finer than the region', () => {
    const shown = groupForTaps(asAreas(GLOBE), 'en', regionHref, 4);
    expect(shown.every((a) => getResolution(a.cell) === 5)).toBe(true);
  });

  test('more areas than the map can hold, even grouped: the busiest areas, as before', () => {
    const many = Array.from({ length: 70 }, (_, i) =>
      latLngToCell(-60 + (i % 10) * 13, -170 + Math.floor(i / 10) * 50, 7)
    );
    const shown = groupForTaps(asAreas(many), 'en', regionHref);
    expect(shown.map((a) => a.cell)).toEqual(many.slice(0, MAX_MAP_AREAS));
  });

  // Owner, 2026-12-11: "I really am asking for this whole list to be removed".
  // This map used to show its list because nothing on it could be tapped; now
  // each hexagon is a link, and the list is in the page but never shown.
  test('a map nothing on which could be tapped now links every hexagon and hides its list', () => {
    const items = GLOBE.map((c, i) => ({ ...eventAt(100 + i, 0, 0), h3_res7: c }));
    const map = landing(items);
    expect(count(map.html, 'amap-area-link')).toBe(map.areas.length);
    expect(map.html).toMatch(/class="amap-legend amap-quiet"[^>]* inert>/);
  });

  // Staging, 30 Nov: 17 regions drawn, each a link only from 640 px wide, and
  // the list hidden, so a phone had nothing to tap. Then (7 Dec) the list showed
  // on the phone. Now (11 Dec) each hexagon is a link at every width instead.
  test('a map whose hexagons used to be links from a width is links at every width, with no list', () => {
    const disk60 = gridDisk(latLngToCell(41.66, -87.68, 7), 4).slice(0, MAX_MAP_AREAS);
    const items = disk60.map((c, i) => ({ ...eventAt(300 + i, 0, 0), h3_res7: c }));
    const html = landing(items).html;
    expect(html).not.toMatch(/class="amap-w[123]"/);
    expect(html).not.toMatch(/amap-n\d/);
    expect(count(html, 'amap-area-link')).toBeGreaterThan(0);
    // Owner, 2026-12-11 ("1 please to match" the 44 px rule): areas are grouped
    // into regions sooner, until every hexagon is 44 px on the narrowest phone.
    const map = landing(items);
    expect(map.areas.every((a) => getResolution(a.cell) < 7)).toBe(true);
    const unfiltered = renderAttendeeMap(map.areas.length ? items : [], {
      now: NOW,
      area: { count: items.length, min: 1 },
      zoomHref: areaHref,
      regionHref,
    }).html;
    expect(unfiltered).not.toMatch(/class="amap-w[123]"/);
    expect(count(unfiltered, 'amap-area-link')).toBeGreaterThan(0);
    expect(html).not.toMatch(/amap-q[123]/);
    expect(html).not.toContain('min-width:480px');
    expect(html).toMatch(/class="amap-legend amap-quiet"[^>]* inert>/);
    // Still in the page for the distance script and the card pager.
    expect(count(html, 'amap-legend-area')).toBeGreaterThan(0);
  });

  test('the same map without the landing filters keeps its list shown, at every width', () => {
    const disk60 = gridDisk(latLngToCell(41.66, -87.68, 7), 4).slice(0, MAX_MAP_AREAS);
    const items = disk60.map((c, i) => ({ ...eventAt(300 + i, 0, 0), h3_res7: c }));
    const withPills = landing(items).html;
    expect(withPills).toMatch(/class="amap-legend amap-quiet"[^>]* inert>/);
    const plain = renderAttendeeMap(items, {
      now: NOW,
      area: { count: items.length, min: 1 },
      zoomHref: areaHref,
      regionHref,
    }).html;
    expect(plain).toMatch(/class="amap-legend" data-testid="amap-legend">/);
    expect(plain).not.toMatch(/amap-q[123]|amap-quiet/);
  });

  test('a map that is not the landing never hides its list', () => {
    const map = renderAttendeeMap(NEAR, {
      now: NOW,
      area: { count: NEAR.length, min: 1 },
      zoomHref: areaHref,
      regionHref,
    });
    expect(count(map.html, 'amap-area-link')).toBe(4);
    expect(map.html).not.toContain('amap-quiet');
    expect(map.html).not.toMatch(/amap-q[123]/);
  });

  test('outside a region there is no way back to all regions', () => {
    expect(landing(NEAR).html).not.toContain('amap-region-back');
    expect(landing(WIDE).html).not.toContain('amap-region-back');
  });
});

describe('groupAreas orders regions busiest first', () => {
  test('the region with more events comes first and is numbered 1', () => {
    const a = latLngToCell(41.66, -87.68, 7);
    const far = latLngToCell(34.05, -118.24, 7);
    const b = [
      far,
      ...gridDisk(far, 1)
        .filter((c) => c !== far)
        .slice(0, 1),
    ];
    const groups = groupAreas(asAreas([a, ...b]), 4);
    expect(groups.map((g) => g.events.length)).toEqual([2, 1]);
    expect(groups.map((g) => g.n)).toEqual([1, 2]);
    expect(groups[0]!.cell).toBe(cellToParent(far, 4));
    expect(groups[0]!.name).toBe('Area 1');
  });

  test('regions with as many events go in cell order', () => {
    const one = latLngToCell(41.66, -87.68, 7);
    const two = latLngToCell(34.05, -118.24, 7);
    const parents = [cellToParent(one, 4), cellToParent(two, 4)];
    const sorted = [...parents].sort((x, y) => x.localeCompare(y));
    for (const order of [
      [one, two],
      [two, one],
    ]) {
      expect(groupAreas(asAreas(order), 4).map((g) => g.cell)).toEqual(sorted);
    }
  });
});

describe('the landing inside a region', () => {
  const inside = eventAt(200, 41.66, -87.68);
  const region = cellToParent(inside.h3_res7 as string, 5);
  const items = [
    { ...inside, name: 'Inside the region' },
    { ...eventAt(201, 34.05, -118.24), name: 'Far from the region' },
    { ...eventAt(202, 41.66, -87.68), name: 'Not a cell', h3_res7: 'junk' },
    {
      ...eventAt(203, 41.66, -87.68),
      name: 'A block, not an area',
      h3_res7: latLngToCell(41.66, -87.68, 9),
    },
  ];
  const render = (r?: string) =>
    renderLandingArea(items, {
      now: NOW,
      zoomHref: areaHref,
      regionHref,
      region: r ? { cell: r, backHref: '/' } : undefined,
    });

  test('lists only the events whose area is in the region', () => {
    const page = render(region);
    expect(page.html).toContain('Inside the region');
    expect(page.html).not.toContain('Far from the region');
    expect(page.html).not.toContain('Not a cell');
    expect(page.html).not.toContain('A block, not an area');
  });

  test('opens on the map, as a tap asked for it', () => {
    expect(render(region).leadsWithMap).toBe(true);
    expect(render().leadsWithMap).toBe(false);
  });
});
