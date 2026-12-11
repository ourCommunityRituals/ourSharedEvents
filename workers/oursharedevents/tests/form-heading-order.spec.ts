/**
 * Heading order on the attendee form pages (older and disabled users, 2026-12-11).
 *
 * A screen reader user lists a page's headings first. On the register, check-in,
 * survey and email forms the first heading was "OurSharedEvents" (the brand), and
 * the event name was a plain div, so a person heard the product, not the event or
 * the task. Now:
 *
 *   - the one <h1> is the event name (the page's own subject);
 *   - the brand and tagline are a label in the banner, not a heading;
 *   - the first heading is that h1, and the next is an h2 (the task), with no
 *     level skipped.
 *
 * @born-red form heading order | method: run against main (merge of PR 1787)
 *   before the change | date: 2026-12-11
 */
import { describe, test, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { handleFormPage, type FormPagesEnv } from '../src/handlers/form-pages';

const EVENT = {
  id: 'evt_headings',
  brand_id: 'brand_headings',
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

async function doc(type: string) {
  const url = `https://t.test/forms/${EVENT.id}?type=${type}`;
  const res = await handleFormPage(new Request(url), { DB: stubDb() } as FormPagesEnv, EVENT.id);
  return new JSDOM(await res.text()).window.document;
}

describe.each(['register', 'checkin', 'survey', 'email'])('%s form: heading order', (type) => {
  test('BORN RED 1: the one h1 is the event name', async () => {
    const d = await doc(type);
    const h1s = [...d.querySelectorAll('h1')];
    expect(h1s).toHaveLength(1);
    expect(h1s[0].textContent?.trim()).toBe('Thursday night');
    expect(h1s[0].getAttribute('data-testid')).toBe('form-event-name');
  });

  test('BORN RED 2: the brand is a label, not a heading', async () => {
    const d = await doc(type);
    for (const h of d.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      expect(h.textContent, h.outerHTML).not.toContain('OurSharedEvents');
    }
    const tag = d.querySelector('[data-testid="brand-tagline"]');
    expect(tag, 'the tagline is still on the page').not.toBeNull();
    expect(d.querySelector('header')?.textContent).toContain('OurSharedEvents');
  });

  test('BORN RED 3: the first heading is the h1 and the next is an h2', async () => {
    const d = await doc(type);
    const levels = [...d.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) =>
      Number(h.tagName.slice(1))
    );
    expect(levels[0]).toBe(1);
    expect(levels[1], 'the task heading follows the h1 directly').toBe(2);
  });
});
