/**
 * OSE-2363: send the CI edge header from the ui-smoke browser, to staging only.
 *
 * Cloudflare's Super Bot Fight Mode challenges GitHub-runner traffic. The skip rule
 * `ose-1812-stg-ci-skip` (scripts/ci/cf-waf-stg-ci-skip.mjs) lets a request past when
 * host, method, path and the X-OCR-CI header all match. curl-style reads send the
 * header; the Playwright browser did not, so T4e's /r/ hop was challenged.
 *
 * Why a context-level route and not `use.extraHTTPHeaders`: extraHTTPHeaders reach
 * every origin the page loads (fonts, scripts), which would hand the token to third
 * parties. Here the header is added only when the request's parsed hostname equals the
 * staging host, the method is GET or HEAD, and the path is one the rule covers.
 *
 * The token comes from OCR_CI_EDGE_TOKEN and is never logged, annotated or attached.
 * Traces stay off (OSE-1470). The constants below must equal the rule's; the unit test
 * tests/unit/ci-edge-header.test.js compares them.
 */
import type { BrowserContext } from '@playwright/test';

export const CI_EDGE_HOST = 'stg.oursharedevents.com';
export const CI_EDGE_METHODS = ['GET', 'HEAD'] as const;
// Pages in another language sit under their tag (/es/events/<id>); same list as the rule's.
export const CI_EDGE_LANG_PREFIXES = [
  'es',
  'zh-hans',
  'zh-hant',
  'hi',
  'ar',
  'pt',
  'bn',
  'ru',
  'ja',
  'fr',
  'de',
  'ur',
  'id',
  'ko',
  'vi',
  'tr',
  'it',
  'tl',
  'pl',
  'uk',
  'fa',
];
export const CI_EDGE_EXACT_PATHS = ['/', '/events'];
export const CI_EDGE_PATH_PREFIXES = [
  '/q/',
  '/s/',
  '/events/',
  '/brands/',
  '/api/v2/uploads/',
  '/e/',
  '/p/',
  '/tv/',
  '/r/',
  '/c/',
];

/** The header to add to one request, or null. Pure: no logging, no side effects. */
export function ciEdgeHeaderFor(
  url: string,
  method: string,
  token: string | undefined
): Record<string, string> | null {
  if (!token) return null;
  if (!(CI_EDGE_METHODS as readonly string[]).includes(method.toUpperCase())) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname !== CI_EDGE_HOST) return null;
  const p = u.pathname;
  const covered =
    CI_EDGE_EXACT_PATHS.includes(p) ||
    CI_EDGE_PATH_PREFIXES.some((x) => p.startsWith(x)) ||
    CI_EDGE_LANG_PREFIXES.some((l) => p === `/${l}` || p.startsWith(`/${l}/`));
  return covered ? { 'X-OCR-CI': token } : null;
}

/** Route every request of this context through ciEdgeHeaderFor. No token: no route. */
export async function installCiEdgeHeader(
  context: BrowserContext,
  token: string | undefined = process.env.OCR_CI_EDGE_TOKEN
): Promise<void> {
  if (!token) return;
  await context.route('**/*', async (route) => {
    const req = route.request();
    const extra = ciEdgeHeaderFor(req.url(), req.method(), token);
    if (extra) await route.continue({ headers: { ...req.headers(), ...extra } });
    else await route.continue();
  });
}
