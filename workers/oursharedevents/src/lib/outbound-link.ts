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
 *   - at most 500 characters, the What link's write limit;
 *   - no control characters or spaces anywhere in what was typed;
 *   - a public host only: no localhost, no bare IP address in a private,
 *     loopback or link-local range, no single-label or .local/.internal name.
 *     The Worker never fetches the link, so this is not the only guard; it
 *     keeps a link to someone's own network off a public page;
 *   - no punycode (xn--) label, so a look-alike name cannot pass as another.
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

/** Hostnames that name a private network, never a public site. */
function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (!h.includes('.') && !h.startsWith('[')) return true; // single label, localhost
  if (/\.(localhost|local|internal|intranet|lan|home\.arpa)$/.test(h)) return true;
  if (h.startsWith('[')) return true; // a raw IPv6 address is never a host's sign-up page
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  return false;
}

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
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0020\u007f-\u009f\u2028\u2029]/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) return null;
  if (u.port || isPrivateHost(u.hostname)) return null;
  // An internationalised name can imitate another site letter for letter, so
  // a punycode label (xn--) is refused for now (security review 2026-11-28).
  if (u.hostname.split('.').some((l) => l.startsWith('xn--'))) return null;
  for (const name of [...u.searchParams.keys()]) {
    if (isTrackingParam(name)) u.searchParams.delete(name);
  }
  const href = u.toString().replace(/\?$/, '');
  return href.length <= MAX_OUTBOUND_LINK_LEN ? href : null;
}
