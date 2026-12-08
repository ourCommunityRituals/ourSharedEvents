/**
 * Every way to tamper with a vote pass, tried one by one (OSE ADR-040 decision
 * 6, "as stringent as you can make it"; red-team ids RT-VP: the pass).
 *
 * vote-route.spec.ts proves three forged passes are refused. This spec proves
 * ALL of them are: the pass has its first character changed, then its second,
 * and so on to the last, in the body and the MAC; it is cut at every length; it
 * is lengthened, doubled and re-joined wrongly. Each try is refused with the one
 * answer, writes nothing, and the real pass still votes afterwards, once: a
 * forger cannot burn a voter's pass.
 *
 * Workers-pool layer (miniflare D1). Staging twin: bruno/ose-api/32, case
 * DEC13 89 (a pass with its last character changed is refused, the real one
 * still votes).
 *
 * A character is changed by flipping the top bit of its 6-bit value, which is
 * never one of the unused low bits at the end of a base64 segment, so every try
 * changes real bytes. (A swap that could leave the pass unchanged made a false
 * red once, PR 1729.)
 *
 * @born-red | method: injected-fault (the MAC check removed from the pass
 *   reader; most tries went red), removed after | date: 2026-12-08
 */

import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { linkVenue } from './helpers/link-venue';
import { describe, test, expect, beforeAll, beforeEach, vi, afterEach } from 'vitest';
import { route, type RouterEnv } from '../src/router';
import { mintVotePass } from '../src/lib/vote-pass';
import { VOTING_ON } from '../src/lib/voting-switch';

interface TestEnv {
  DB: D1Database;
  TEST_MIGRATION_STATEMENTS: string;
  TEST_SOURCE_FILES_JSON: string;
  ANON_ID_HASH_PEPPER: string;
}
const tenv = env as unknown as TestEnv;
const PEPPER = tenv.ANON_ID_HASH_PEPPER;
const routerEnv = { ...(env as unknown as RouterEnv), VOTING_ENABLED: VOTING_ON } as RouterEnv;

const ORIGIN = 'https://ose.test';
const BRAND = 'brand-vpt-a';
const BRAND_B = 'brand-vpt-b';
const OWNER = 'owner-vpt-a@example.com';
const N1 = 'evt-vpt-n1';
const N2 = 'evt-vpt-n2'; // another night of the same brand
const NB = 'evt-vpt-nb'; // another brand's night
const TEAM_1 = 'grp_00000011';

const COOKIE_1 = 'anon_11111111-aaaa-bbbb-cccc-000000000001';

function b64url(obj: unknown): string {
  return btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const nowS = Math.floor(Date.now() / 1000);
const ADMIN = {
  'Cf-Access-Jwt-Assertion': `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({
    email: OWNER,
    iat: nowS - 10,
    exp: nowS + 3600,
  })}.sig`,
  'Sec-Fetch-Site': 'same-origin',
};

type Json = Record<string, any>;
async function routed(req: Request, over: Partial<RouterEnv> = {}) {
  const ctx = createExecutionContext();
  const res = await route(req, { ...routerEnv, ...over } as RouterEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}
async function admin(method: string, path: string, body?: unknown) {
  const res = await routed(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers: body === undefined ? ADMIN : { ...ADMIN, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  );
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
const vp = (eventId: string, tail = '') => `/api/v2/admin/events/${eventId}/votables${tail}`;

/** POST a vote, as the voter page would. */
async function vote(
  eventId: string,
  body: unknown,
  opts: { headers?: Record<string, string>; method?: string; raw?: string } = {},
  over: Partial<RouterEnv> = {}
) {
  const res = await routed(
    new Request(`${ORIGIN}/api/v2/vote/${eventId}`, {
      method: opts.method ?? 'POST',
      headers: opts.headers ?? {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'same-origin',
      },
      body:
        (opts.method ?? 'POST') === 'GET' || (opts.method ?? 'POST') === 'HEAD'
          ? undefined
          : (opts.raw ?? JSON.stringify(body)),
    }),
    over
  );
  const text = await res.text();
  return { status: res.status, text, headers: res.headers, json: safeJson(text) };
}
const safeJson = (t: string): Json => {
  try {
    return JSON.parse(t);
  } catch {
    return {};
  }
};

const pass = (eventId: string, cookie = COOKIE_1, at = Date.now()) =>
  mintVotePass(PEPPER, cookie, eventId, at) as Promise<string>;

const run = (sql: string, ...binds: unknown[]) =>
  tenv.DB.prepare(sql)
    .bind(...binds)
    .run();
const one = (sql: string, ...binds: unknown[]) =>
  tenv.DB.prepare(sql)
    .bind(...binds)
    .first<Json>();
const tallyOf = async (objectId: string) =>
  (await one(`SELECT up_count, down_count FROM vote_tallies WHERE object_id = ?`, objectId)) as {
    up_count: number;
    down_count: number;
  };
const countRows = async (table: string, col: string, value: string) =>
  Number((await one(`SELECT COUNT(*) AS n FROM ${table} WHERE ${col} = ?`, value))?.n ?? 0);

async function seedEvent(id: string, brand: string) {
  await run(
    `INSERT INTO events (id, brand_id, title, slug, status, location, start_date, end_date, timezone)
     VALUES (?, ?, ?, ?, 'active', 'Eagles Hall', '2099-06-01', '2099-06-01', 'America/Chicago')`,
    id,
    brand,
    `Vote route fixture ${id}`,
    id
  );
  await linkVenue(tenv.DB, id);
}

/** A set with songs, the set open and every song open. Returns the song ids. */
async function openNight(
  eventId: string,
  labels: string[] = ['One', 'Two'],
  playedBy: 'object' | 'team' = 'object'
): Promise<string[]> {
  expect((await admin('POST', vp(eventId), { played_by: playedBy })).status).toBe(201);
  const ids: string[] = [];
  for (const label of labels) {
    const res = await admin('POST', vp(eventId, '/objects'), {
      kind: 'song',
      label,
      ...(playedBy === 'team' ? { group_id: TEAM_1 } : {}),
    });
    ids.push(res.json.object.id);
  }
  expect((await admin('POST', vp(eventId, '/open'), { room_size: 200 })).status).toBe(200);
  for (const id of ids)
    expect((await admin('POST', vp(eventId, `/objects/${id}/open`), {})).status).toBe(200);
  return ids;
}

beforeAll(async () => {
  for (const stmt of JSON.parse(tenv.TEST_MIGRATION_STATEMENTS) as string[]) {
    try {
      await tenv.DB.prepare(stmt).run();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/duplicate column name|already exists|no such column/.test(msg)) continue;
      throw e;
    }
  }
  await run(
    `INSERT OR IGNORE INTO admin_brand_memberships (email, brand_id, role) VALUES (?, ?, 'brand_owner')`,
    OWNER,
    BRAND
  );
});

beforeEach(async () => {
  const like = 'evt-vpt-%';
  for (const sql of [
    `DELETE FROM vote_receipts WHERE object_id IN (SELECT id FROM votable_objects WHERE event_id LIKE ?)`,
    `DELETE FROM vote_tallies WHERE object_id IN (SELECT id FROM votable_objects WHERE event_id LIKE ?)`,
    `DELETE FROM vote_participants WHERE set_id IN (SELECT id FROM vote_sets WHERE event_id LIKE ?)`,
    `DELETE FROM vote_team_markers WHERE set_id IN (SELECT id FROM vote_sets WHERE event_id LIKE ?)`,
    `DELETE FROM votable_objects WHERE event_id LIKE ?`,
    `DELETE FROM vote_sets WHERE event_id LIKE ?`,
    `DELETE FROM admin_audit_log WHERE resource_id LIKE ?`,
    `DELETE FROM events WHERE id LIKE ?`,
  ])
    await run(sql, like);
  await seedEvent(N1, BRAND);
  await seedEvent(N2, BRAND);
  await seedEvent(NB, BRAND_B);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** The same pass with the character at `i` changed: the top bit of its 6-bit value flipped. */
function flipAt(p: string, i: number): string {
  const v = ALPHABET.indexOf(p[i]);
  return p.slice(0, i) + ALPHABET[v ^ 32] + p.slice(i + 1);
}

/** After the refusals the real pass is not burned: it votes, and a repeat counts once. */
async function realPassStillVotesOnce(objectId: string, p: string) {
  expect((await vote(N1, { object_id: objectId, side: 'up', pass: p })).status).toBe(200);
  expect((await vote(N1, { object_id: objectId, side: 'up', pass: p })).status).toBe(200);
  expect(await tallyOf(objectId)).toEqual({ up_count: 1, down_count: 0 });
}

async function nothingWritten(objectId: string) {
  expect(await tallyOf(objectId)).toEqual({ up_count: 0, down_count: 0 });
  expect(await countRows('vote_receipts', 'object_id', objectId)).toBe(0);
}

describe('every tamper of a vote pass is refused', () => {
  test('SECURITY | every character of the pass body and MAC, changed one at a time', async () => {
    const [a] = await openNight(N1);
    const p = await pass(N1);
    const start = p.indexOf('.') >= 0 && p.startsWith('vp1.') ? 4 : p.indexOf('.') + 1;
    let tried = 0;
    const accepted: number[] = [];
    for (let i = start; i < p.length; i++) {
      if (p[i] === '.') continue; // the separator is tried below
      const bad = flipAt(p, i);
      expect(bad).not.toBe(p);
      const res = await vote(N1, { object_id: a, side: 'up', pass: bad });
      tried++;
      if (res.status !== 403 || res.json.code !== 'VOTE_PASS_INVALID') accepted.push(i);
    }
    expect(tried).toBeGreaterThan(100); // a real pass is long; none was skipped
    expect(accepted).toEqual([]);
    await nothingWritten(a);
    await realPassStillVotesOnce(a, p);
  });

  test('SECURITY | the pass cut at every length, lengthened, doubled, or re-joined wrongly', async () => {
    const [a] = await openNight(N1);
    const p = await pass(N1);
    const bads: string[] = [];
    for (let n = 0; n < p.length; n++) bads.push(p.slice(0, n));
    bads.push(p + 'A', p + '.', p + p, p.replace('.', '..'), p.replace('.', ''), `x${p}`);
    const parts = p.split('.');
    if (parts.length >= 3) bads.push([parts[0], parts[2], parts[1]].join('.'));
    const accepted: string[] = [];
    for (const bad of bads) {
      if (bad === p) continue;
      const res = await vote(N1, { object_id: a, side: 'up', pass: bad });
      // An empty pass is a missing field (400); every other change is a forged pass (403).
      const want = bad === '' ? 400 : 403;
      if (res.status !== want || (want === 403 && res.json.code !== 'VOTE_PASS_INVALID')) {
        accepted.push(`${bad.slice(0, 12)}:${res.status}`);
      }
    }
    expect(accepted).toEqual([]);
    await nothingWritten(a);
    await realPassStillVotesOnce(a, p);
  });

  test('a forger cannot burn the real pass: after all the refusals it still votes, once', async () => {
    const [a] = await openNight(N1);
    const p = await pass(N1);
    for (let i = 4; i < p.length; i += 7) {
      if (p[i] === '.') continue;
      await vote(N1, { object_id: a, side: 'up', pass: flipAt(p, i) });
    }
    await nothingWritten(a);
    expect((await vote(N1, { object_id: a, side: 'up', pass: p })).status).toBe(200);
    expect((await vote(N1, { object_id: a, side: 'up', pass: p })).status).toBe(200);
    expect(await tallyOf(a)).toEqual({ up_count: 1, down_count: 0 });
  });
});
