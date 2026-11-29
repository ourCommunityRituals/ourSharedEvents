/**
 * OSE-2249 and OSE-2251, the pure halves.
 *
 *   1. pickNextInSeries: the next LIVE date on a series, after this one and
 *      after now; never a draft, never this event, never a date-less event.
 *   2. renderSeriesLine: "Part of <name> · Next: <date>", the name escaped,
 *      nothing at all without a series.
 *   3. The admin create forms: "Weekly" shows a series choice, and the write
 *      that follows a create sends only what the series routes take.
 *
 * @born-red OSE-2249 / OSE-2251 | method: written before the helpers existed
 * (imports and openers missing, every test red); then planted one at a time:
 * `<=` for `<` on the after-key; the status check removed; the self check
 * removed; the name not escaped; Weekly ignored by the plan; a title sent with
 * the join | date: 2026-11-28
 */

import { describe, test, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import ADMIN_HTML_RAW from '../src/templates/admin.html';
import {
  pickNextInSeries,
  seriesDateKey,
  type PublicSeries,
  type SeriesDate,
} from '../src/lib/public-series';
import { renderSeriesLine } from '../src/handlers/pages';

const ADMIN_HTML = ADMIN_HTML_RAW.replace(/\r\n/g, '\n');
const NOW = '2026-12-01T18:00:00.000Z';

const d = (
  id: string,
  start_date: string | null,
  status = 'active',
  starts_at: string | null = null
): SeriesDate => ({
  id,
  status,
  start_date,
  starts_at,
});

describe('seriesDateKey', () => {
  test('a start time wins; a date alone lasts to the end of that day; no date is null', () => {
    expect(seriesDateKey({ start_date: '2026-12-05', starts_at: '2026-12-06T01:00:00.000Z' })).toBe(
      '2026-12-06T01:00:00.000Z'
    );
    expect(seriesDateKey({ start_date: '2026-12-05', starts_at: null })).toBe(
      '2026-12-05T23:59:59.999Z'
    );
    expect(seriesDateKey({ start_date: null, starts_at: null })).toBeNull();
    expect(seriesDateKey({ start_date: 'soon', starts_at: '' })).toBeNull();
  });
});

describe('pickNextInSeries', () => {
  const self = { id: 'me', start_date: '2026-12-03', starts_at: null };

  test('the soonest live date after this one', () => {
    const got = pickNextInSeries(
      [d('c', '2026-12-17'), d('b', '2026-12-10'), d('me', '2026-12-03')],
      self,
      NOW
    );
    expect(got).toEqual({ id: 'b', start_date: '2026-12-10', starts_at: null });
  });

  test('never a draft, an archived date, a date-less event or this event', () => {
    const got = pickNextInSeries(
      [
        d('draft', '2026-12-04', 'draft'),
        d('old', '2026-12-05', 'archived'),
        d('none', null),
        d('me', '2026-12-09'),
      ],
      self,
      NOW
    );
    expect(got).toBeNull();
  });

  test('session 3 never points back at session 2', () => {
    const later = { id: 's3', start_date: '2026-12-17', starts_at: null };
    expect(pickNextInSeries([d('s2', '2026-12-10'), d('s4', '2026-12-24')], later, NOW)?.id).toBe(
      's4'
    );
  });

  test('a past event points at the next date after now, not one already gone', () => {
    const past = { id: 'p', start_date: '2026-11-01', starts_at: null };
    expect(
      pickNextInSeries([d('gone', '2026-11-20'), d('soon', '2026-12-02')], past, NOW)?.id
    ).toBe('soon');
  });

  test('a date the same instant as this one is not "next"', () => {
    const timed = { id: 't', start_date: '2026-12-03', starts_at: '2026-12-04T01:00:00.000Z' };
    expect(
      pickNextInSeries([d('twin', '2026-12-03', 'active', '2026-12-04T01:00:00.000Z')], timed, NOW)
    ).toBeNull();
  });

  test('the end of a series has no next', () => {
    expect(pickNextInSeries([], self, NOW)).toBeNull();
  });
});

describe('renderSeriesLine', () => {
  const series = (over: Partial<PublicSeries> = {}): PublicSeries => ({
    id: 'srs',
    name: 'Thursday Trivia',
    cadence: 'weekly',
    day_of_week: 4,
    hour_of_day: 19,
    next: { id: 'evt-next', start_date: '2026-12-05', starts_at: null },
    ...over,
  });

  test('names the series and links the next date', () => {
    const html = renderSeriesLine(series(), 'event-series', 'en');
    expect(html).toContain('data-testid="event-series"');
    expect(html).toContain('Part of <strong>Thursday Trivia</strong>');
    expect(html).toContain('data-testid="event-series-next" href="/events/evt-next"');
    expect(html).toMatch(/Next: [^<]*Dec/);
  });

  test('the name is escaped', () => {
    const html = renderSeriesLine(
      series({ name: '<img src=x onerror=alert(1)>' }),
      'event-series',
      'en'
    );
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });

  test('no next date: the name alone; no series: nothing', () => {
    const html = renderSeriesLine(series({ next: null }), 'event-series', 'en');
    expect(html).toContain('Part of');
    expect(html).not.toContain('event-series-next');
    expect(renderSeriesLine(null, 'event-series', 'en')).toBe('');
  });

  test('another language gets its own words, and the link keeps its prefix', () => {
    const html = renderSeriesLine(series(), 'event-series', 'es');
    expect(html).toContain('Parte de');
    expect(html).toContain('href="/es/events/evt-next"');
  });

  test('no count and no person', () => {
    expect(renderSeriesLine(series(), 'event-series', 'en')).not.toMatch(
      /\d+ (people|attendees|scans)/i
    );
  });
});

/** One `window.<name> = ...;` definition from the dashboard script, as source. */
function sourceOf(opener: string): string {
  const start = ADMIN_HTML.indexOf(opener);
  expect(start, `admin.html must define ${opener}`).toBeGreaterThan(-1);
  const end = ADMIN_HTML.indexOf('\n      };\n', start) + '\n      };'.length;
  return ADMIN_HTML.slice(start, end);
}

function adminWindow(fetchImpl?: (url: string, init?: RequestInit) => Promise<unknown>) {
  const dom = new JSDOM(
    `<!doctype html><body>
    <select id="create-event-format"><option value="one_time">One-time</option><option value="weekly">Weekly</option></select>
    <div id="create-series-field" hidden>
      <select id="create-series-pick"><option value="new" selected>Start a new series</option><option value="">No series</option></select>
      <div id="create-series-name-field"><input id="create-series-name" /></div>
    </div></body>`,
    { runScripts: 'outside-only' }
  );
  const win = dom.window as unknown as Record<string, any>;
  win.fetch = fetchImpl ?? (async () => ({ ok: false, status: 503, json: async () => ({}) }));
  for (const opener of [
    'window.createSeriesPlan = function (f) {',
    'window.createSeriesValues = function (prefix) {',
    'window.createSeriesShow = function (prefix) {',
    'window.createSeriesPickChanged = function (prefix) {',
    'window.createSeriesLoad = async function (prefix) {',
    'window.createSeriesApply = async function (eventId, plan) {',
  ]) {
    dom.window.eval(sourceOf(opener));
  }
  return { win, doc: dom.window.document };
}

describe('the create forms: Weekly offers a series', () => {
  test('both forms carry the series choice, hidden until Weekly', () => {
    for (const prefix of ['create', 'wizard']) {
      expect(ADMIN_HTML).toContain(
        `id="${prefix}-series-field" data-testid="${prefix}-series-field" hidden`
      );
      expect(ADMIN_HTML).toMatch(
        new RegExp(
          `id="${prefix}-event-format"[^>]*data-change="event-format" data-prefix="${prefix}"`
        )
      );
    }
  });

  test('the plan: nothing unless Weekly with a pick', () => {
    const { win } = adminWindow();
    expect(win.createSeriesPlan({ format: 'one_time', pick: 'new', title: 'T' })).toBeNull();
    expect(win.createSeriesPlan({ format: 'weekly', pick: '', title: 'T' })).toBeNull();
  });

  test('joining sends the series id and nothing else', () => {
    const { win } = adminWindow();
    expect(
      win.createSeriesPlan({ format: 'weekly', pick: 'evtsrs_1', name: 'x', title: 'T' })
    ).toEqual({
      method: 'PUT',
      body: { series_id: 'evtsrs_1' },
    });
  });

  test('starting one: weekly on the date’s weekday and the hour, named after the event when blank', () => {
    const { win } = adminWindow();
    const plan = win.createSeriesPlan({
      format: 'weekly',
      pick: 'new',
      name: ' ',
      title: 'Thursday Trivia',
      date: '2026-12-03',
      time: '19:30',
    });
    expect(plan).toEqual({
      method: 'POST',
      body: { name: 'Thursday Trivia', cadence: 'weekly', day_of_week: 4, hour_of_day: 19 },
    });
  });

  test('starting one with no date or time: dates as announced, no day or hour sent', () => {
    const { win } = adminWindow();
    const plan = win.createSeriesPlan({
      format: 'weekly',
      pick: 'new',
      name: 'Open mic',
      title: 'T',
      date: '2026-12-03',
      time: '',
    });
    expect(plan).toEqual({ method: 'POST', body: { name: 'Open mic', cadence: 'as-announced' } });
  });

  test('Weekly shows the field, and the list fills from the brand’s series as text', async () => {
    const calls: string[] = [];
    const { win, doc } = adminWindow(async (url) => {
      calls.push(String(url));
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, series: [{ id: 'evtsrs_9', name: '<b>Quiz</b>' }] }),
      };
    });
    (doc.getElementById('create-event-format') as HTMLSelectElement).value = 'weekly';
    win.createSeriesShow('create');
    await new Promise((r) => setTimeout(r, 0));
    expect((doc.getElementById('create-series-field') as HTMLElement).hidden).toBe(false);
    expect(calls).toEqual(['/api/v2/admin/series']);
    const opt = doc.querySelector(
      '#create-series-pick option[value="evtsrs_9"]'
    ) as HTMLOptionElement;
    expect(opt.textContent).toBe('Join <b>Quiz</b>');
    expect(opt.querySelector('b')).toBeNull();
    (doc.getElementById('create-event-format') as HTMLSelectElement).value = 'one_time';
    win.createSeriesShow('create');
    expect((doc.getElementById('create-series-field') as HTMLElement).hidden).toBe(true);
    expect(win.createSeriesValues('create').pick).toBe('');
  });

  test('apply calls the event’s series route, and says plainly when it failed', async () => {
    const calls: Array<[string, string]> = [];
    const { win } = adminWindow(async (url, init) => {
      calls.push([String(url), String(init?.method)]);
      return {
        ok: false,
        status: 404,
        json: async () => ({ ok: false, code: 'SERIES_NOT_FOUND' }),
      };
    });
    const said = await win.createSeriesApply('evt_1', { method: 'PUT', body: { series_id: 'x' } });
    expect(calls).toEqual([['/api/v2/admin/events/evt_1/series', 'PUT']]);
    expect(said).toContain('The event is saved, but the series was not set');
    expect(await win.createSeriesApply('evt_1', null)).toBe('');
  });
});
