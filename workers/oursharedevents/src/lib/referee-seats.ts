/**
 * Referee seats (migration 0134; Part of OSE-2239, the first slice of the
 * referee add-on, leagues proposal section 7).
 *
 * A seat is a number on a competition and a one-way code. The organizer makes
 * a seat and sees its code once; only the code's SHA-256 is kept. A referee
 * types the code on /referee to enter that league's scores. The code alone is
 * enough: no account, no name (owner, 2026-11-29).
 *
 * THE CODE. 12 characters from a 30-letter alphabet with no look-alikes (no I,
 * L, O, U, 0 or 1), about 59 bits, shown as XXXX-XXXX-XXXX. Typing it in lower
 * case, with spaces or without the dashes, is fine. Guessing is held back by
 * the route's rate limit; at 59 bits it is not a practical attack.
 *
 * NEVER WHO. Nothing here takes or returns a name. A seat is "Referee 3".
 */

export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'; // pragma: allowlist secret (the code alphabet, not a secret)
export const CODE_LENGTH = 12;
/** The most seats one competition may have, taken-back seats included. */
export const SEAT_MAX = 99;

const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

/** A fresh code, uniformly drawn (rejection sampling, no modulo bias). */
export function newRefereeCode(): string {
  const limit = 256 - (256 % CODE_ALPHABET.length);
  let out = '';
  while (out.length < CODE_LENGTH) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    for (const b of bytes) {
      if (b < limit && out.length < CODE_LENGTH) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
    }
  }
  return out;
}

/** XXXX-XXXX-XXXX, the way the organizer reads it out. */
export function formatCode(code: string): string {
  return code.match(/.{1,4}/g)?.join('-') ?? code;
}

/** What the referee typed, made comparable; null when it cannot be a code. */
export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 40) return null;
  const code = raw.toUpperCase().replace(/[\s-]/g, '');
  return CODE_RE.test(code) ? code : null;
}

/** The stored form of a code: SHA-256, hex. */
export async function hashCode(code: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`ose-referee-seat:v1:${code}`)
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const newSeatId = () => `rfs_${crypto.randomUUID().replace(/-/g, '')}`;
