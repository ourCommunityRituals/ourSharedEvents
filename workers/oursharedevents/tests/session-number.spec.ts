/**
 * OSE-2250, the pure halves of "Session 2 of 6".
 *
 *   1. parseSessionValue: a whole number from 1 to 999, or null; nothing coerced.
 *   2. withinCount and sessionLabel: never "Session 7 of 6".
 *   3. renderSessionLine on the event page, and the admin form helpers.
 *
 * @born-red OSE-2250 | method: written before the helpers existed (imports
 * missing, every test red); then planted one at a time: `< 1` dropped from the
 * parse; `<=` for `<` in withinCount; the n <= c check removed from the label;
 * the numeric-string refusal removed from sessionValue | date: 2026-11-28
 */

import { describe, test, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import ADMIN_HTML_RAW from '../src/templates/admin.html';
import {
  parseSessionValue,
  withinCount,
  sessionOf,
  sessionLabel,
  SESSION_MAX,
} from '../src/lib/session-number';
import { renderSessionLine } from '../src/handlers/pages';

const ADMIN_HTML = ADMIN_HTML_RAW.replace(/\r\n/g, '\n');

describe('parseSessionValue', () => {
  test('null clears; 1 and 999 are the ends', () => {
    expect(parseSessionValue(null, 'run_position')).toEqual({ ok: true, value: null });
    expect(parseSessionValue(1, 'run_position')).toEqual({ ok: true, value: 1 });
    expect(parseSessionValue(SESSION_MAX, 'run_position')).toEqual({ ok: true, value: 999 });
  });

  test.each([0, -1, 1000, 2.5, '2', '', true, undefined, Number.NaN, {}])('refuses %p', (raw) => {
    const r = parseSessionValue(raw, 'run_length');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('INVALID_SESSION');
      expect(r.error).toContain('run_length');
    }
  });
});

describe('withinCount', () => {
  test('a number at or below its count, or either missing, is inside', () => {
    expect(withinCount(6, 6)).toBe(true);
    expect(withinCount(2, 6)).toBe(true);
    expect(withinCount(null, 6)).toBe(true);
    expect(withinCount(7, null)).toBe(true);
    expect(withinCount(7, 6)).toBe(false);
  });
});

describe('sessionOf and sessionLabel', () => {
  test('sessionOf keeps only a stored whole number from 1 to 999', () => {
    expect(sessionOf(3)).toBe(3);
    for (const v of [0, 1000, 1.5, '3', null, undefined]) expect(sessionOf(v)).toBeNull();
  });

  test('Session 2 of 6, Session 2, or nothing', () => {
    expect(sessionLabel(2, 6, 'en')).toBe('Session 2 of 6');
    expect(sessionLabel(6, 6, 'en')).toBe('Session 6 of 6');
    expect(sessionLabel(2, null, 'en')).toBe('Session 2');
    expect(sessionLabel(null, 6, 'en')).toBe('');
  });

  test('a count below the number shows the number alone, never "7 of 6"', () => {
    expect(sessionLabel(7, 6, 'en')).toBe('Session 7');
  });

  test('another language gets its own words', () => {
    expect(sessionLabel(2, 6, 'es')).not.toBe('Session 2 of 6');
    expect(sessionLabel(2, 6, 'es')).toMatch(/2.*6/);
  });
});

describe('renderSessionLine', () => {
  test('the line carries its test id and the label', () => {
    const html = renderSessionLine(
      { run_position: 2 } as never,
      { run_length: 6 } as never,
      'event-session',
      'en'
    );
    expect(html).toContain('data-testid="event-session"');
    expect(html).toContain('Session 2 of 6');
  });

  test('no number: nothing at all', () => {
    expect(renderSessionLine({ run_position: null } as never, null, 'event-session', 'en')).toBe(
      ''
    );
  });

  test('no series: the number alone', () => {
    expect(renderSessionLine({ run_position: 3 } as never, null, 'event-session', 'en')).toContain(
      'Session 3'
    );
  });
});

function sourceOf(opener: string): string {
  const start = ADMIN_HTML.indexOf(opener);
  expect(start, `admin.html must define ${opener}`).toBeGreaterThan(-1);
  const end = ADMIN_HTML.indexOf('\n      };\n', start) + '\n      };'.length;
  return ADMIN_HTML.slice(start, end);
}

function adminWindow(hidden: boolean, value: string) {
  const dom = new JSDOM(
    `<!doctype html><body>
    <div id="create-session-field" ${hidden ? 'hidden' : ''}><input id="create-session-number" value="${value}" /></div>
    </body>`,
    { runScripts: 'outside-only' }
  );
  for (const opener of [
    'window.sessionValue = function (raw) {',
    'window.createSessionValue = function (prefix) {',
    'window.seriesCadenceFields = function (cadence) {',
    'window.seriesDeclareBody = function (f) {',
  ]) {
    dom.window.eval(sourceOf(opener));
  }
  return dom.window as unknown as Record<string, any>;
}

describe('the admin form helpers', () => {
  test('sessionValue: empty is null, 1..999 a number, anything else false', () => {
    const win = adminWindow(true, '');
    expect(win.sessionValue('')).toBeNull();
    expect(win.sessionValue(' 4 ')).toBe(4);
    expect(win.sessionValue('999')).toBe(999);
    for (const bad of ['0', '1000', '2.5', '-1', 'two', '1e2']) {
      expect(win.sessionValue(bad)).toBe(false);
    }
  });

  test('createSessionValue reads the box only while it shows', () => {
    expect(adminWindow(true, '3').createSessionValue('create')).toBeNull();
    expect(adminWindow(false, '3').createSessionValue('create')).toBe(3);
    expect(adminWindow(false, 'x').createSessionValue('create')).toBe(false);
  });

  test('a declare sends run_length only when one was given', () => {
    const win = adminWindow(true, '');
    expect(
      win.seriesDeclareBody({ name: 'Pottery', cadence: 'as-announced', sessions: '6' })
    ).toEqual({
      name: 'Pottery',
      cadence: 'as-announced',
      run_length: 6,
    });
    expect(
      win.seriesDeclareBody({ name: 'Pottery', cadence: 'as-announced', sessions: '' })
    ).not.toHaveProperty('run_length');
  });

  test('both create forms carry the session number box, hidden at first', () => {
    for (const prefix of ['create', 'wizard']) {
      expect(ADMIN_HTML).toContain(
        `id="${prefix}-session-field" data-testid="${prefix}-session-field" hidden`
      );
    }
  });
});
