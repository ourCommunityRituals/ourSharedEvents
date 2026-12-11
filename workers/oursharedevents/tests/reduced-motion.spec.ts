/**
 * Reduced motion on the public pages (older and disabled users, 11 Dec 2026).
 *
 * The hub's /ui.css already ends animations and the hub components' transitions
 * for a person whose phone asks for less motion. Three spoke-owned bits of motion
 * were left outside it, and a person who asked for stillness still got them:
 *
 *   - the check-in button's press (a 0.1 s transform and fade, form pages);
 *   - the event card's hover fade (event list and every card on /events);
 *   - the category slider's arrows, which scroll the row smoothly (JS ignores the
 *     CSS scroll-behavior, so it has to ask the preference itself).
 *
 * @born-red reduced motion | method: run against main 48d7dfc before the change
 *   | date: 2026-12-11
 */
import { describe, test, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { handleFormPage, type FormPagesEnv } from '../src/handlers/form-pages';
import { EVENT_CARD_CORE_CSS } from '../src/lib/event-list';
import { ICON_SLIDER_SCRIPT, renderIconSlider } from '../src/lib/category-slider';

const EVENT = {
  id: 'evt_motion',
  brand_id: 'brand_motion',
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

/** The CSS inside the first @media (prefers-reduced-motion: reduce) block, or ''. */
function reducedBlock(css: string): string {
  const at = css.search(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
  if (at < 0) return '';
  const open = css.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i);
  }
  return '';
}

describe('reduced motion', () => {
  test('the check-in button stops its press transition', async () => {
    const res = await handleFormPage(
      new Request('https://t.test/events/evt_motion/checkin'),
      { DB: stubDb(), FORMS_DB: stubDb() } as unknown as FormPagesEnv,
      EVENT.id,
      1,
      'checkin'
    );
    const html = await res.text();
    const block = reducedBlock(html);
    expect(block).toMatch(/\.checkin-tap\s+button[^{]*\{[^}]*transition:\s*none/);
  });

  test('the event card stops its hover fade', () => {
    const block = reducedBlock(EVENT_CARD_CORE_CSS);
    expect(block).toMatch(/\.event-card[^{]*\{[^}]*transition:\s*none/);
  });

  describe('the category slider arrows', () => {
    function run(reduced: boolean) {
      const html = renderIconSlider({
        label: 'K',
        prevLabel: 'P',
        nextLabel: 'N',
        testid: 'k',
        items: [{ icon: 'REC', text: 'One', value: 'a' }],
      });
      const dom = new JSDOM(`<!doctype html><body>${html}</body>`, { runScripts: 'outside-only' });
      const w = dom.window as unknown as Window & typeof globalThis;
      (w as unknown as { matchMedia: (q: string) => { matches: boolean } }).matchMedia = (
        q: string
      ) => ({ matches: reduced && q.includes('prefers-reduced-motion') });
      const track = w.document.querySelector('.icon-slider-track') as HTMLElement;
      Object.defineProperty(track, 'scrollWidth', { value: 400 });
      Object.defineProperty(track, 'clientWidth', { value: 100 });
      const calls: ScrollToOptions[] = [];
      (track as unknown as { scrollBy: (o: ScrollToOptions) => void }).scrollBy = (o) =>
        calls.push(o);
      const src = ICON_SLIDER_SCRIPT.slice('<script>'.length, -'</script>'.length);
      w.eval(src);
      (w.document.querySelector('[data-step="1"]') as HTMLButtonElement).click();
      return calls;
    }

    test('scrolls smoothly when motion is fine', () => {
      expect(run(false)).toEqual([expect.objectContaining({ behavior: 'smooth' })]);
    });

    test('jumps at once when the phone asks for less motion', () => {
      expect(run(true)).toEqual([expect.objectContaining({ behavior: 'auto' })]);
    });
  });
});
