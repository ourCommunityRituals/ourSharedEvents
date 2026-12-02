/**
 * Poster art that is replaced or removed is deleted from storage (owner,
 * 2026-11-30: a picture taken off an event must be gone, not only unlinked).
 *
 * Before this, clearing an event's cover_image_url left the file in R2, where
 * its old address still served it to anyone who had it. Now, once the event's
 * UPDATE has landed, the old file is deleted when all three hold:
 *   - it was uploaded for THIS event (its key is under `events/{eventId}/`),
 *   - the event no longer points at it,
 *   - no other event of its brand points at it (isUploadedArtworkPath lets one
 *     event use another's upload, so a shared file is kept).
 *
 * Best effort: the event edit has already been saved, so a storage failure is
 * logged and never turns the edit into an error.
 */

import { errorLabel } from './error-label';

const PREFIX = '/api/v2/uploads/';

export interface CoverCleanupEnv {
  DB?: D1Database;
  UPLOADS_BUCKET?: R2Bucket;
}

/** The R2 key of an event's own upload, or null for anything else. */
export function ownUploadKey(eventId: string, url: unknown): string | null {
  if (typeof url !== 'string' || !url.startsWith(PREFIX)) return null;
  const key = url.slice(PREFIX.length);
  const own = `events/${eventId}/`;
  if (!key.startsWith(own)) return null;
  const name = key.slice(own.length);
  // One file name, nothing that climbs or nests.
  if (!name || name.includes('/') || name === '.' || name === '..') return null;
  return key;
}

/** The old cover and the event's brand, read before the edit is written. */
export async function readCover(
  env: CoverCleanupEnv,
  eventId: string
): Promise<{ url: string | null; brand: string | null }> {
  if (!env.DB) return { url: null, brand: null };
  const row = await env.DB.prepare('SELECT cover_image_url, brand_id FROM events WHERE id = ?')
    .bind(eventId)
    .first<{ cover_image_url: string | null; brand_id: string | null }>();
  return { url: row?.cover_image_url ?? null, brand: row?.brand_id ?? null };
}

/**
 * After the edit: delete the old file when it was this event's own upload and
 * nothing points at it any more. Returns the key deleted, or null.
 */
export async function deleteReplacedCover(
  env: CoverCleanupEnv,
  eventId: string,
  old: { url: string | null; brand: string | null },
  newUrl: string | null
): Promise<string | null> {
  const oldUrl = old.url;
  if (!oldUrl || !old.brand || oldUrl === newUrl || !env.DB || !env.UPLOADS_BUCKET) return null;
  const key = ownUploadKey(eventId, oldUrl);
  if (!key) return null;
  try {
    // An upload is its own event's, so its brand's: another event of that brand may share it.
    const still = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM events WHERE brand_id = ? AND cover_image_url = ?'
    )
      .bind(old.brand, oldUrl)
      .first<{ n: number }>();
    if ((still?.n ?? 0) > 0) return null;
    await env.UPLOADS_BUCKET.delete(key);
    return key;
  } catch (e) {
    console.error(
      JSON.stringify({ level: 'error', msg: 'cover cleanup failed', error: errorLabel(e) })
    );
    return null;
  }
}
