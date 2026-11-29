import { describe, expect, test } from 'vitest';
import { JSDOM } from 'jsdom';
import DISPLAY_HTML from '../src/templates/display.html';

// The TV's league board (OSE-528), run on the real template in jsdom with a
// stubbed server: the board renders next matches, latest scores, the round of
// the bracket being played and the champion; every label is escaped as text;
// the page checks the board every 30 seconds and repaints only on a new ETag;
// and nothing on the board is a count of people.

type Json = Record<string, unknown>;

const EVENT = {
  id: 'evt-1',
  name: 'Bocce Weekend',
  venue: 'Harbor Cabins',
  startDateISO: '2099-06-06',
};

const LATEST = '[data-testid="display-board-latest-row"] [data-testid="display-board-score"]';

const BOARD = {
  competitions: [
    {
      name: 'Harbor <b>Cup</b>',
      next: [
        {
          a: 'Rollers',
          b: 'Pallinos',
          court: 'Court 1',
          time: '10:00',
          score_a: null,
          score_b: null,
          bracket: null,
        },
      ],
      latest: [
        {
          a: '<img src=x onerror=alert(1)>',
          b: 'Kissers',
          court: 'Court 2',
          time: '09:00',
          score_a: 12,
          score_b: 7,
          bracket: null,
        },
      ],
      brackets: [
        {
          bracket: 'gold',
          rounds: 2,
          champion: null,
          games: [
            {
              round: 1,
              a: 'Rollers',
              b: 'Kissers',
              bye: false,
              through: 'Rollers',
              score_a: 12,
              score_b: 4,
            },
            {
              round: 1,
              a: 'Pallinos',
              b: 'Bocce Bros',
              bye: false,
              through: null,
              score_a: null,
              score_b: null,
            },
            {
              round: 2,
              a: 'Rollers',
              b: null,
              bye: false,
              through: null,
              score_a: null,
              score_b: null,
            },
          ],
        },
        { bracket: 'silver', rounds: 1, champion: 'Bocce Bros', games: [] },
      ],
    },
  ],
};

async function boot(boardBody: unknown = BOARD) {
  const dom = new JSDOM(DISPLAY_HTML, {
    url: 'https://stg.oursharedevents.com/display?panes=league',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window as unknown as Window & typeof globalThis & { eval: (s: string) => void };
  w.setTimeout = (() => 0) as unknown as typeof setTimeout;
  w.clearTimeout = (() => {}) as unknown as typeof clearTimeout;
  const intervals = new Map<number, Array<() => void>>();
  w.setInterval = ((f: () => void, ms: number) => {
    intervals.set(ms, [...(intervals.get(ms) ?? []), f]);
    return 0;
  }) as unknown as typeof setInterval;
  const server = { body: boardBody, etag: '"b1"', boardReads: 0, boardBodies: 0 };
  const res = (body: unknown, headers: Json = {}) =>
    ({
      ok: true,
      status: 200,
      headers: new w.Headers(headers as Record<string, string>),
      json: async () => body,
    }) as unknown as Response;
  w.fetch = (async (url: string) => {
    const u = String(url);
    if (u.includes('/league-board')) {
      server.boardReads++;
      return {
        ok: true,
        status: 200,
        headers: new w.Headers({ ETag: server.etag }),
        json: async () => {
          server.boardBodies++;
          return server.body;
        },
      } as unknown as Response;
    }
    if (u.includes('/display-config'))
      return res({ ok: true, panes: ['league'], dwell_seconds: 15, league: [] }, { ETag: '"c1"' });
    if (u.includes('/sponsor-bundle')) return res({ ok: true, bundle: { surface_sponsors: {} } });
    return res({ ok: true, items: [EVENT], sponsor_titles: {} });
  }) as typeof fetch;
  for (const el of new JSDOM(DISPLAY_HTML).window.document.querySelectorAll('script'))
    w.eval(el.textContent || '');
  const flush = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  await flush();
  const doc = w.document;
  const texts = (sel: string) =>
    [...doc.querySelectorAll(sel)].map((e) => (e.textContent || '').trim());
  const poll = async () => {
    for (const f of intervals.get(30 * 1000) ?? []) f();
    await flush();
  };
  return { doc, texts, server, poll, intervals };
}

describe('the TV league board', () => {
  test('shows next up, latest scores, the bracket round being played and a champion', async () => {
    const { doc, texts } = await boot();
    expect(doc.querySelector('[data-testid="display-pane-league"]')).not.toBeNull();
    expect(texts('[data-testid="display-board-name"]')).toEqual(['Harbor <b>Cup</b>']);
    expect(texts('[data-testid="display-board-next-row"]')[0]).toContain('Rollers vs Pallinos');
    expect(texts('[data-testid="display-board-next-row"]')[0]).toContain('10:00 · Court 1');
    expect(texts(LATEST)).toEqual(['12–7']);
    // Gold: round 1 still has a game to decide, so round 1 (the semi-finals) shows.
    const titles = texts('[data-testid="display-board-bracket"]');
    expect(titles).toContain('Gold bracket · Semi-finals');
    const rows = texts('[data-testid="display-board-bracket-row"]');
    expect(rows).toHaveLength(2);
    expect(rows.join(' | ')).toContain('Pallinos vs Bocce Bros');
    expect(rows.join(' | ')).toContain('12–4');
    expect(texts('[data-testid="display-board-champion"]')).toEqual(['Champion: Bocce Bros']);
  });

  test('every label is text: markup in a team or league name never becomes an element', async () => {
    const { doc } = await boot();
    const pane = doc.querySelector('[data-testid="display-pane-league"]')!;
    expect(pane.querySelector('img')).toBeNull();
    expect(pane.querySelector('b')).toBeNull();
    expect(pane.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  test('checks every 30 seconds; an unchanged ETag repaints nothing; a new one repaints', async () => {
    const { texts, server, poll, intervals } = await boot();
    expect(intervals.get(30 * 1000)?.length).toBe(1);
    const bodies = server.boardBodies;
    await poll();
    expect(server.boardReads).toBeGreaterThan(1);
    expect(server.boardBodies).toBe(bodies);
    server.body = {
      competitions: [
        { ...BOARD.competitions[0], latest: [{ ...BOARD.competitions[0].latest[0], score_a: 13 }] },
      ],
    };
    server.etag = '"b2"';
    await poll();
    expect(texts(LATEST)).toEqual(['13–7']);
  });

  test('no count of people: the only digits on the board are scores, times and courts', async () => {
    const { doc } = await boot();
    const pane = doc.querySelector('[data-testid="display-pane-league"]')!;
    const digits = (pane.textContent || '').match(/\d+/g) ?? [];
    // 10:00 and 09:00, Court 1 and 2, scores 12–7 and 12–4, and the "1" in a label's alert(1).
    expect(digits.sort()).toEqual(
      ['00', '00', '09', '1', '1', '10', '12', '12', '2', '4', '7'].sort()
    );
  });

  test('an empty board leaves no league pane, and a failed check keeps the last board', async () => {
    const empty = await boot({ competitions: [] });
    expect(empty.doc.querySelector('[data-testid="display-board"]')).toBeNull();
    const { server, poll, texts } = await boot();
    server.etag = '"b3"';
    server.body = { nope: true };
    await poll();
    expect(texts(LATEST)).toEqual(['12–7']);
  });
});
