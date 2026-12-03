/**
 * The Format filter (owner request 2026-11-28): one-time, weekly, league,
 * workshop or class, inside Filters on the home page and on /events.
 * `events.event_format`, migration 0129.
 *
 * The pure layer: the value set, the /events query (`?format=`), the /events
 * chips and the home page's CSS-only chips. The API and database layer is
 * tests/event-format.spec.ts (workers pool).
 *
 * @born-red event-format | method: watched failing on faults planted in the
 * code it guards (the format dropped from the /events filter, the home chips
 * shown for a single format) | date: 2026-11-28
 *
 * Node-clean: string output only.
 */
import { describe, expect, it } from 'vitest';
import {
  EVENT_FORMATS,
  eventFormatClass,
  eventFormatLabel,
  eventFormatOf,
  isEventFormat,
} from '../src/lib/event-format';
import {
  applyDiscoveryFilters,
  parseDiscoveryFilters,
  renderDiscoveryFilters,
} from '../src/lib/event-discovery';
import { renderLandingArea, type LandingAreaItem } from '../src/lib/landing-area';
import { LANGUAGES as LANGS } from '../src/lib/i18n/languages';
import { msg, type MessageKey } from '../src/lib/i18n/catalog';

const NOW = Date.parse('2026-09-13T00:00:00.000Z');
const inDays = (n: number) => new Date(NOW + n * 86_400_000).toISOString();

describe('the five formats', () => {
  it('are fixed, and anything else reads as one-time', () => {
    expect(EVENT_FORMATS).toEqual(['one_time', 'weekly', 'league', 'workshop', 'class']);
    expect(isEventFormat('league')).toBe(true);
    expect(isEventFormat('monthly')).toBe(false);
    expect(eventFormatOf(undefined)).toBe('one_time');
    expect(eventFormatOf('nope')).toBe('one_time');
    expect(eventFormatClass('one_time')).toBe('format-one-time');
  });

  it('have a name in every language, never the key', () => {
    for (const lang of LANGS) {
      for (const f of EVENT_FORMATS) {
        const label = eventFormatLabel(f, lang);
        expect(label, `${lang} ${f}`).not.toMatch(/^format\./);
        expect(label.length).toBeGreaterThan(0);
      }
      expect(msg(lang, 'format.label' as MessageKey), lang).not.toBe('format.label');
    }
  });
});

describe('/events: ?format=', () => {
  const items = [
    {
      id: 'a',
      name: 'Trivia',
      startDateISO: inDays(2),
      phase: 'pre_event',
      event_format: 'weekly',
    },
    { id: 'b', name: 'Bocce', startDateISO: inDays(3), phase: 'pre_event', event_format: 'league' },
    { id: 'c', name: 'Fair', startDateISO: inDays(4), phase: 'pre_event' },
  ];

  it('parses an allowed value and drops anything else', () => {
    expect(parseDiscoveryFilters(new URL('https://x/events?format=league')).format).toBe('league');
    expect(parseDiscoveryFilters(new URL('https://x/events?format=DROP')).format).toBeUndefined();
    expect(parseDiscoveryFilters(new URL('https://x/events'))).toEqual({ when: 'all', q: '' });
  });

  it('lists only the chosen format; a row with none is one-time', () => {
    const ids = (format?: 'weekly' | 'league' | 'one_time') =>
      applyDiscoveryFilters(items, { when: 'all', q: '', format }, new Date(NOW)).map((e) => e.id);
    expect(ids()).toEqual(['a', 'b', 'c']);
    expect(ids('league')).toEqual(['b']);
    expect(ids('one_time')).toEqual(['c']);
  });

  it('shows a Format row of chips inside the Filters fold that keep the window and the search', () => {
    const html = renderDiscoveryFilters({ when: 'week', q: 'bocce', format: 'league' }, 1);
    expect(html).toContain('data-testid="disc-format"');
    expect(html).toMatch(/<nav class="disc-chips area-filters"[^>]*data-testid="disc-format"/);
    expect(html).toMatch(
      /href="\/events\?when=week&amp;q=bocce&amp;format=weekly" data-testid="disc-format-weekly"/
    );
    expect(html).toMatch(/data-testid="disc-format-league" aria-current="true"/);
    // The window chips keep the format; the search keeps it as a hidden field.
    expect(html).toMatch(/href="\/events\?when=month&amp;q=bocce&amp;format=league"/);
    expect(html).toContain('<input type="hidden" name="format" value="league" />');
    // A chosen format opens the fold and offers Clear.
    expect(html).toMatch(/id="filters-open" class="toggle-radio" checked/);
    expect(html).toContain('data-testid="disc-clear"');
  });
});

describe('home page: the Format group inside Filters', () => {
  const ev = (id: string, event_format?: string): LandingAreaItem => ({
    id,
    name: `Event ${id}`,
    startDateISO: inDays(3),
    phase: 'pre_event',
    venue: 'The Corner Bar',
    lat: 41.9,
    lon: -87.6,
    template_id: 'bar_night',
    event_format,
  });

  it('tags every card with its format', () => {
    const { html } = renderLandingArea([ev('a', 'class')], { now: NOW });
    expect(html).toMatch(/class="event-card[^"]*\bformat-class\b/);
  });

  it('is offered only when the listed formats differ, with only those formats', () => {
    const one = renderLandingArea([ev('a'), ev('b', 'one_time')], { now: NOW }).html;
    expect(one).not.toContain('data-testid="toggle-format"');

    const two = renderLandingArea([ev('a', 'weekly'), ev('b', 'league')], { now: NOW }).html;
    expect(two).toContain('data-testid="toggle-format"');
    expect(two).toContain('data-tab="format"');
    expect(two).toContain('for="fmt-weekly"');
    expect(two).toContain('for="fmt-league"');
    expect(two).not.toContain('for="fmt-class"');
    // Choosing League hides every card that is not a league, CSS only.
    expect(two).toContain(
      '#fmt-league:checked ~ .area .event-card:not(.format-league),#fmt-league:checked ~ .area .amap-f:not(.format-league){display:none}'
    );
    // The radios sit after the Filters checkbox, so the fold rules reach them.
    expect(two.indexOf('id="filters-open"')).toBeLessThan(two.indexOf('id="fmt-all"'));
  });

  // The exact markup, so a changed id, name, default or label is caught
  // (the mutation floor on landing-area.ts, run 46184265186).
  it('writes the exact radios, rule, tab and labels', () => {
    const html = renderLandingArea([ev('a', 'one_time'), ev('b', 'league')], { now: NOW }).html;
    expect(html).toContain(
      '<input type="radio" name="fmt" id="fmt-all" class="toggle-radio" checked />' +
        '<input type="radio" name="fmt" id="fmt-one-time" class="toggle-radio" data-map-filter="format-one-time" />' +
        '<input type="radio" name="fmt" id="fmt-league" class="toggle-radio" data-map-filter="format-league" />'
    );
    expect(html).toContain(
      "#fmt-all:checked ~ .toggles label[for='fmt-all']{background:var(--accent)"
    );
    expect(html).toContain(
      '<div class="area-tab" data-tab="format" data-tab-label="Format">' +
        '<fieldset class="disc-chips" data-testid="toggle-format"><legend class="disc-label">Format</legend>' +
        '<label class="disc-chip" for="fmt-all">All</label>' +
        '<label class="disc-chip" for="fmt-one-time">One-time</label>' +
        '<label class="disc-chip" for="fmt-league">League</label></fieldset></div>'
    );
  });

  it('writes nothing at all for Format when every event has the same one', () => {
    const html = renderLandingArea([ev('a'), ev('b', 'one_time')], { now: NOW }).html;
    expect(html).not.toContain('fmt-');
    expect(html).not.toContain('data-tab="format"');
    // The window radios are followed by a tag, never by stray text.
    expect(html).toMatch(
      /id="win-next-90" class="toggle-radio" checked data-map-filter="when-next-90" \/>(<|\s*\n)/
    );
    // After the When tab comes a tag, never stray text.
    const afterWhen = html.slice(html.indexOf('data-testid="toggle-window"'));
    const tabEnd = afterWhen.indexOf('</fieldset></div>') + '</fieldset></div>'.length;
    expect(afterWhen.slice(tabEnd, afterWhen.indexOf('<', tabEnd)).trim()).toBe('');
  });
});
