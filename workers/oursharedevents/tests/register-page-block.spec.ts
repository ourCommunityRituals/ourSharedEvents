/**
 * The register page tells the person what they are signing up for, and an event
 * that is over cannot be signed up for (owner 2026-12-09, fine-detail audit).
 *
 *   - past event: the register page sends the visitor to the event page
 *   - upcoming event: the header shows when, where and who hosts it
 *   - check-in is not blocked here (that screen has its own phase rules)
 */
import { describe, test, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { handleFormPage, type FormPagesEnv } from '../src/handlers/form-pages';

const BASE = {
  id: 'evt_block',
  brand_id: 'brand_b',
  title: 'Friday Night Art Gallery',
  slug: 'friday-night-art-gallery',
  status: 'active',
  description: null,
  location: 'The Gallery',
  where_address: '12 Main St',
  start_date: '2099-06-05',
  end_date: null,
  starts_at: null,
  timezone: 'America/Chicago',
  who_host: 'Art Club',
};

function db(row: Record<string, unknown> | null): D1Database {
  return {
    prepare: (sql: string) => ({
      bind: () => ({
        first: async () => (sql.includes('WHERE id = ?') ? row : null),
        all: async () => ({ results: [] }),
      }),
    }),
  } as unknown as D1Database;
}

async function get(screen: 'register' | 'checkin', row: Record<string, unknown>) {
  return handleFormPage(
    new Request(`https://t.test/events/${row.id}/${screen}`),
    { DB: db(row) } as FormPagesEnv,
    String(row.id),
    1,
    screen
  );
}

describe('register page for an event that is over', () => {
  test('redirects to the event page', async () => {
    const res = await get('register', { ...BASE, start_date: '2026-11-13' });
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toContain('/events/evt_block');
  });

  test('check-in is left to its own rules', async () => {
    const res = await get('checkin', { ...BASE, start_date: '2026-11-13' });
    expect(res.status).toBe(200);
  });
});

describe('register page header block', () => {
  test('shows when, where and host for an upcoming event', async () => {
    const res = await get('register', BASE);
    expect(res.status).toBe(200);
    const doc = new JSDOM(await res.text()).window.document;
    const meta = doc.querySelector('[data-testid="form-event-meta"]');
    expect(meta).not.toBeNull();
    const text = meta!.textContent ?? '';
    expect(text).toContain('2099');
    expect(text).toContain('The Gallery');
    expect(text).toContain('Hosted by Art Club');
  });

  test('says nothing it does not know', async () => {
    const res = await get('register', { ...BASE, who_host: null, location: null, where_address: null });
    const doc = new JSDOM(await res.text()).window.document;
    const text = doc.querySelector('[data-testid="form-event-meta"]')?.textContent ?? '';
    expect(text).not.toContain('Hosted by');
    expect(text).not.toContain('null');
  });

  test('keeps the privacy summary on the page', async () => {
    const doc = new JSDOM(await (await get('register', BASE)).text()).window.document;
    expect(doc.body.textContent).toContain('cleared the day after the event');
  });
});
