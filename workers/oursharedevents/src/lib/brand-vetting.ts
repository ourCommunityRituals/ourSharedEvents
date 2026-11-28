/**
 * Capabilities a brand has been vetted for (owner 2026-11-28, migration 0129).
 *
 * Link-out listings are for mid-tier and enterprise clients the company has
 * vetted. The platform records the vetting (PUT /api/v2/admin/vetting, audited);
 * a brand cannot vet itself. No row means not vetted, and a read that fails
 * reads as not vetted (fail closed).
 */

export const VETTED_CAPABILITIES = ['link_out'] as const;
export type VettedCapability = (typeof VETTED_CAPABILITIES)[number];

export const VETTED_TIERS = ['mid', 'enterprise'] as const;
export type VettedTier = (typeof VETTED_TIERS)[number];

export const LINK_OUT_NOT_VETTED_WORDS =
  'Link-out listings are for vetted partners on a mid or enterprise plan. Ask us about vetting.';

export function isVettedCapability(v: unknown): v is VettedCapability {
  return typeof v === 'string' && (VETTED_CAPABILITIES as readonly string[]).includes(v);
}

export function isVettedTier(v: unknown): v is VettedTier {
  return typeof v === 'string' && (VETTED_TIERS as readonly string[]).includes(v);
}

/** Is the brand vetted, at mid or enterprise, for this capability? Any failure reads as no. */
export async function isVettedFor(
  db: D1Database,
  brandId: string | null | undefined,
  capability: VettedCapability
): Promise<boolean> {
  if (!brandId) return false;
  try {
    const row = await db
      .prepare(
        `SELECT 1 AS ok FROM brand_vetting
          WHERE brand_id = ? AND capability = ? AND tier IN ('mid', 'enterprise')`
      )
      .bind(brandId, capability)
      .first<{ ok: number }>();
    return !!row;
  } catch {
    return false;
  }
}

/**
 * SQL for "the event's brand is vetted for link-out", for a SELECT over events.
 * `brandCol` is a fixed column reference written in code, never input.
 */
export function linkOutVettedSql(brandCol = 'e.brand_id'): string {
  return `EXISTS (SELECT 1 FROM brand_vetting bv WHERE bv.brand_id = ${brandCol}
            AND bv.capability = 'link_out' AND bv.tier IN ('mid', 'enterprise'))`;
}
