// /api/v2/admin/vetting — record that a brand has been vetted for a capability
// (owner 2026-11-28; today only 'link_out').
//
//   GET  ?brand_id=<id>  → {ok, brand_id, vetting: {link_out: {on, tier}}}
//   PUT  {"brand_id", "capability": "link_out", "tier": "mid"|"enterprise", "on"}
//        → the same answer after the write. "tier" is required when on is true.
//
// Platform only: the router runs requireAdmin, then _platformOnly, and audits
// refusals. Each change is written to the audit log here, with what changed.
// Turning vetting off keeps the events' switches; their pages stop showing the
// host's link, and their forms stay closed (lib/brand-vetting.ts).

import { corsHeaders } from '../lib/cors';
import {
  VETTED_CAPABILITIES,
  VETTED_TIERS,
  isVettedCapability,
  isVettedTier,
} from '../lib/brand-vetting';
import { logAdminAction } from '../lib/audit-log';

export interface BrandVettingEnv {
  DB: D1Database;
}

const BRAND_ID = /^[A-Za-z0-9_-]{1,64}$/;

function json(request: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...corsHeaders(request),
    },
  });
}

async function read(
  env: BrandVettingEnv,
  brandId: string
): Promise<Record<string, { on: boolean; tier: string | null }>> {
  const rows = await env.DB.prepare('SELECT capability, tier FROM brand_vetting WHERE brand_id = ?')
    .bind(brandId)
    .all<{ capability: string; tier: string }>();
  const got = new Map((rows.results ?? []).map((r) => [r.capability, r.tier]));
  return Object.fromEntries(
    VETTED_CAPABILITIES.map((c) => [c, { on: got.has(c), tier: got.get(c) ?? null }])
  );
}

export async function handleAdminVetting(
  request: Request,
  env: BrandVettingEnv,
  actor: string | null,
  requestId: string
): Promise<Response> {
  const bad = (error: string) => json(request, { ok: false, code: 'BAD_REQUEST', error }, 400);
  if (request.method === 'GET') {
    const brandId = new URL(request.url).searchParams.get('brand_id') ?? '';
    if (!BRAND_ID.test(brandId)) return bad('brand_id is required');
    return json(request, { ok: true, brand_id: brandId, vetting: await read(env, brandId) });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bad('invalid JSON body');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return bad('body must be an object');
  const b = body as Record<string, unknown>;
  const extra = Object.keys(b).filter((k) => !['brand_id', 'capability', 'tier', 'on'].includes(k));
  if (extra.length) return bad(`${extra[0]} is not read here`);
  if (typeof b.brand_id !== 'string' || !BRAND_ID.test(b.brand_id))
    return bad('brand_id is required');
  if (!isVettedCapability(b.capability))
    return bad(`capability must be one of: ${VETTED_CAPABILITIES.join(', ')}`);
  if (typeof b.on !== 'boolean') return bad('on must be true or false');
  if (b.on && !isVettedTier(b.tier)) return bad(`tier must be one of: ${VETTED_TIERS.join(', ')}`);
  if (b.on) {
    await env.DB.prepare(
      `INSERT INTO brand_vetting (brand_id, capability, tier, vetted_at, vetted_by)
       VALUES (?, ?, ?, ?, 'platform')
       ON CONFLICT (brand_id, capability) DO UPDATE SET tier = excluded.tier,
         vetted_at = excluded.vetted_at`
    )
      .bind(b.brand_id, b.capability, b.tier, new Date().toISOString())
      .run();
  } else {
    await env.DB.prepare('DELETE FROM brand_vetting WHERE brand_id = ? AND capability = ?')
      .bind(b.brand_id, b.capability)
      .run();
  }
  await logAdminAction(env, {
    action: b.on ? 'BRAND_VETTING_GRANTED' : 'BRAND_VETTING_REVOKED',
    actor,
    resource_type: 'brand',
    resource_id: b.brand_id,
    request_id: requestId,
    outcome: 'success',
    brand_id: b.brand_id,
    details: { capability: b.capability, tier: b.on ? b.tier : null },
  });
  return json(request, { ok: true, brand_id: b.brand_id, vetting: await read(env, b.brand_id) });
}
