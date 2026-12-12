/**
 * The edge adds no analytics beacon and no network-error reporting, on staging.
 *
 * Web Analytics and Network Error Logging are off on the zone. This reads the main
 * pages the way a browser does and fails if the body names `cloudflareinsights` or
 * the response carries `nel` or `report-to` (tests/e2e/helpers/edge-header-check.ts).
 * HTTP only, GET only, no write. Three pages are a sample, a tripwire, not proof for the whole zone. A Cloudflare challenge fails by name instead of
 * passing on the edge's page. OW has the same test in its own repo.
 */

import { test, expect } from '@playwright/test';
import { ciTokenHeaders, edgeHeaderProblems } from '../helpers/edge-header-check';

const BASE_URL = process.env.BASE_URL || 'https://stg.oursharedevents.com';
const EDGE_TOKEN = process.env.OCR_CI_EDGE_TOKEN || '';
const DESKTOP_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const PAGE = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
// Pages that skip rule covers; the event page is CI's permanent staging fixture.
const PAGES = ['/', '/events', '/events/test-event-001'];

test.describe('edge adds no analytics beacon and no network-error reporting', () => {
  for (const path of PAGES) {
    test(`GET ${path}`, async ({ request }) => {
      // The CI token goes to the staging host only, whatever BASE_URL is set to.
      const headers: Record<string, string> = {
        'User-Agent': DESKTOP_UA,
        Accept: PAGE,
        ...ciTokenHeaders(BASE_URL, EDGE_TOKEN),
      };
      const res = await request.fetch(`${BASE_URL}${path}`, {
        headers,
        maxRedirects: 0,
        timeout: 30_000,
      });
      const h = res.headers();
      if (h['cf-mitigated']) {
        throw new Error(`Cloudflare (${h['cf-mitigated']}) answered GET ${path}, not the Worker`);
      }
      expect(res.status(), `${path} answers`).toBe(200);
      expect(edgeHeaderProblems(h, await res.text()), path).toEqual([]);
    });
  }
});
