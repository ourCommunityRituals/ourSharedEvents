/**
 * Knockout brackets (OSE-530; the Harbor Cabins bocce weekend).
 *
 * Rules held here:
 *   1. seeds 1 and 2 can meet only in the final; the top seeds get the byes,
 *      and a bye never meets a bye;
 *   2. for every field of 2 to 64 teams, playing every game ends with exactly
 *      one winner, after exactly n - 1 played games, and every other team
 *      loses exactly once;
 *   3. a winner goes through when the score is saved; taking a score back
 *      takes back every later game that depended on it; a tie decides nothing;
 *   4. pools of 4 send their top 2 to Gold and their bottom 2 to Silver, and
 *      cross-seeding keeps two teams of one pool apart in the first round
 *      whenever another order can;
 *   5. a bracket holds entry ids only: a team twice, too few or too many teams
 *      are refused.
 *
 * @born-red OSE-530 | method: one fault at a time, each restored before the
 * next:
 *   1. seedPositions returning seeds in plain order (1, 2, 3, ...): rule 1 red;
 *   2. bracketState counting a result for any pair, not the pair in the game:
 *      rule 3 red;
 *   3. crossSeed taking the first order tried, not the one with fewest clashes:
 *      rule 4 red;
 *   4. buildBracket giving byes to the bottom seeds: rules 1 and 2 red.
 * date: 2026-11-29
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  BRACKET_MAX,
  bracketSize,
  bracketState,
  buildBracket,
  champion,
  crossSeed,
  firstRoundClashes,
  playableGames,
  seedPositions,
  splitPools,
  type BracketResult,
} from '../src/lib/brackets';

const teams = (n: number) =>
  Array.from({ length: n }, (_, i) => `grp_${(i + 1).toString(16).padStart(8, '0')}`);

/** Play the whole bracket, the lower seed number winning when `favourites`, else by `pick`. */
function playOut(seeds: string[], pick: (a: string, b: string) => boolean): BracketResult[] {
  const bracket = buildBracket(seeds);
  const results: BracketResult[] = [];
  for (;;) {
    const open = playableGames(bracketState(bracket, results));
    if (!open.length) return results;
    for (const g of open) {
      const aWins = pick(g.a as string, g.b as string);
      results.push({
        a: g.a as string,
        b: g.b as string,
        score_a: aWins ? 12 : 7,
        score_b: aWins ? 7 : 12,
      });
    }
  }
}

describe('1. seeding', () => {
  it('puts seeds 1 and 2 in opposite halves, at every size', () => {
    for (let size = 2; size <= BRACKET_MAX; size *= 2) {
      const order = seedPositions(size);
      expect([...order].sort((a, b) => a - b)).toEqual(
        Array.from({ length: size }, (_, i) => i + 1)
      );
      expect(order.indexOf(1) < size / 2).toBe(true);
      expect(order.indexOf(2) >= size / 2).toBe(true);
      // Each first-round pair adds up to size + 1: the best meets the worst.
      for (let i = 0; i < size; i += 2) expect(order[i] + order[i + 1]).toBe(size + 1);
    }
  });

  it('gives the byes to the top seeds, and a bye never meets a bye', () => {
    for (let n = 2; n <= BRACKET_MAX; n++) {
      const b = buildBracket(teams(n));
      const first = b.games.filter((g) => g.round === 1);
      const byeSeeds = first
        .filter((g) => g.a.kind === 'bye' || g.b.kind === 'bye')
        .map((g) => (g.a.kind === 'entry' ? g.a.seed : g.b.kind === 'entry' ? g.b.seed : 0));
      expect(byeSeeds.length, `n=${n}`).toBe(bracketSize(n) - n);
      expect([...byeSeeds].sort((a, z) => a - z)).toEqual(
        Array.from({ length: byeSeeds.length }, (_, i) => i + 1)
      );
      expect(first.some((g) => g.a.kind === 'bye' && g.b.kind === 'bye')).toBe(false);
    }
  });

  it('12 teams from 3 pools: 4 byes, so no team plays twice in a round', () => {
    const b = buildBracket(teams(12));
    expect(b.size).toBe(16);
    const state = bracketState(b, []);
    const round1 = state.filter((g) => g.round === 1);
    expect(round1.filter((g) => g.bye)).toHaveLength(4);
    const playing = round1.filter((g) => !g.bye).flatMap((g) => [g.a, g.b]);
    expect(new Set(playing).size).toBe(playing.length);
  });
});

describe('2. every field ends with one winner', () => {
  it('2 to 64 teams, any results: one winner, n - 1 games, each loser loses once', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: BRACKET_MAX }), fc.integer(), (n, salt) => {
        const seeds = teams(n);
        let k = salt;
        const results = playOut(seeds, () => {
          k = (k * 1103515245 + 12345) | 0;
          return (k & 1) === 0;
        });
        const b = buildBracket(seeds);
        const win = champion(b, results);
        expect(win).not.toBeNull();
        expect(results).toHaveLength(n - 1);
        const losses = new Map<string, number>();
        for (const r of results) {
          const loser = r.score_a > r.score_b ? r.b : r.a;
          losses.set(loser, (losses.get(loser) ?? 0) + 1);
        }
        expect(losses.size).toBe(n - 1);
        expect([...losses.values()].every((v) => v === 1)).toBe(true);
        expect(losses.has(win as string)).toBe(false);
      }),
      { numRuns: 300 }
    );
  });

  it('when the better seed always wins, seed 1 wins and meets seed 2 in the final', () => {
    for (let n = 2; n <= BRACKET_MAX; n++) {
      const seeds = teams(n);
      const rank = (e: string) => seeds.indexOf(e);
      const results = playOut(seeds, (a, b) => rank(a) < rank(b));
      const b = buildBracket(seeds);
      expect(champion(b, results)).toBe(seeds[0]);
      const final = bracketState(b, results).at(-1)!;
      expect(new Set([final.a, final.b])).toEqual(new Set([seeds[0], seeds[1]]));
    }
  });
});

describe('3. saving and taking back a score', () => {
  const seeds = teams(8);
  const b = buildBracket(seeds);
  const r1 = bracketState(b, []).filter((g) => g.round === 1);

  it('the winner goes through as soon as the score is saved', () => {
    const g = r1[0];
    const results = [{ a: g.a!, b: g.b!, score_a: 12, score_b: 4 }];
    const next = bracketState(b, results).find((x) => x.id === 'r2g1')!;
    expect(next.a).toBe(g.a);
    expect(next.b).toBeNull();
  });

  it('taking a score back takes back the later games that depended on it', () => {
    const all = playOut(seeds, (a, z) => seeds.indexOf(a) < seeds.indexOf(z));
    expect(champion(b, all)).toBe(seeds[0]);
    // Undo seed 1's first game and save it the other way: seed 8 goes through.
    const first = all.find((r) => r.a === seeds[0] || r.b === seeds[0])!;
    const undone = all.filter((r) => r !== first);
    const state = bracketState(b, undone);
    expect(state.find((x) => x.id === 'r2g1')!.a).toBeNull();
    expect(champion(b, undone)).toBeNull();
    const flipped = [...undone, { a: seeds[0], b: seeds[7], score_a: 3, score_b: 12 }];
    const after = bracketState(b, flipped);
    expect(after.find((x) => x.id === 'r1g1')!.winner).toBe(seeds[7]);
    // Seed 1's later games no longer count: seed 8 is in them now.
    expect(after.find((x) => x.id === 'r2g1')!.winner).toBeNull();
    expect(champion(b, flipped)).toBeNull();
  });

  it('a tie decides nothing', () => {
    const g = r1[0];
    const state = bracketState(b, [{ a: g.a!, b: g.b!, score_a: 9, score_b: 9 }]);
    expect(state[0].winner).toBeNull();
    expect(state.find((x) => x.id === 'r2g1')!.a).toBeNull();
  });

  it('a score saved with the teams the other way round reads right', () => {
    const g = r1[0];
    const state = bracketState(b, [{ a: g.b!, b: g.a!, score_a: 2, score_b: 12 }]);
    expect(state[0]).toMatchObject({ winner: g.a, score_a: 12, score_b: 2 });
  });
});

describe('4. pools into Gold and Silver', () => {
  const pools = (count: number, size = 4) =>
    Array.from({ length: count }, (_, p) =>
      Array.from({ length: size }, (_, i) => `grp_${p}${i}00000`)
    );

  it('4 pools of 4: the top 2 of each to Gold, the bottom 2 to Silver, 8 each', () => {
    const p = pools(4);
    const { gold, silver } = splitPools(p);
    expect(gold).toHaveLength(8);
    expect(silver).toHaveLength(8);
    expect(new Set(gold)).toEqual(new Set(p.flatMap((x) => x.slice(0, 2))));
    expect(new Set(silver)).toEqual(new Set(p.flatMap((x) => x.slice(2))));
    // Pool winners are the top 4 seeds.
    expect(new Set(gold.slice(0, 4))).toEqual(new Set(p.map((x) => x[0])));
  });

  it('3 pools of 4 (12 teams): 6 to Gold and 6 to Silver, with byes', () => {
    const { gold, silver } = splitPools(pools(3));
    expect(gold).toHaveLength(6);
    expect(silver).toHaveLength(6);
    expect(buildBracket(gold).size).toBe(8);
  });

  it('a pool of 3 sends its third team to Silver', () => {
    const p = [...pools(3), ...pools(1, 3).map((x) => x.map((e) => e.replace('grp_0', 'grp_9')))];
    const { gold, silver } = splitPools(p);
    expect(gold).toHaveLength(8);
    expect(silver).toHaveLength(7);
  });

  it('cross-seeding keeps a pool apart in the first round when it can', () => {
    for (let count = 2; count <= 8; count++) {
      for (const size of [3, 4]) {
        const p = pools(count, size);
        for (const places of [
          [1, 2],
          [3, 4],
        ]) {
          const seeds = crossSeed(p, places);
          if (seeds.length < 2) continue;
          const poolOf = seeds.map((s) => p.findIndex((x) => x.includes(s)));
          expect(firstRoundClashes(poolOf), `${count}x${size} ${places}`).toBe(0);
        }
      }
    }
  });
});

describe('5. a bracket holds entries only, in range', () => {
  it('refuses one team, 65 teams, and a team twice', () => {
    expect(() => buildBracket(teams(1))).toThrow(RangeError);
    expect(() => buildBracket(teams(65))).toThrow(RangeError);
    expect(() => buildBracket(['grp_00000001', 'grp_00000001'])).toThrow(RangeError);
  });

  it('a game state carries entry ids, sides and scores, nothing else', () => {
    const state = bracketState(buildBracket(teams(4)), []);
    for (const g of state) {
      expect(Object.keys(g).sort()).toEqual([
        'a',
        'b',
        'bye',
        'id',
        'index',
        'round',
        'score_a',
        'score_b',
        'winner',
      ]);
    }
  });
});
