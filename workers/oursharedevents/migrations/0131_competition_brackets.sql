-- Migration 0131: knockout brackets on a competition (OSE-530, the bocce
-- weekend: round-robin pools, then a Gold and a Silver bracket).
--
-- A bracket is a stage of kind 'knockout'. Its shape is computed from its seed
-- list by src/lib/brackets.ts on every read, and who goes through is computed
-- from the saved results, the same way the standings are. Nothing here stores
-- a winner, so taking a result back also takes back every later game that
-- depended on it, with no second write.
--
--   competition_stages.bracket   which bracket a knockout stage is: 'gold',
--                                'silver' or 'main' (one bracket, no pools).
--                                NULL for a round robin.
--   bracket_seeds                the stage's seed list: seed 1 to 64 and the
--                                entry in it. One entry once per stage.
--   fixtures.bracket_game        the bracket game a fixture plays, as
--                                r<round>g<index> (lib/brackets.ts). NULL for a
--                                round-robin fixture. A later-round game gets
--                                its fixture only once both teams are known, so
--                                fixtures.entry_a and entry_b stay NOT NULL.
--   idx_fixtures_bracket_game    one fixture per bracket game per stage.
--
-- NEVER WHO. A seed is an entry id (a team slot, OSE ADR-040 shape) and a
-- number. No person, no roster, no account. Scores are not counts of people,
-- so the under-5 floor does not apply to them (0125).
--
-- Additive only: two nullable columns, one table, one partial index. No
-- existing row changes.
--
-- Rollback: revert the Worker and leave them. The older Worker reads none of
-- them. See ROLLBACK_PLAN.md, 0131.

ALTER TABLE competition_stages ADD COLUMN bracket TEXT CHECK (bracket IS NULL OR bracket IN ('gold', 'silver', 'main'));

CREATE TABLE IF NOT EXISTS bracket_seeds (
  stage_id  TEXT    NOT NULL REFERENCES competition_stages(id),
  seed      INTEGER NOT NULL CHECK (seed BETWEEN 1 AND 64),
  entry_id  TEXT    NOT NULL REFERENCES competition_entries(id),
  PRIMARY KEY (stage_id, seed),
  UNIQUE (stage_id, entry_id)
);

ALTER TABLE fixtures ADD COLUMN bracket_game TEXT CHECK (bracket_game IS NULL OR (bracket_game GLOB 'r[1-6]g[1-9]*' AND length(bracket_game) <= 6 AND substr(bracket_game, 4) NOT GLOB '*[^0-9]*'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_fixtures_bracket_game ON fixtures(stage_id, bracket_game) WHERE bracket_game IS NOT NULL;
