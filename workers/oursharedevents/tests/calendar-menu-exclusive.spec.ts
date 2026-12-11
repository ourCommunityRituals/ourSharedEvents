/**
 * The calendar menus on the public event page ("Add to calendar", "Subscribe").
 *
 * Owner, 2026-12-08 (staging, zh-hans): opening one menu and then the other left
 * both open, and an open menu sat on top of the Back button. Two rules, both
 * checked on the markup and the CSS the page ships:
 *
 *   1. The menus form one exclusive group (the same `name` on every <details>),
 *      so opening one closes the other. No script, so it holds under the CSP.
 *   2. An open menu takes room in the page. It is never positioned over the
 *      controls beneath it.
 *
 * Node-clean render test (same seam as subscribe-calendar-menu.spec.ts).
 */
import { describe, it, expect } from 'vitest';
import { renderPreEventHtml, type PublicEventRow } from '../src/handlers/pages';

const SHARE = 'https://oursharedevents.com/events/evt_x';

function row(): PublicEventRow {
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
  } as PublicEventRow;
}

describe('calendar menus on the event page', () => {
  const html = renderPreEventHtml(row(), SHARE);
  const menus = [...html.matchAll(/<details\b[^>]*class="ose-calendar-menu"[^>]*>/g)].map(
    (m) => m[0]
  );

  it('the page has one calendar menu (OSE-2359 merged Subscribe into Add to calendar)', () => {
    expect(menus.length).toBe(1);
  });

  it('every menu is in one exclusive group, so opening one closes the other', () => {
    const names = menus.map((tag) => /\bname="([^"]+)"/.exec(tag)?.[1]);
    expect(names.every(Boolean)).toBe(true);
    expect(new Set(names).size).toBe(1);
  });

  it('an open menu is never placed over the controls beneath it', () => {
    const rule = /\.ose-calendar-options\s*\{([^}]*)\}/.exec(html)?.[1] ?? '';
    expect(rule).not.toBe('');
    expect(rule).not.toMatch(/position\s*:\s*(absolute|fixed)/);
  });
});
