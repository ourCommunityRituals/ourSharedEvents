/**
 * Shortlinks lib — OSE-240 / BE-25.
 *
 * Generates and resolves 6-character base62 shareable event codes. Owns
 * the shortlinks table created in migration 0030_create_shortlinks.sql.
 *
 * Anonymity-principle compliance (reinforced 2026-05-14):
 *   The resolve flow MUST track the click counter + last_clicked_at
 *   timestamp ONLY. No IP, no anon_id, no session cookie, no Referer.
 *   See `incrementClick()` below — that contract is the gate.
 *
 * Collision math: base62 (a-zA-Z0-9) × 6 chars = 56,800,235,584 codes.
 * At 1M events the expected collisions per random draw is ~9e-6. The
 * generate-and-retry loop in `createShortlink` handles the rare case
 * deterministically without burning many DB roundtrips.
 *
 * No `crypto.randomUUID` here because we want a short, human-typable
 * code, not a UUID. `crypto.getRandomValues` gives us the entropy we
 * need; base62 encoding gives us the shape.
 */

import { errorLabel } from './error-label';
import { outboundLink } from './outbound-link';

export interface ShortlinksEnv {
  DB?: D1Database;
}

const BASE62_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const CODE_LEN = 6;
const MAX_GENERATE_RETRIES = 5;

/**
 * Generate a fresh 6-char base62 code using cryptographically-strong
 * randomness. No DB call here — purely synthetic.
 *
 * Exported so unit tests can verify the shape independently of the
 * DB-bound create path.
 */
export function generateCode(): string {
  const bytes = new Uint8Array(CODE_LEN);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < CODE_LEN; i++) {
    out += BASE62_ALPHABET[bytes[i] % BASE62_ALPHABET.length];
  }
  return out;
}

/**
 * Lightweight format check used by the resolve handler before hitting
 * the DB. Rejects obviously malformed codes (wrong length, non-base62
 * characters) so bots probing `/s/<garbage>` don't hit D1 at all.
 */
export function isValidCodeShape(code: string): boolean {
  if (typeof code !== 'string' || code.length !== CODE_LEN) return false;
  for (let i = 0; i < code.length; i++) {
    if (!BASE62_ALPHABET.includes(code[i])) return false;
  }
  return true;
}

/** Upper bound on an admin-set target URL (defense-in-depth against abuse). */
const MAX_TARGET_URL_LEN = 2048;

/**
 * https-only guard for an admin-set shortlink target (Rb). Rejects non-URLs,
 * over-long input, and any non-https scheme (`javascript:`, `data:`, `http:`,
 * …). This is the open-redirect + scheme-injection gate, enforced at CREATION
 * — the resolver never takes a destination from a request param.
 */
export function isValidHttpsTarget(url: unknown): url is string {
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_TARGET_URL_LEN) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  // Owner 2026-11-28: a host-entered target is held to the same rule as the
  // What link (lib/outbound-link.ts): no private or local host, no odd port,
  // no credentials, no control characters, no punycode.
  return parsed.protocol === 'https:' && outboundLink(url) !== null;
}

export interface CreateShortlinkOptions {
  /**
   * Admin-set external destination. Must pass isValidHttpsTarget. Omit / null
   * to route to the event public page (/events/:id) — the default behaviour.
   */
  targetUrl?: string | null;
  /** Destination category for per-destination click-out attribution. */
  kind?: 'public' | 'donate' | 'signup' | string | null;
}

export interface CreateShortlinkResult {
  code: string;
}

/**
 * Create a shortlink for the given event. Generates a fresh base62 code
 * and inserts; retries on the rare PRIMARY KEY collision. Throws if the
 * DB binding is missing OR every retry collides (vanishingly unlikely).
 *
 * Caller owns the eventId — typically `handleCreateEvent` passes the
 * id it just generated for the events row, in the same code path so
 * either both rows commit or both roll back at the platform level.
 */
export async function createShortlink(
  env: ShortlinksEnv,
  eventId: string,
  opts: CreateShortlinkOptions = {}
): Promise<CreateShortlinkResult> {
  if (!env.DB) {
    throw new Error('[shortlinks] DB binding missing');
  }
  // Rb: an external target must be a valid https URL, validated HERE at
  // creation (never at resolve time). Reject fat-fingered / unsafe input loudly.
  const targetUrl =
    opts.targetUrl === undefined || opts.targetUrl === null || opts.targetUrl === ''
      ? null
      : opts.targetUrl;
  if (targetUrl !== null && !isValidHttpsTarget(targetUrl)) {
    throw new Error('[shortlinks] target_url must be a valid https:// URL');
  }
  const kind =
    typeof opts.kind === 'string' && opts.kind.trim().length > 0
      ? opts.kind.trim().slice(0, 32)
      : null;
  for (let attempt = 0; attempt < MAX_GENERATE_RETRIES; attempt++) {
    const code = generateCode();
    try {
      await env.DB.prepare(
        `INSERT INTO shortlinks (code, event_id, target_url, kind, created_at)
         VALUES (?, ?, ?, ?, datetime('now'))`
      )
        .bind(code, eventId, targetUrl, kind)
        .run();
      return { code };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('UNIQUE constraint') || msg.includes('PRIMARY KEY')) {
        // Collision — try a fresh code.
        continue;
      }
      throw err;
    }
  }
  throw new Error(
    `[shortlinks] could not generate a unique code after ${MAX_GENERATE_RETRIES} attempts`
  );
}

export interface SlotShortlink {
  /** Destination category: 'public' (share/event page) or the typed link kind. */
  kind: string;
  /** The 6-char /s/ code. */
  code: string;
  /** Admin-set external https target, or null → the event public page. */
  target_url: string | null;
}

/**
 * Reuse an existing shortlink for (event, kind), else mint one. The Public slot
 * also matches the kind-less shortlink minted at event creation, so we never
 * mint a duplicate public code.
 */
async function ensureKindShortlink(
  env: ShortlinksEnv,
  eventId: string,
  kind: string,
  target: string | null
): Promise<string> {
  if (!env.DB) throw new Error('[shortlinks] DB binding missing');
  const existing = await env.DB.prepare(
    `SELECT code FROM shortlinks
       WHERE event_id = ? AND (kind = ? OR (? = 'public' AND kind IS NULL))
       ORDER BY created_at ASC LIMIT 1`
  )
    .bind(eventId, kind, kind)
    .first<{ code: string }>();
  if (existing) return existing.code;
  const { code } = await createShortlink(env, eventId, { targetUrl: target, kind });
  return code;
}

/**
 * Ensure the poster/share shortlinks for an event's destination slots exist,
 * minting any that are missing — idempotent per (event, kind). Returns the slots
 * in poster order: PUBLIC first (the share vector → the event page), then the
 * event's typed outbound link (donate/signup/league/…) ONLY when it is enabled
 * and a valid https target. Routing-layer only (`/s/`); tracking (`/q/`) is
 * composed separately.
 */
export async function ensureSlotShortlinks(
  env: ShortlinksEnv,
  eventId: string,
  opts: {
    whatUrl?: string | null;
    whatUrlType?: string | null;
    whatUrlEnabled?: boolean | number | null;
  } = {}
): Promise<SlotShortlink[]> {
  if (!env.DB) return [];
  const slots: SlotShortlink[] = [];

  // Public slot — always present; reuses the event's creation shortlink.
  const publicCode = await ensureKindShortlink(env, eventId, 'public', null);
  slots.push({ kind: 'public', code: publicCode, target_url: null });

  // Typed slot — only when the organizer turned the link ON and it is https.
  const target =
    opts.whatUrlEnabled && typeof opts.whatUrl === 'string' && isValidHttpsTarget(opts.whatUrl)
      ? opts.whatUrl
      : null;
  if (target) {
    const kind =
      typeof opts.whatUrlType === 'string' && opts.whatUrlType.trim().length > 0
        ? opts.whatUrlType.trim().slice(0, 32)
        : 'link';
    const code = await ensureKindShortlink(env, eventId, kind, target);
    slots.push({ kind, code, target_url: target });
  }

  return slots;
}

/**
 * The same slots as ensureSlotShortlinks, for an admin PREVIEW: read-only. A
 * slot whose shortlink already exists gets its code; a missing one gets
 * `code: null`, and the caller points its QR straight at the destination (the
 * event page, or the typed https link) instead of minting a code just because
 * someone looked at a draft. The live poster still mints through
 * ensureSlotShortlinks, so what prints once it is live is unchanged.
 */
export async function previewSlotShortlinks(
  env: ShortlinksEnv,
  eventId: string,
  opts: {
    whatUrl?: string | null;
    whatUrlType?: string | null;
    whatUrlEnabled?: boolean | number | null;
  } = {}
): Promise<Array<{ kind: string; code: string | null; target_url: string | null }>> {
  if (!env.DB) return [];
  const existing = await listShortlinksForEvent(env, eventId);
  const codeFor = (kind: string) => existing.find((s) => s.kind === kind)?.code ?? null;
  const slots: Array<{ kind: string; code: string | null; target_url: string | null }> = [
    { kind: 'public', code: codeFor('public'), target_url: null },
  ];
  const target =
    opts.whatUrlEnabled && typeof opts.whatUrl === 'string' && isValidHttpsTarget(opts.whatUrl)
      ? opts.whatUrl
      : null;
  if (target) {
    const kind =
      typeof opts.whatUrlType === 'string' && opts.whatUrlType.trim().length > 0
        ? opts.whatUrlType.trim().slice(0, 32)
        : 'link';
    slots.push({ kind, code: codeFor(kind), target_url: target });
  }
  return slots;
}

/**
 * Read the existing public shortlink for an event without minting or counting
 * anything. Use this from read-only public surfaces such as calendar downloads.
 */
export async function getPublicShortlinkForEvent(
  env: ShortlinksEnv,
  eventId: string
): Promise<string | null> {
  if (!env.DB) throw new Error('[shortlinks] DB binding missing');
  const existing = await env.DB.prepare(
    `SELECT code FROM shortlinks
       WHERE event_id = ? AND (kind IS NULL OR kind = 'public')
       ORDER BY created_at ASC LIMIT 1`
  )
    .bind(eventId)
    .first<{ code: string }>();
  return existing?.code ?? null;
}

/** Read all existing shortlink slots for an event without minting or counting. */
export async function listShortlinksForEvent(
  env: ShortlinksEnv,
  eventId: string
): Promise<SlotShortlink[]> {
  if (!env.DB) throw new Error('[shortlinks] DB binding missing');
  const rows = await env.DB.prepare(
    `SELECT code, COALESCE(NULLIF(kind, ''), 'public') AS kind, target_url
       FROM shortlinks
      WHERE event_id = ?
      ORDER BY CASE WHEN kind IS NULL OR kind = 'public' THEN 0 ELSE 1 END, created_at ASC`
  )
    .bind(eventId)
    .all<SlotShortlink>();
  return rows.results ?? [];
}

export interface ResolvedShortlink {
  code: string;
  event_id: string;
  /** Admin-set external destination (https) or null → route to the event page. */
  target_url: string | null;
  /** Destination kind (null on legacy rows = the event page). */
  kind: string | null;
}

/**
 * Look up the event_id for a code. Returns null if no row matches.
 * Does NOT increment the click counter — the caller (resolve handler)
 * calls `incrementClick()` separately after deciding whether the
 * redirect target is renderable. This separation lets test harnesses
 * exercise lookup without side effects.
 */
export async function resolveCode(
  env: ShortlinksEnv,
  code: string
): Promise<ResolvedShortlink | null> {
  if (!env.DB) return null;
  if (!isValidCodeShape(code)) return null;
  const row = await env.DB.prepare(
    `SELECT code, event_id, target_url, kind FROM shortlinks WHERE code = ?`
  )
    .bind(code)
    .first<ResolvedShortlink>();
  return row ?? null;
}

/**
 * Increment the click counter + stamp last_clicked_at. PRINCIPLE: this
 * is the ONLY mutation the resolve flow performs. No IP, no anon_id,
 * no session, no Referer. The signal we record is "this link was
 * clicked, this many times, last at this moment" — group-level
 * temporal data, never per-attendee.
 *
 * It also adds one to the link's UTC-day bucket in `shortlink_click_daily`
 * (OSE-1613), so reach can be shown week by week. That is a counter per link
 * per day, not a per-click row. The two writes are independent statements run
 * in parallel: a failed bucket write never loses the total, and a missing
 * link creates no bucket.
 *
 * Returns the post-increment click count for observability (handlers
 * can log it; admin UI can render it). Never throws on D1 errors —
 * the redirect MUST succeed even if the counter increment fails, so
 * we swallow errors here with a structured log.
 */
export async function incrementClick(env: ShortlinksEnv, code: string): Promise<number> {
  if (!env.DB) return 0;
  const db = env.DB;
  const logError = (error: string) =>
    console.warn(
      JSON.stringify({
        type: 'SHORTLINK_CLICK_LOG_ERROR',
        code,
        error,
        timestamp: new Date().toISOString(),
      })
    );

  // One round trip: RETURNING reads the post-increment value in the same
  // statement (was an UPDATE then a second SELECT on the redirect path).
  const total = db
    .prepare(
      `UPDATE shortlinks
       SET clicks = clicks + 1,
           last_clicked_at = datetime('now')
       WHERE code = ?
       RETURNING clicks`
    )
    .bind(code)
    .first<{ clicks: number }>()
    .then((row) => row?.clicks ?? 0)
    .catch((err) => {
      logError(errorLabel(err));
      return 0;
    });

  const bucket = db
    .prepare(
      `INSERT INTO shortlink_click_daily (code, day, clicks)
       SELECT code, date('now'), 1 FROM shortlinks WHERE code = ?
       ON CONFLICT (code, day) DO UPDATE SET clicks = clicks + 1`
    )
    .bind(code)
    .run()
    .catch((err) => logError(errorLabel(err)));

  const [count] = await Promise.all([total, bucket]);
  return count;
}
