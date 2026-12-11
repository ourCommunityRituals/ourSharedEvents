/**
 * OSE-2359: one calendar control on the public event page.
 *
 * Owner, 2026-12-10 (older users: fewer buttons): "Add to calendar" and
 * "Subscribe to calendar" become one button. It opens two short groups, "Just
 * this event" and "All events from this host". The second is the host's whole
 * feed, not a weekly series (OSE-2045, ADR-028), so the label says so.
 *
 * Node-clean render test, same seam as subscribe-calendar-menu.spec.ts.
 */
import { describe, it, expect } from 'vitest';
import { renderPreEventHtml, type PublicEventRow } from '../src/handlers/pages';
import { msg } from '../src/lib/i18n/catalog';
import { LANGUAGES } from '../src/lib/i18n/languages';

const SHARE = 'https://oursharedevents.com/events/evt_x';

function row(overrides: Partial<PublicEventRow> = {}): PublicEventRow {
  return {
    id: 'evt_x',
    brand_id: 'riverside-arts',
    title: 'Parish Spring Fundraiser',
    slug: 'parish-spring-fundraiser',
    status: 'active',
    is_published: 1,
    description: 'A neighborhood fundraiser.',
    location: 'St. Barnabas Hall',
    start_date: '2026-10-24',
    end_date: '2026-10-24',
    timezone: 'America/Chicago',
    starts_at: '2026-10-24T23:00:00Z',
    what_short: 'Come support the cause.',
    who_host: 'The Parish Council',
    where_address: '123 Main St',
    ...overrides,
  } as PublicEventRow;
}

const detailsOpen =
  /<details\b[^>]*class="ose-calendar-menu"[^>]*data-testid="(add-to-calendar|subscribe-calendar)"/g;

describe('OSE-2359 one calendar control', () => {
  it('BORN RED 1: a listed event shows ONE calendar button, not two', () => {
    const html = renderPreEventHtml(row(), SHARE);
    expect([...html.matchAll(detailsOpen)]).toHaveLength(1);
    expect(html).toContain('data-testid="add-to-calendar-summary"');
    expect(html).not.toContain('data-testid="subscribe-calendar-summary"');
  });

  it('BORN RED 2: it holds both groups, this event first, then the host feed', () => {
    const html = renderPreEventHtml(row(), SHARE);
    const menu = html.slice(html.indexOf('data-testid="add-to-calendar"'));
    const end = menu.indexOf('</details>');
    const inside = menu.slice(0, end);
    const iThis = inside.indexOf('Just this event');
    const iAll = inside.indexOf('All events from this host');
    expect(iThis).toBeGreaterThan(0);
    expect(iAll).toBeGreaterThan(iThis);
    expect(inside.indexOf('data-testid="add-to-calendar-ics"')).toBeLessThan(iAll);
    expect(inside.indexOf('data-testid="subscribe-calendar-google"')).toBeGreaterThan(iAll);
    for (const id of [
      'add-to-calendar-google',
      'add-to-calendar-ics',
      'subscribe-calendar-google',
      'subscribe-calendar-outlook',
      'subscribe-calendar-apple',
      'subscribe-calendar-ics',
    ]) {
      expect(inside, id).toContain(`data-testid="${id}"`);
    }
  });

  it('BORN RED 3: an event that is not in the feed shows one group and no headings', () => {
    const html = renderPreEventHtml(row({ is_published: 0 }), SHARE);
    expect([...html.matchAll(detailsOpen)]).toHaveLength(1);
    expect(html).not.toContain('All events from this host');
    expect(html).not.toContain('Just this event');
    expect(html).not.toContain('subscribe-calendar');
  });

  it('stays CSP-safe and in the exclusive group: no script, no handler, one name', () => {
    const html = renderPreEventHtml(row(), SHARE);
    const tag = /<details\b[^>]*data-testid="add-to-calendar"[^>]*>/.exec(html)?.[0] ?? '';
    expect(tag).toContain('name="ose-calendar-menus"');
    const menu = html.slice(html.indexOf(tag), html.indexOf('</details>', html.indexOf(tag)));
    expect(menu).not.toMatch(/<script|onclick=|style=/i);
  });

  it('has the two group labels in every language', () => {
    for (const lang of LANGUAGES) {
      for (const key of ['calendar.this', 'calendar.all'] as const) {
        const text = msg(lang as never, key);
        expect(text, `${lang} ${key}`).toBeTruthy();
        expect(text, `${lang} ${key}`).not.toBe(key);
      }
    }
  });
});
