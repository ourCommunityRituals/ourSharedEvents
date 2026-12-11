/**
 * One tap-target floor for attendees (older and disabled users, 11 Dec 2026).
 *
 * The hub sets the tap floor at 48px (`--tap-min`). Search, Go, event cards and
 * the Deeper Dive already use it. Four spoke-owned controls stopped at 44px, so a
 * person tapping down a row met two sizes: the /events filter chips and Clear,
 * "See all" on the map's place panel, and the check-in "Walk-in" button.
 *
 * @born-red tap targets | method: run against main (merge of PR 1785) before the change
 *   | date: 2026-12-11
 */
import { describe, test, expect } from 'vitest';
import { EVENT_CARD_CSS, PLACE_PANEL_CSS } from '../src/lib/event-list';
import { handleFormPage, type FormPagesEnv } from '../src/handlers/form-pages';

const FLOOR = 48;

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(css: string, selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[\\s}])${esc}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
}

/** min-height in px; `var(--tap-min)` is the hub's 48px. */
function minHeight(declarations: string): number {
  const m = /min-height:\s*([^;]+);/.exec(declarations)?.[1].trim() ?? '';
  if (m === 'var(--tap-min)') return FLOOR;
  return Number.parseFloat(m) || 0;
}

describe('tap targets: one floor for attendees', () => {
  test('BORN RED 1: the /events filter chips and Clear are at the floor', () => {
    const decl = rule(EVENT_CARD_CSS, '.disc-chip, .disc-clear');
    expect(decl).not.toBe('');
    expect(minHeight(decl)).toBeGreaterThanOrEqual(FLOOR);
  });

  test('BORN RED 2: "See all" on the place panel is at the floor', () => {
    const decl = rule(PLACE_PANEL_CSS, '.amap-all');
    expect(decl).not.toBe('');
    expect(minHeight(decl)).toBeGreaterThanOrEqual(FLOOR);
  });

  test('BORN RED 3: the check-in Walk-in button is at the floor', async () => {
    const res = await handleFormPage(
      new Request('https://t.test/events/evt_tap/checkin'),
      { DB: stubDb(), FORMS_DB: stubDb() } as unknown as FormPagesEnv,
      EVENT.id,
      1,
      'checkin'
    );
    const html = await res.text();
    const decl = rule(html, '.checkin-tap .walk-in-btn');
    expect(decl, 'the check-in page carries the Walk-in rule').not.toBe('');
    expect(minHeight(decl)).toBeGreaterThanOrEqual(FLOOR);
  });
});

const EVENT = {
  id: 'evt_tap',
  brand_id: 'brand_tap',
  title: 'Thursday night',
  slug: 'thursday-night',
  status: 'active',
  description: null,
  location: 'Eagles Hall',
  where_address: null,
  start_date: '2099-12-05',
  end_date: null,
  starts_at: '2099-12-06T00:00:00Z',
  timezone: 'America/Chicago',
};

function stubDb(): D1Database {
  return {
    prepare: (sql: string) => ({
      bind: () => ({
        first: async () => (sql.includes('WHERE id = ?') ? EVENT : null),
        all: async () => ({ results: [] }),
      }),
    }),
  } as unknown as D1Database;
}
