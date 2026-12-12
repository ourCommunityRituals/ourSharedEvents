/**
 * What the Cloudflare edge must NOT add to a staging page (privacy, 12 Dec 2026).
 *
 * Matt turned off Cloudflare Web Analytics and Network Error Logging on both zones.
 * Web Analytics injects a `cloudflareinsights` beacon into the HTML; NEL adds `nel`
 * and `report-to` response headers, which make a visitor's browser send its network
 * errors, with its address, to Cloudflare. Our own telemetry (counts by route
 * pattern, no address) is what stays. This check fails if any of the three returns.
 *
 * Pure: it reads headers and a body it is given and returns plain sentences. It never
 * returns or prints a header value (a report-to value carries an endpoint token).
 */

import { CI_EDGE_HOST } from '../../ui/smoke/support/ci-edge-header';

/** The X-OCR-CI header for a request to `baseUrl`: only for the staging host, else none. */
export function ciTokenHeaders(baseUrl: string, token: string | undefined): Record<string, string> {
  if (!token) return {};
  try {
    return new URL(baseUrl).hostname === CI_EDGE_HOST ? { 'X-OCR-CI': token } : {};
  } catch {
    return {};
  }
}

/** Response headers the edge must not send. `report-to` is NEL's reporting group. */
export const BANNED_HEADERS = ['nel', 'report-to'] as const;

/** Text the page body must not contain (the Web Analytics beacon). */
export const BANNED_BODY = ['cloudflareinsights'] as const;

export function edgeHeaderProblems(
  headers: Record<string, string | string[] | undefined>,
  body: string
): string[] {
  const out: string[] = [];
  const names = Object.keys(headers).map((h) => h.toLowerCase());
  for (const h of BANNED_HEADERS) {
    if (names.includes(h)) out.push(`the response carries a "${h}" header`);
  }
  const lower = String(body).toLowerCase();
  for (const t of BANNED_BODY) {
    if (lower.includes(t)) out.push(`the page body contains "${t}"`);
  }
  return out;
}
