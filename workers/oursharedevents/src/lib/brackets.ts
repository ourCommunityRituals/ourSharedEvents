/**
 * Knockout brackets (OSE-530; the Harbor Cabins bocce weekend).
 *
 * Pure: no env, no DB. A bracket is built from a list of seeded entries, and
 * its state is computed from the results on every read, the same way the
 * standings are (lib/competitions.ts). Nothing here stores a winner: a winner
 * is whoever won the game's saved result, so taking a result back (undo) takes
 * back every later game that depended on it, with no second write.
 *
 * The usual bocce shape (owner, 2026-11-27): round-robin pools first, so every
 * team gets games; then the top 2 of each pool go to a Gold bracket and the
 * rest to a Silver bracket. `splitPools` makes those two seed lists from the
 * pool tables, cross-seeded so two teams from one pool do not meet in the
 * first round when that can be avoided.
 *
 * Teams are entry ids and nothing else: a bracket holds no person, and a
 * game's score is not a count of people.
 */

/** A side of a game: a seeded entry, the winner of an earlier game, or nobody (a bye). */
export type BracketSlot =
  | { kind: 'entry'; entry: string; seed: number }
  | { kind: 'winner'; game: string }
  | { kind: 'bye' };

export interface BracketGame {
  /** `r<round>g<index>`, both from 1. Stable for a given bracket size. */
  id: string;
  round: number;
  index: number;
  a: BracketSlot;
  b: BracketSlot;
}

export interface Bracket {
  size: number;
  rounds: number;
  games: BracketGame[];
}

/** A saved score of one game, by the entries that played it. */
export interface BracketResult {
  a: string;
  b: string;
  score_a: number;
  score_b: number;
}

export interface GameState {
  id: string;
  round: number;
  index: number;
  /** The entry in each side, or null while the earlier game is unplayed. */
  a: string | null;
  b: string | null;
  /** True when one side is a bye: the other side goes through without playing. */
  bye: boolean;
  /** The entry that goes through, or null while undecided. */
  winner: string | null;
  score_a: number | null;
  score_b: number | null;
}

export const BRACKET_MIN = 2;
export const BRACKET_MAX = 64;

/** The smallest power of two that holds `n` entries. */
export function bracketSize(n: number): number {
  let size = 1;
  while (size < n) size *= 2;
  return size;
}

/**
 * Seed numbers in bracket order, so seed 1 and seed 2 can meet only in the
 * final: [1, 2] → [1, 4, 2, 3] → [1, 8, 4, 5, 2, 7, 3, 6] → ...
 */
export function seedPositions(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
}

/**
 * The bracket for `seeds` (entry ids, best first). Seeds past the field are
 * byes, so the top seeds get them, and a bye never meets a bye.
 */
export function buildBracket(seeds: readonly string[]): Bracket {
  if (seeds.length < BRACKET_MIN || seeds.length > BRACKET_MAX)
    throw new RangeError(`A bracket takes ${BRACKET_MIN} to ${BRACKET_MAX} teams`);
  if (new Set(seeds).size !== seeds.length) throw new RangeError('A team is in the bracket twice');
  const size = bracketSize(seeds.length);
  const rounds = Math.log2(size);
  const slot = (seed: number): BracketSlot =>
    seed <= seeds.length ? { kind: 'entry', entry: seeds[seed - 1], seed } : { kind: 'bye' };
  const order = seedPositions(size);
  const games: BracketGame[] = [];
  for (let i = 0; i < size / 2; i++) {
    games.push({
      id: `r1g${i + 1}`,
      round: 1,
      index: i + 1,
      a: slot(order[2 * i]),
      b: slot(order[2 * i + 1]),
    });
  }
  for (let r = 2; r <= rounds; r++) {
    const count = size / 2 ** r;
    for (let i = 0; i < count; i++) {
      games.push({
        id: `r${r}g${i + 1}`,
        round: r,
        index: i + 1,
        a: { kind: 'winner', game: `r${r - 1}g${2 * i + 1}` },
        b: { kind: 'winner', game: `r${r - 1}g${2 * i + 2}` },
      });
    }
  }
  return { size, rounds, games };
}

/**
 * Who plays and who goes through, from the saved results. A result counts
 * only for the two entries now in the game, so after an earlier result is
 * taken back, a later result between other teams no longer counts. A tie
 * decides nothing: a knockout game needs a winner.
 */
export function bracketState(bracket: Bracket, results: readonly BracketResult[]): GameState[] {
  const byPair = new Map<string, BracketResult>();
  for (const r of results) byPair.set(pairKey(r.a, r.b), r);
  const winners = new Map<string, string | null>();
  const out: GameState[] = [];
  const side = (s: BracketSlot): string | null | 'bye' =>
    s.kind === 'entry' ? s.entry : s.kind === 'bye' ? 'bye' : (winners.get(s.game) ?? null);
  for (const g of bracket.games) {
    const a = side(g.a);
    const b = side(g.b);
    const bye = a === 'bye' || b === 'bye';
    let winner: string | null = null;
    let score_a: number | null = null;
    let score_b: number | null = null;
    if (bye) {
      winner = a === 'bye' ? (b === 'bye' ? null : b) : a;
    } else if (a && b) {
      const r = byPair.get(pairKey(a, b));
      if (r) {
        [score_a, score_b] = r.a === a ? [r.score_a, r.score_b] : [r.score_b, r.score_a];
        winner = score_a > score_b ? a : score_b > score_a ? b : null;
      }
    }
    winners.set(g.id, winner);
    out.push({
      id: g.id,
      round: g.round,
      index: g.index,
      a: a === 'bye' ? null : a,
      b: b === 'bye' ? null : b,
      bye,
      winner,
      score_a,
      score_b,
    });
  }
  return out;
}

/** The bracket's winner, or null while the final is unplayed. */
export function champion(bracket: Bracket, results: readonly BracketResult[]): string | null {
  const state = bracketState(bracket, results);
  return state[state.length - 1]?.winner ?? null;
}

/** The games that can be played now: both teams known, no result yet. */
export function playableGames(state: readonly GameState[]): GameState[] {
  return state.filter((g) => !g.bye && g.a && g.b && g.winner === null && g.score_a === null);
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** One pool's table, best first, as entry ids. */
export type PoolTable = readonly string[];

/**
 * Seeds for one bracket from the pools: every team in `places` (1 = pool
 * winner), the better place first. Within a place, pools keep their order for
 * the first place, and each later place is rotated so a pool's teams do not
 * meet in the first round when another order avoids it.
 */
export function crossSeed(pools: readonly PoolTable[], places: readonly number[]): string[] {
  const tiers = [...places]
    .sort((x, y) => x - y)
    .map((p) => pools.map((pool, i) => ({ pool: i, entry: pool[p - 1] })).filter((t) => t.entry));
  let seeds: { pool: number; entry: string }[] = [];
  for (const tier of tiers) {
    if (!seeds.length) {
      seeds = [...tier];
      continue;
    }
    let best: typeof seeds = [];
    let bestClash = Infinity;
    for (let shift = 0; shift < Math.max(1, tier.length); shift++) {
      for (const reverse of [true, false]) {
        const rotated = tier.slice(shift).concat(tier.slice(0, shift));
        const candidate = seeds.concat(reverse ? rotated.reverse() : rotated);
        const clash = firstRoundClashes(candidate.map((c) => c.pool));
        if (clash < bestClash) {
          best = candidate;
          bestClash = clash;
        }
      }
    }
    seeds = best;
  }
  return seeds.map((s) => s.entry);
}

/** How many first-round games pair two teams of one pool, for seeds given by pool. */
export function firstRoundClashes(poolOfSeed: readonly number[]): number {
  if (poolOfSeed.length < 2) return 0;
  const size = bracketSize(poolOfSeed.length);
  const order = seedPositions(size);
  let clash = 0;
  for (let i = 0; i < size; i += 2) {
    const a = poolOfSeed[order[i] - 1];
    const b = poolOfSeed[order[i + 1] - 1];
    if (a !== undefined && b !== undefined && a === b) clash++;
  }
  return clash;
}

/**
 * The Gold and Silver seed lists from the pool tables: the top `goldPlaces`
 * of each pool to Gold, every place after that to Silver (owner, 2026-11-27:
 * top 2 to Gold, bottom 2 to Silver, in pools of 4). A pool of 3 sends its
 * third team to Silver.
 */
export function splitPools(
  pools: readonly PoolTable[],
  goldPlaces = 2
): { gold: string[]; silver: string[] } {
  const deepest = Math.max(0, ...pools.map((p) => p.length));
  const range = (from: number, to: number) =>
    Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
  return {
    gold: crossSeed(pools, range(1, goldPlaces)),
    silver: crossSeed(pools, range(goldPlaces + 1, deepest)),
  };
}
