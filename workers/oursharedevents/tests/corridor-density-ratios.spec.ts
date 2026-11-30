/**
 * OSE-629 | INT-11: the corridor card on a signed-link SharedReport.
 *
 * The page runs here in jsdom with its real script and a stubbed fetch, fed a
 * report shaped as the builder sends it (`lib/shared-report-builder.ts`, step 4).
 *
 *   1. Published: the count, both ratios ("1.40×") and the baseline under each.
 *   2. This event's count withheld: the count reads "Fewer than 5 ..." in words,
 *      the ratios read "Not shown" (a ratio of a withheld count is withheld too,
 *      DS-01), never a bare dash or 0 (AGENTS.md invariant 2).
 *   3. One baseline withheld: its ratio reads "Not shown" and the note under it
 *      says why; the other window still shows.
 *   4. No corridor or no baseline yet: the card says so, no dash for a count.
 *
 * @born-red OSE-629 | method: this file was run against main's template
 *   (15cab86): the withheld count and ratios read "—" with no words, and no
 *   baseline line was drawn. Red: 4 of 4 | date: 2026-11-30
 */
import { describe, test, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import REPORT_HTML from '../src/templates/shared-report.html';

type Suppression = { field: string; reason: string; detail?: string };

async function openCard(
  corridor_density: Record<string, number | null>,
  suppression_reasons: Suppression[] = []
) {
  const dom = new JSDOM(REPORT_HTML, {
    url: 'https://ose.test/sharedReport?eventId=evt_1&token=tok.abc',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(w) {
      (w as unknown as { fetch: unknown }).fetch = async (input: string) => {
        const body = String(input).endsWith('/shared-report')
          ? {
              ok: true,
              report: {
                event_title: 'Bocce night',
                event_start_date: '2026-09-26',
                scans: corridor_density.this_event_count,
                corridor_density,
                _meta: { suppression_reasons },
              },
            }
          : { ok: false };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      };
    },
  });
  const doc = dom.window.document;
  for (
    let i = 0;
    i < 120 && !doc.querySelector('[data-testid="signed-link-corridor-density"]');
    i++
  )
    await new Promise((r) => setTimeout(r, 25));
  const card = doc.querySelector('[data-testid="signed-link-corridor-density"]');
  expect(card, 'the corridor card is drawn').not.toBeNull();
  const at = (id: string) =>
    (doc.querySelector(`[data-testid="${id}"]`)?.textContent ?? '').trim() || null;
  const notes = Array.from(card!.querySelectorAll('[data-testid="report-suppression-note"]')).map(
    (n) => n.getAttribute('data-field')
  );
  // Every value on the card: none may be a bare dash, 0 or a leaked literal.
  const values = Array.from(card!.querySelectorAll('dd')).map((d) => (d.textContent ?? '').trim());
  return { at, notes, values, text: card!.textContent ?? '' };
}

const WITHHELD = 'below_min_sample_size';

describe('OSE-629 | the corridor card on the signed-link report', () => {
  test('published: count, both ratios and the baseline under each', async () => {
    const { at, notes } = await openCard({
      this_event_count: 20,
      baseline_30d: 15,
      baseline_90d: 40,
      density_ratio_30d: 20 / 15,
      density_ratio_90d: 20 / 40,
    });
    expect(at('corridor-density-count')).toBe('20');
    expect(at('corridor-density-ratio-30d')).toBe('1.33×');
    expect(at('corridor-density-ratio-90d')).toBe('0.50×');
    expect(at('corridor-density-baseline-30d')).toBe(
      'Baseline: 15 scans in this corridor, same weekday and hour, last 30 days.'
    );
    expect(at('corridor-density-baseline-90d')).toBe(
      'Baseline: 40 scans in this corridor, same weekday and hour, last 90 days.'
    );
    expect(notes).toEqual([]);
  });

  test("this event's count withheld: words, never a dash or 0", async () => {
    const { at, notes, values, text } = await openCard(
      {
        this_event_count: null,
        baseline_30d: 15,
        baseline_90d: 40,
        density_ratio_30d: null,
        density_ratio_90d: null,
      },
      [{ field: 'corridor_density.this_event_count', reason: WITHHELD }]
    );
    expect(at('corridor-density-count')).toBe('Fewer than 5 scans at any poster in any hour');
    expect(at('corridor-density-ratio-30d')).toBe('Not shown');
    expect(at('corridor-density-ratio-90d')).toBe('Not shown');
    expect(notes).toEqual(['corridor_density.this_event_count']);
    for (const v of values) expect(v).not.toMatch(/^(—|0)$|NaN|null|undefined/);
    expect(text).not.toMatch(/NaN|null|undefined/);
  });

  test('one baseline withheld: its ratio is not shown and the note says why', async () => {
    const { at, notes, values, text } = await openCard(
      {
        this_event_count: 20,
        baseline_30d: null,
        baseline_90d: 40,
        density_ratio_30d: null,
        density_ratio_90d: 0.5,
      },
      [{ field: 'corridor_density.baseline_30d', reason: WITHHELD }]
    );
    expect(at('corridor-density-ratio-30d')).toBe('Not shown');
    expect(at('corridor-density-baseline-30d')).toBeNull();
    expect(notes).toEqual(['corridor_density.baseline_30d']);
    expect(at('corridor-density-ratio-90d')).toBe('0.50×');
    expect(at('corridor-density-baseline-90d')).toContain('Baseline: 40 scans');
    for (const v of values) expect(v).not.toMatch(/^(—|0)$|NaN|null|undefined/);
    expect(text).not.toMatch(/NaN|null|undefined/);
  });

  test('no corridor or no baseline yet: the card says so', async () => {
    const { at, notes, values, text } = await openCard(
      {
        this_event_count: null,
        baseline_30d: null,
        baseline_90d: null,
        density_ratio_30d: null,
        density_ratio_90d: null,
      },
      [{ field: 'corridor_density', reason: 'no_baseline_yet' }]
    );
    expect(at('corridor-density-count')).toBe('Not available');
    expect(at('corridor-density-ratio-30d')).toBe('Not shown');
    expect(notes).toEqual(['corridor_density']);
    for (const v of values) expect(v).not.toMatch(/^(—|0)$|NaN|null|undefined/);
    expect(text).not.toMatch(/NaN|null|undefined/);
  });
});
