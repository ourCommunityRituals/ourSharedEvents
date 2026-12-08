/**
 * Voting under pressure: many voters at once, one voter many times, a lost
 * answer and a retry, and a close landing in the middle of a burst (OSE ADR-040
 * decisions 1 and 4: one vote per voter per object, once, never lost).
 *
 * Workers-pool layer (miniflare D1). The conditions come from the stock
 * profiles in tests/helpers/stock-conditions.ts, so any flow can reuse them.
 * Staging twin: bruno/ose-api/32, case DEC13 88 (the same vote ten times at once).
 *
 * What it holds, whatever the order the batches land in:
 *   - N distinct voters at once: N receipts, N participants, the tally = N.
 *   - One voter sending the same vote N times at once: ONE receipt, tally 1.
 *   - A lost answer then retries: the tally rose once; every retry says `accepted`.
 *   - A close racing a burst: every counted vote has a receipt, and once
 *     closed (or final) nothing more counts.
 *
 * @born-red | method: injected-fault (dropped `ON CONFLICT DO NOTHING` on the
 *   receipt insert; the one-voter case went red), removed after | date: 2026-12-08
 */

import { env } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { linkVenue } from './helpers/link-venue';
import { atOnce, dropAndRetry, allSame } from './helpers/stock-conditions';
import { castVote } from '../src/lib/vote-cast';
import { voterKey } from '../src/lib/vote-pass';
import { pepperEpoch } from '../src/lib/anon-id-hash';
import {
  adminFinalizeVoteSet,
  closeVoteSet,
  createVoteSet,
  createVotable,
  moveVotable,
  openVoteSet,
} from '../src/lib/vote-sets';

interface TestEnv {
  DB: D1Database;
  TEST_MIGRATION_STATEMENTS: string;
  ANON_ID_HASH_PEPPER: string;
}
const tenv = env as unknown as TestEnv;
const PEPPER = tenv.ANON_ID_HASH_PEPPER;
const EV = 'evt-vconc-a';

const run = (sql: string, ...binds: unknown[]) =>
  tenv.DB.prepare(sql)
    .bind(...binds)
    .run();
const nowIso = () => new Date().toISOString();
async function ok<T>(p: Promise<{ ok: boolean } & T>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(`setup failed: ${JSON.stringify(r)}`);
  return r as T;
}

async function clear(id: string): Promise<void> {
  const sets = `(SELECT id FROM vote_sets WHERE event_id = ?)`;
  await run(`DELETE FROM vote_participants WHERE set_id IN ${sets}`, id);
  await run(`DELETE FROM vote_team_markers WHERE set_id IN ${sets}`, id);
  await run(
    `DELETE FROM vote_receipts WHERE object_id IN (SELECT id FROM votable_objects WHERE event_id = ?)`,
    id
  );
  await run(
    `DELETE FROM vote_tallies WHERE object_id IN (SELECT id FROM votable_objects WHERE event_id = ?)`,
    id
  );
  await run(`DELETE FROM votable_objects WHERE event_id = ?`, id);
  await run(`DELETE FROM vote_sets WHERE event_id = ?`, id);
}

let seq = 0;
const key = async (): Promise<string> =>
  (await voterKey(
    PEPPER,
    `anon_77777777-8888-9999-aaaa-${String(++seq).padStart(12, '0')}`,
    EV
  )) as string;

let objectId = '';
let epoch = '';

async function openNight(): Promise<void> {
  await clear(EV);
  await run(
    `INSERT OR REPLACE INTO events (id, brand_id, title, slug, status, start_date, created_at, updated_at)
     VALUES (?, 'brand-vconc', 'Song night', ?, 'active', date('now'), datetime('now'), datetime('now'))`,
    EV,
    EV
  );
  await linkVenue(tenv.DB, EV);
  await ok(createVoteSet(tenv.DB, EV, 'object'));
  const song = await ok(
    createVotable(tenv.DB, EV, {
      kind: 'song',
      label: 'One',
      booth_id: null,
      group_id: null,
      sort: 0,
    })
  );
  objectId = (song as unknown as { value: { id: string } }).value.id;
  await ok(openVoteSet(tenv.DB, EV, PEPPER, nowIso(), 500));
  await ok(moveVotable(tenv.DB, EV, objectId, 'open', 600, nowIso()));
}

const cast = (k: string, side: 'up' | 'down' = 'up') =>
  castVote(tenv.DB, PEPPER, { eventId: EV, objectId, side, k, epoch, nowMs: Date.now() });

const counts = async () => {
  const t = await tenv.DB.prepare(
    `SELECT up_count, down_count FROM vote_tallies WHERE object_id = ?`
  )
    .bind(objectId)
    .first<{ up_count: number; down_count: number }>();
  const r = await tenv.DB.prepare(`SELECT COUNT(*) AS n FROM vote_receipts WHERE object_id = ?`)
    .bind(objectId)
    .first<{ n: number }>();
  const p = await tenv.DB.prepare(
    `SELECT COUNT(*) AS n FROM vote_participants WHERE set_id = (SELECT set_id FROM votable_objects WHERE id = ?)`
  )
    .bind(objectId)
    .first<{ n: number }>();
  return {
    up: t?.up_count ?? 0,
    down: t?.down_count ?? 0,
    receipts: r?.n ?? 0,
    participants: p?.n ?? 0,
  };
};

beforeAll(async () => {
  for (const stmt of JSON.parse(tenv.TEST_MIGRATION_STATEMENTS) as string[]) {
    try {
      await tenv.DB.prepare(stmt).run();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/duplicate column name|already exists|no such column/.test(msg)) continue;
      throw e;
    }
  }
  epoch = (await pepperEpoch(PEPPER)) as string;
});

beforeEach(openNight);

describe('stock condition: many callers at once', () => {
  test('40 different voters in the same instant: 40 receipts, tally 40, every answer accepted', async () => {
    const keys = await Promise.all(Array.from({ length: 40 }, key));
    const out = await atOnce(40, (i) => cast(keys[i]));
    expect(out.every((o) => o === 'accepted')).toBe(true);
    expect(await counts()).toEqual({ up: 40, down: 0, receipts: 40, participants: 40 });
  });

  test('a mixed burst: 25 up and 15 "not for me" at once, no vote lost or crossed', async () => {
    const keys = await Promise.all(Array.from({ length: 40 }, key));
    await atOnce(40, (i) => cast(keys[i], i < 25 ? 'up' : 'down'));
    expect(await counts()).toEqual({ up: 25, down: 15, receipts: 40, participants: 40 });
  });

  test('SECURITY | one voter sending the same vote 30 times at once counts once', async () => {
    const k = await key();
    const out = await atOnce(30, () => cast(k));
    expect(out.every((o) => o === 'accepted')).toBe(true);
    expect(await counts()).toEqual({ up: 1, down: 0, receipts: 1, participants: 1 });
  });

  test('SECURITY | one voter racing both sides at once counts once, on one side only', async () => {
    const k = await key();
    await atOnce(20, (i) => cast(k, i % 2 ? 'up' : 'down'));
    const c = await counts();
    expect(c.receipts).toBe(1);
    expect(c.up + c.down).toBe(1);
  });
});

describe('stock condition: the answer is lost and the client retries', () => {
  test('the vote counted once; every retry gets the same answer', async () => {
    const k = await key();
    const kept = await dropAndRetry(() => cast(k), 3);
    expect(allSame(kept)).toBe(true);
    expect(kept[0]).toBe('accepted');
    expect(await counts()).toEqual({ up: 1, down: 0, receipts: 1, participants: 1 });
  });
});

/**
 * A database whose batch() waits at a gate: every cast has done its reads and
 * built its statements, and is held at the write. The test closes the set
 * while they wait, then releases them, so the write really lands after the close.
 */
function gated(db: D1Database) {
  let release!: () => void;
  const open = new Promise<void>((r) => (release = r));
  let held = 0;
  const wrapped = new Proxy(db, {
    get(target, prop) {
      if (prop === 'batch') {
        return async (stmts: D1PreparedStatement[]) => {
          held++;
          await open;
          return target.batch(stmts);
        };
      }
      const v = Reflect.get(target, prop) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  }) as D1Database;
  return { db: wrapped, release, held: () => held };
}

describe('stock condition: a close lands in the middle of a burst', () => {
  test('votes held at the write when the set closes are refused and never counted; earlier ones stay', async () => {
    const early = await Promise.all(Array.from({ length: 10 }, key));
    await atOnce(10, (i) => cast(early[i]));
    expect(await counts()).toMatchObject({ up: 10, receipts: 10 });

    const gate = gated(tenv.DB);
    const lateKeys = await Promise.all(Array.from({ length: 12 }, key));
    const inFlight = atOnce(12, (i) =>
      castVote(gate.db, PEPPER, {
        eventId: EV,
        objectId,
        side: 'up',
        k: lateKeys[i],
        epoch,
        nowMs: Date.now(),
      })
    );
    // Wait until every one of the twelve is held at the write.
    for (let n = 0; n < 200 && gate.held() < 12; n++) await new Promise((r) => setTimeout(r, 5));
    expect(gate.held()).toBe(12);
    await ok(closeVoteSet(tenv.DB, EV, nowIso()));
    gate.release();
    const outcomes = await inFlight;

    expect(outcomes.every((o) => o === 'closed')).toBe(true);
    const c = await counts();
    expect(c.up).toBe(10);
    expect(c.receipts).toBe(10);
    expect(c.participants).toBe(10);
  });

  test('a close racing a live burst: accepted answers match counted votes one for one', async () => {
    const keys = await Promise.all(Array.from({ length: 30 }, key));
    const [outcomes] = await Promise.all([
      atOnce(30, (i) => cast(keys[i])),
      closeVoteSet(tenv.DB, EV, nowIso()),
    ]);
    const c = await counts();
    // Each key is fresh and cast once, so accepted == counted == receipts.
    expect(outcomes.filter((o) => o === 'accepted').length).toBe(c.up);
    expect(c.up).toBe(c.receipts);
    expect(await cast(await key())).toBe('closed');
    expect((await counts()).up).toBe(c.up);
  });

  test('finalize after the close, with late casts racing it: the ten counted stay ten', async () => {
    const keys = await Promise.all(Array.from({ length: 20 }, key));
    await atOnce(10, (i) => cast(keys[i]));
    await ok(closeVoteSet(tenv.DB, EV, nowIso()));
    const [late, fin] = await Promise.all([
      atOnce(10, (i) => cast(keys[10 + i])),
      adminFinalizeVoteSet(tenv.DB, EV, nowIso()),
    ]);
    expect(fin.ok).toBe(true);
    expect(late.every((o) => o === 'closed')).toBe(true);
    const final = await tenv.DB.prepare(`SELECT is_final FROM vote_sets WHERE event_id = ?`)
      .bind(EV)
      .first<{ is_final: number }>();
    expect(final?.is_final).toBe(1);
    expect((await counts()).up).toBe(10);
  });
});
