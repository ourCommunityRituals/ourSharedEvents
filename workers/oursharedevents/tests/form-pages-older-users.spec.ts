/**
 * Form pages for older, middle-aged and disabled users (owner, 2026-12-10).
 *
 *   1. Text a person has to read is at least 16px (1rem). It was .85rem (13.6px)
 *      on the privacy line, labels, notes, errors and the check-in prompt.
 *      Small print kept as labels (sponsor strip, tagline, step dates) is at
 *      least .875rem (14px).
 *   2. A check-in that has gone through keeps its full contrast. The button and
 *      the walk-in button used to fade to 50% opacity, which fails WCAG 1.4.3
 *      and reads as broken. The label ("Checked in") and the status line carry
 *      the state.
 *   3. Check-in answers a tap (click), not the release of a touch. A thumb that
 *      lands after a scroll or a bump counted a check-in.
 *
 * The page is rendered by handleFormPage with a stub DB and its scripts run in
 * jsdom, as in tests/form-pages-less-text.spec.ts.
 *
 * @born-red form pages older users | method: run against form-pages.ts as on
 *   f295a96, before the change | date: 2026-12-10
 */
import { describe, test, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { handleFormPage, type FormPagesEnv } from '../src/handlers/form-pages';

const EVENT = {
  id: 'evt_older_users',
  brand_id: 'brand_older',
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

async function page(type: string) {
  const url = `https://t.test/forms/${EVENT.id}?type=${type}`;
  const res = await handleFormPage(new Request(url), { DB: stubDb() } as FormPagesEnv, EVENT.id);
  const html = await res.text();
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    url,
    beforeParse(window) {
      (window as unknown as { fetch: unknown }).fetch = async (u: string) => ({
        ok: true,
        status: 200,
        json: async () => (u.includes('/forms/') ? { ok: true } : { ok: false }),
      });
    },
  });
  const settle = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  };
  return { html, doc: dom.window.document, win: dom.window, settle };
}

/** The page's own <style> text, where the form rules live. */
function css(html: string): string {
  return [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
}

/** Every `selector { ... font-size: X ... }` as [selector, rem]. */
function fontSizes(source: string): Array<[string, number]> {
  const out: Array<[string, number]> = [];
  for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const size = /font-size:\s*([0-9.]+)(rem|px)/.exec(m[2]);
    if (!size) continue;
    const rem = size[2] === 'px' ? Number(size[1]) / 16 : Number(size[1]);
    out.push([m[1].trim().replace(/\s+/g, ' '), rem]);
  }
  return out;
}

// What a person reads to act or to understand what is kept.
const READING = [
  '.form-intro',
  '.field-note',
  'label',
  '.privacy-notice',
  '.error-msg',
  '.success p',
  '.walk-in-row',
  '.next-step h3',
];
// Small print that stays a label, never below 14px.
const SMALL_PRINT = [
  'header .brand-label .ose-tagline',
  '.form-sponsor-strip .strip-label',
  '.form-sponsor-strip .sponsor-name',
  '.form-sponsor-thanks .thanks-label',
  '.form-sponsor-thanks .sponsor-name',
  '.next-step-when',
];

describe('form text is big enough to read', () => {
  test('reading text is at least 16px; small print at least 14px', async () => {
    const { html } = await page('checkin');
    const sizes = fontSizes(css(html));
    const small = (sel: string) => sizes.filter(([s]) => s === sel).map(([, r]) => r);
    for (const sel of READING) {
      const found = small(sel);
      expect(found.length, `${sel} sets a size`).toBeGreaterThan(0);
      for (const rem of found) expect(rem, `${sel} font-size`).toBeGreaterThanOrEqual(1);
    }
    for (const sel of SMALL_PRINT) {
      const found = small(sel);
      expect(found.length, `${sel} sets a size`).toBeGreaterThan(0);
      for (const rem of found) expect(rem, `${sel} font-size`).toBeGreaterThanOrEqual(0.875);
    }
  });
});

describe('check-in keeps full contrast once it has gone through', () => {
  test('neither button fades after a check-in', async () => {
    const { doc, win, settle } = await page('checkin');
    const btn = doc.getElementById('checkin-btn') as HTMLButtonElement;
    const walkIn = doc.getElementById('walk-in-btn') as HTMLButtonElement;
    btn.dispatchEvent(new win.Event('click', { bubbles: true, cancelable: true }));
    await settle();
    expect(doc.getElementById('count')!.textContent).toBe("You're checked in.");
    expect(btn.textContent).toBe('Checked in');
    for (const b of [btn, walkIn]) {
      const opacity = b.style.opacity;
      expect(opacity === '' || Number(opacity) === 1, `opacity is ${opacity}`).toBe(true);
    }
  });
});

describe('check-in answers a tap, not the release of a touch', () => {
  test('no touchend listener on the check-in buttons', async () => {
    const { html } = await page('checkin');
    expect(html).not.toMatch(/addEventListener\('touchend'/);
  });
  test('the buttons still answer a click', async () => {
    expect((await page('checkin')).html).toMatch(/_checkinBtn\.addEventListener\('click'/);
    expect((await page('checkin')).html).toMatch(/_walkInBtn\.addEventListener\('click'/);
  });
});
