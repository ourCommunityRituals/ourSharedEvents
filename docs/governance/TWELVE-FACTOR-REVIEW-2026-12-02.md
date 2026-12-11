# Twelve-factor governance gates review (OSE-2275), 2026-12-02

> **Superseded.** This review is kept as a record only. It was not a gated CCR and its 92% is a self-assessment. The gated CCR of 2026-12-10 (`.claude/outputs/CCR-twelve-factor-gates-2026-12-10.md`) replaces it, and the current statuses are in `twelve-factor-rules.json` and `TWELVE-FACTOR.md`. Do not cite this score.

[Claude] ran this. [Matt] asked for it on 2026-12-01: define twelve-factor governance, enforce it through CI/CD, verify with CCR and blue/red teaming. Security detail from the blue and red seats is kept in the private security repo; this file names fixes, not weaknesses.

## Method (read this first)

This is a CCR-style review, not a gated CCR worksheet, which is why it lives here and not in `.claude/outputs`. Two things fall short of the CCR protocol, and the score should be read with them in mind:

- One reviewer ([Claude]) ran every loop, taking each role's lens in turn. No separate role agents ran, so the Team line below names lenses, not agents that reviewed.
- Fixes went in between loops. The protocol runs all loops on an unchanged subject, so these loop scores show progress, not independent confirmation.

The 92% is a self-assessment. A gated CCR, with the role agents run on the final commit and nothing changed between loops, is still owed before this counts toward the 95% gate.

## Verdict

| | Value |
| --- | --- |
| System score (this change) | **92%** |
| Assessment confidence | 85% |
| Gate (95%) | **Not passed.** Four Low findings can only close after merge (they need a main run, a deploy or an owner token). See the human gate. |
| Classification | Architecture change (deploy path) → 5 loops |

A CCR score is a signal, never permission. Merging, required checks and any deploy stay with the owner.

## Scope

In: R0 Build release and R0 Release verify jobs; the deploy jobs' download, verify and `--no-bundle` deploy; `release-bundle.mjs`, `deps-resolved.mjs`, `config-literals.mjs`, `release-drift.mjs`, `release-smoke.sh`; the @ocr/flags requirement in the hub staging script; `twelve-factor-drift.yml`; the rules registry and page; the new and changed tests; the ourWKRP version stamp, smoke check and observability (ourWKRP PR #160).

Out: whether production meets twelve-factor today (it does not: 12F-X, listed as a gap), the production catch-up (OSE-1511), alerting (OSE-1603), and the npm advisories that turned the Dependency Vulnerability Audit red on 2 Dec (glob, minimatch, ws; no dependency changed in this PR, main passed the same audit at 12:23 on 1 Dec before those advisories landed).

## Loops

Lenses taken in every loop (one reviewer, not separate agents): PO, Lead BE Architect, Sr SDET/SRE, DevOps Mgr, Sr Automation QA, Dr of Security.

### Loop 1: surface

- Critical: the most dangerous assumption is that a `wrangler deploy --no-bundle` of the dry-run output uploads what a normal deploy uploads. Checked: `promote-check` dry-runs the exact command for both environments and compares the upload set byte for byte (11 modules, identical).
- Conservative: if the bundle ever differs by environment, build-once is wrong. Checked: R0 fails unless the staging and production bundles are byte-identical; a planted per-environment `define` turned it red.
- Recursive: running the whole root suite found 18 existing tests broken by the change (pinned deploy command, the hub fixture without @ocr/flags, supersede's needs, branch-protection contract, ci-integrity baseline, an unclassified mention). All fixed with reasons. The new wiring test's own planted fault was found to mutate the wrong step and pass for the wrong reason; fixed.
- Score: 75% (open: deploy path unproven at runtime High, drift unproven Low, ratchet is text-based Low, ourWKRP unproven Low, wiring-test detector gap High → fixed in loop).

### Loop 2: pressure

- Critical: does the release check bind what ships to what R0 built? The blue and red seats pressed this. Fix: R0 publishes the bundle digest as a job output and both deploy jobs verify against it (`--expect-digest`), alongside the commit check.
- Conservative: an unset job output must fail, not pass. Checked: an empty, short or malformed pin fails (unit tests, self-test).
- Recursive: score rose as the fix landed with born-red tests.
- Score: 87%.

### Loop 3: confirmation

- Critical: the deploy jobs only run on main, so download, commit check and digest pin would first run for real on a staging deploy. Fix: `R0 Release verify (download path)` runs those steps on every pull request.
- Conservative: if R0 fails, nothing deploys. Checked by the wiring test: T1 staging, production and supersede need R0; verify sits between download and Deploy with no `if` or `continue-on-error`; no deploy command builds from source.
- Score: 90%.

### Loop 4: ourWKRP and drift

- Critical: does `--var WORKER_VERSION:…` override `[env.production.vars]`? Proven locally: `wrangler dev --env production --var WORKER_VERSION:prod-b3a5c11-20261202` answered `/health` with that version, and `versionMatches` accepted it. Not proven on a live deploy (Low, C4).
- Conservative: the drift job holds no deploy credential; it asks for a new D1 read token. Without it, it reads "unknown" and, in block mode, fails. Never run (main only, token missing): Low, C2.
- Score: 91%.

### Loop 5: blue team on the pipeline as a whole

- Supply chain: every new action is pinned by SHA; no new dependency; the hub is staged from the pinned merged commit with a transient read header.
- Secrets: the hub read token stays step-scoped in R0, as in the existing gate job. The release verify job and the smoke hold no credential. The drift job uses a read-only token, not the deploy token.
- Permissions: the workflow stays `contents: read`.
- Score: 92%. Confidence held at 85% (no drop between loops).

### Loop 6: reviewer findings on the pull requests

- [Agent] An automated reviewer raised six items on #1686 and #160. Each was checked against the code; all six were real and are fixed with born-red tests.
- The gate reconciler did not count a red R0 as an upstream failure (R1). The contract test counted a check named only in a comment (R2). The swallow detector missed `|| :` (R3). The drift measure used deploy age, not lag behind main (R4). The ourWKRP smoke did not check the env /health reports (R5). One ourWKRP logging item is recorded privately (R6).
- A second pass after the pull request opened for review raised three more, all real and fixed: R7 to R9.
- Score: held at 92%. Findings fixed in a loop do not count against it. Confidence held at 85%.

## Findings register

| Id | Finding | Weight | Status |
| --- | --- | --- | --- |
| W1 | Wiring test's planted fault mutated the wrong step | High 10 | Fixed, loop 1 |
| E1 | 18 existing tests broken by the change | High 10 | Fixed, loop 1 |
| P1 | Release check did not tie the artifact to R0's own digest | High 10 | Fixed, loop 2 (digest pin) |
| P2 | Download and verify path first exercised on a staging deploy | Medium 5 | Fixed, loop 3 (R0 Release verify) |
| R1 | Reconciler ignored a red R0 as an upstream signal | Medium 5 | Fixed, loop 6 |
| R2 | Contract counted a check named only in a comment | Medium 5 | Fixed, loop 6 (parsed run steps) |
| R3 | Swallow detector missed `\|\| :` | Medium 5 | Fixed, loop 6 |
| R4 | Drift measured deploy age, not lag behind main | Medium 5 | Fixed, loop 6 (git lag) |
| R5 | ourWKRP smoke did not check the env /health reports | Medium 5 | Fixed, loop 6 (#160) |
| R6 | ourWKRP logging item (detail in the private record) | High 10 | Fixed, loop 6 (#160) |
| R7 | A red R0 excused skips outside the staging chain | High 10 | Fixed (R0 explains only staging-chain skips) |
| R8 | Wiring test did not catch a swallowed release verify | High 10 | Fixed (planted cases on all three verify jobs) |
| R9 | Rollbackability listed as enforced; its check never fails | Medium 5 | Fixed (marked report-only, gap recorded) |
| C1 | The remote upload of `--no-bundle` is proven by dry-run only | Low 2 | Open until the first staging deploy after merge |
| C2 | Drift job never run (main only, needs the D1 read token) | Low 2 | Open until the owner creates the token and it runs |
| C3 | The domain ratchet matches text; it stops accidents, not deliberate hiding | Low 2 | Open, proposed as accepted risk |
| C4 | ourWKRP version stamp and smoke check proven locally, not on a live deploy | Low 2 | Open until the first ourWKRP staging deploy after merge |

Score: 100 − (2 + 2 + 2 + 2) = **92%**.

## Before shipping

1. Required checks green on PR #1686 and #160. The Dependency Vulnerability Audit is red for advisories unrelated to this change; it needs its own fix or a dated exception (OSE-1489).
2. Owner merges. Commit sequence: OSE #1686, then ourWKRP #160 (independent).
3. After merge, the first main run closes C1 (staging deploy from the release) and the ourWKRP staging deploy closes C4. Expected score then: 96%.
4. Owner adds R0 Build release and R0 Release verify to required checks, creates the D1 read token (closes C2 when it runs: 98%), and decides on C3.

## Human gate

1. Accept C3 (text-based domain ratchet) as a known limit, or ask for a source-level check?
2. Merge both draft PRs once required checks are green?
3. Make the two R0 jobs required checks on main?
4. Create a Cloudflare token with D1 read only, saved as `CLOUDFLARE_API_TOKEN_D1_READ`?
5. Who fixes the new npm advisories (glob, minimatch, ws), which now block every PR?
6. Run a gated CCR with the role agents on the final commit before merge?
