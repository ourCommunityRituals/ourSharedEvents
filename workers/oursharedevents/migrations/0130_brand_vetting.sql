-- Migration 0130: capabilities a brand has been vetted for (owner 2026-11-28).
--
-- WHY. Owner, 2026-11-28: link-out listings (the host's own sign-up link as
-- the event page's one button) are "not available to everybody". A mid-tier or
-- enterprise client that the company has vetted is given the capability, and
-- then still goes through the guardrails. The single What link stays open to
-- every host (owner ruling the same day); only link-out needs this.
--
-- WHAT.
--   brand_vetting  one row per brand and capability it has been vetted for.
--                  No row = not vetted. Only a platform key actor writes it,
--                  through an audited route (PUT /api/v2/admin/vetting). The
--                  tier the brand was vetted at is recorded and must be mid or
--                  enterprise: a free brand cannot hold a row.
--
-- Invariant compliance:
--   #1  — no person column: a brand id, a capability, a tier, when, and the
--         actor kind that granted it.
--   #5  — Local Sponsor Covenant (amended in OCR-docs PR 214): tiers gate
--         feature depth, never security, privacy, counts or the local's place.
--         This gates a host capability only.
--   OSE AGENTS.md invariant 7 (brain #8, #9, #24) — security is never
--         tier-gated: audit, roles, isolation and retention are the same at
--         every tier.
--   #19 — > 0129, unique prefix, append-only, no table drop.
--   ADR-001 — MAIN DB only.

CREATE TABLE IF NOT EXISTS brand_vetting (
  brand_id   TEXT NOT NULL,
  capability TEXT NOT NULL CHECK (capability IN ('link_out')),
  tier       TEXT NOT NULL CHECK (tier IN ('mid', 'enterprise')),
  vetted_at  TEXT NOT NULL,
  vetted_by  TEXT NOT NULL CHECK (vetted_by IN ('platform')),
  PRIMARY KEY (brand_id, capability)
) WITHOUT ROWID;
