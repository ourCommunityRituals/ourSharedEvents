/**
 * OSE-2252, the pure halves of "skip one date without ending the series".
 *
 *   1. pickNextInSeries never names a skipped date as "Next:".
 *   2. isRoutable and eventRoutableSql: a skipped date is off the list, the
 *      map and every route, and the two forms agree.
 *   3. The page line and the admin skip button.
 *
 * @born-red OSE-2252 | method: written before the helpers existed (imports
 * missing, every test red); then planted one at a time: the skipped check
 * removed from pickNextInSeries; the skipped_at clause removed from
 * eventRoutableSql; the skipped check removed from isRoutable | date: 2026-11-28
 */

import { describe, test, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import ADMIN_HTML_RAW from '../src/templates/admin.html';
import { pickNextInSeries, type SeriesDate } from '../src/lib/public-series';
import { eventRoutableSql, isRoutable } from '../src/domain/event-state';
import { renderSkippedLine } from '../src/handlers/pages';

const ADMIN_HTML = ADMIN_HTML_RAW.replace(/\r\n/g, '\n');
const NOW = '2026-12-01T18:00:00.000Z';

const d = (id: string, start_date: string, skipped_at: string | null = null): SeriesDate => ({
  id,
  status: 'active',
  start_date,
  starts_at: null,
  skipped_at,
});

describe('pickNextInSeries skips a skipped date', () => {
  const self = { id: 'me', start_date: '2026-12-03', starts_at: null };

  test('the skipped week is passed over for the one after', () => {
    const next = pickNextInSeries(
      [d('wk2', '2026-12-10', '2026-12-01T12:00:00.000Z'), d('wk3', '2026-12-17')],
      self,
      NOW
    );
    expect(next?.id).toBe('wk3');
  });

  test('every later date skipped: no next', () => {
    expect(
      pickNextInSeries([d('wk2', '2026-12-10', '2026-12-01T12:00:00.000Z')], self, NOW)
    ).toBeNull();
  });

  test('a date brought back (skipped_at null) is next again', () => {
    expect(pickNextInSeries([d('wk2', '2026-12-10', null)], self, NOW)?.id).toBe('wk2');
  });
});

describe('a skipped date is not routable', () => {
  const live = { status: 'active', is_published: 1, listed_from: null };

  test('isRoutable: skipped is false, even as a preview; not skipped is unchanged', () => {
    expect(isRoutable(live)).toBe(true);
    expect(isRoutable({ ...live, skipped_at: null })).toBe(true);
    expect(isRoutable({ ...live, skipped_at: '2026-12-01T12:00:00.000Z' })).toBe(false);
    expect(
      isRoutable({ ...live, skipped_at: '2026-12-01T12:00:00.000Z' }, { asPublished: true })
    ).toBe(false);
  });

  test('eventRoutableSql carries the same rule, with and without an alias', () => {
    expect(eventRoutableSql()).toMatch(/AND skipped_at IS NULL$/);
    expect(eventRoutableSql('e')).toMatch(/AND e\.skipped_at IS NULL$/);
  });
});

describe('renderSkippedLine', () => {
  test('a skipped date says so, in the page language', () => {
    const en = renderSkippedLine({ skipped_at: '2026-12-01T12:00:00.000Z' }, 'event-skipped', 'en');
    expect(en).toContain('data-testid="event-skipped"');
    expect(en).toContain('No session this week. The series goes on.');
    const es = renderSkippedLine({ skipped_at: '2026-12-01T12:00:00.000Z' }, 'event-skipped', 'es');
    expect(es).toContain('No hay sesión esta semana');
  });

  test('a date that goes ahead: nothing', () => {
    expect(renderSkippedLine({ skipped_at: null }, 'event-skipped', 'en')).toBe('');
    expect(renderSkippedLine({}, 'event-skipped', 'en')).toBe('');
  });
});

function sourceOf(opener: string): string {
  const start = ADMIN_HTML.indexOf(opener);
  expect(start, `admin.html must define ${opener}`).toBeGreaterThan(-1);
  const end = ADMIN_HTML.indexOf('\n      };\n', start) + '\n      };'.length;
  return ADMIN_HTML.slice(start, end);
}

describe('the admin skip button', () => {
  function win() {
    const dom = new JSDOM('<!doctype html><body><button id="b"></button></body>', {
      runScripts: 'outside-only',
    });
    dom.window.eval(sourceOf('window.renderSeriesSkip = function (btn, id, skipped) {'));
    return { w: dom.window as unknown as Record<string, any>, doc: dom.window.document };
  }

  test('a date that goes ahead offers to skip it', () => {
    const { w, doc } = win();
    const b = doc.getElementById('b')!;
    w.renderSeriesSkip(b, 'evt_1', false);
    expect(b.textContent).toBe('Skip this date');
    expect(b.getAttribute('data-skipped')).toBe('0');
    expect(b.getAttribute('data-event-id')).toBe('evt_1');
  });

  test('a skipped date offers to bring it back', () => {
    const { w, doc } = win();
    const b = doc.getElementById('b')!;
    w.renderSeriesSkip(b, 'evt_1', true);
    expect(b.textContent).toBe('Bring this date back');
    expect(b.getAttribute('data-skipped')).toBe('1');
  });

  test('the Series card carries the button, and a press posts or deletes …/skip', () => {
    expect(ADMIN_HTML).toContain('data-action="series-skip" data-testid="series-skip"');
    expect(ADMIN_HTML).toMatch(/back \? 'DELETE' : 'POST', '\/skip', null/);
  });
});
