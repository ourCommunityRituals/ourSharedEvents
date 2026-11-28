/**
 * The host's own link on the 5Ws page (the What card's `events.what_url`), as
 * it may leave OurSharedEvents (owner, 2026-11-28: the link-out is how the web
 * of partners joins up at every level).
 *
 * A link-out sends nothing until the visitor taps it, and then the visitor's
 * own browser goes there (ADR-039, "Link-out only"). The Worker never fetches
 * the address, so no visitor IP is sent anywhere on its behalf, and the anchor
 * carries `rel="noopener noreferrer"`, so the host is not told which event page
 * the visitor came from. This module keeps the address itself clean:
 *
 *   - https only, with a host, and no username or password in it;
 *   - known tracking parameters are taken off (utm_*, fbclid, gclid and the
 *     like), so OurSharedEvents never forwards a campaign or click id, even one
 *     the host pasted in by accident. The host's own parameters stay;
 *   - at most 500 characters, the What link's write limit.
 *
 * Used on write (handlers/events.ts stores the clean form) and again on render
 * (handlers/pages.ts), so a row written before this rule is cleaned on the way
 * out too.
 */

export const MAX_OUTBOUND_LINK_LEN = 500;

/** Exact parameter names that only ever track a click or a campaign. */
const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'gclsrc',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'twclid',
  'ttclid',
  'li_fat_id',
  'igshid',
  'yclid',
  'mc_cid',
  'mc_eid',
  '_ga',
  '_gl',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  'oly_anon_id',
  'oly_enc_id',
  'vero_id',
  'rb_clickid',
  's_cid',
  'ref_src',
]);

/** Prefixes whose every parameter tracks (utm_source, utm_medium, …). */
const TRACKING_PREFIXES = ['utm_', 'pk_', 'mtm_', 'hsa_'];

export function isTrackingParam(name: string): boolean {
  const n = name.toLowerCase();
  return TRACKING_PARAMS.has(n) || TRACKING_PREFIXES.some((p) => n.startsWith(p));
}

/**
 * The link as it may be stored and shown, or null when it may not leave at all
 * (not a string, empty, not https, no host, credentials, too long).
 */
export function outboundLink(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_OUTBOUND_LINK_LEN) {
    return null;
  }
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) return null;
  for (const name of [...u.searchParams.keys()]) {
    if (isTrackingParam(name)) u.searchParams.delete(name);
  }
  const href = u.toString().replace(/\?$/, '');
  return href.length <= MAX_OUTBOUND_LINK_LEN ? href : null;
}
