---
ccr: 1
class: governance
requested_loops: 5
loops_run: 5
team: extended
gate: stop
cumulative_score: 0
system_score: 0
unresolved: { regulatory: 0, security_critical: 1, critical: 3, high: 6, medium: 29, low: 11 }
pr: 1779
subject_sha: '11ccbc75384cf04f53438f36c45967b51a927b58' # pragma: allowlist secret (a git commit id, not a secret)
---

# CCR: twelve-factor gates in OSE CI/CD (2026-12-10)

Part of OSE-2275. The owner asked "Run the CCR" on the merged twelve-factor (12F) gates. This is the full five-loop run that the Dec 2 review (docs/governance/TWELVE-FACTOR-REVIEW-2026-12-02.md) said was still owed.

## Verdict

| Measure               | Result                                                                             |
| --------------------- | ---------------------------------------------------------------------------------- |
| System score          | **0%** (one unresolved Security Critical floors it; flat weights total 287 points) |
| Cumulative score      | 0%                                                                                 |
| Assessment confidence | 70% (see Loop 5)                                                                   |
| Gate                  | **STOP**                                                                           |
| Loops run             | 5 of 5, extended team, nothing changed between loops (owner ruling)                |

The gates are real on the staging path: build once is proven at runtime (R0 builds, T1 verifies the digest and deploys the same bytes with `--no-bundle`), the hub pin fails closed, the reconciler fails closed on a cancelled R0, and 143 of 143 12F tests pass. They are not yet gates you can lean on for production: several checks pass when there is nothing to check, most check failure paths have never been seen failing, the production leg has never run, and the documents claim more than the checks prove.

## What was reviewed (scope)

In scope, at main 11ccbc7:

- Everything PR #1686 (merged as 80e3d17) and PR #1712 (merged as adc32a7) added or changed: `.github/workflows/oursharedevents-ci.yml` (R0 build and verify, deploy jobs, reconciler wiring), `.github/workflows/twelve-factor-drift.yml`, `.ci-integrity-baseline.json`, `docs/governance/TWELVE-FACTOR.md`, `twelve-factor-rules.json`, `twelve-factor-baseline.json`, `TWELVE-FACTOR-REVIEW-2026-12-02.md`, `scripts/assert-gate-execution.mjs`, `scripts/ci-stage-ocr-workspace.sh`, `scripts/ci/{config-literals,deps-resolved,release-bundle,release-drift}.mjs`, `scripts/ci/release-smoke.sh`, and the 12F tests and test edits.
- The checks the 12F registry names (env-parity, release-rollbackability, check-binding-placeholders, deployed-bindings, migration-dry-run, log-redaction).
- The 12F claims against 12factor.net and the repo's own rules (AGENTS.md, CLAUDE.md, the CCR protocol, security policy docs).

Out of scope: the app's feature code (except where a 12F claim depends on it), the hub repo (no read access), other OCR repos, live services. Runtime evidence came from CI run records and logs read through the GitHub API, and from local scripts and tests run on copies. Nothing was deployed and no live service was called; local wrangler runs tried to reach Cloudflare telemetry and were refused by the network proxy.

Not readable (HTTP 403): environment protection rules and secrets, classic branch protection, artifact retention settings, the hub repo's checks.

## Loop 1

Team: dr-of-security, role-backend-architect, role-frontend-integration, role-design-fe, role-qa-automation, role-sdet-sre, role-devops, role-data-scientist, role-product-owner
Critical layer: what is true versus assumed. Three subagents ran the nine lenses in groups (security/devops/SRE, QA/backend/data, product/frontend/design), merged once.
Score: 8%

Raised F1 to F16. The heaviest: a coverage gap in the wiring test that guards build once (F1, detail private); R0 is not a required check (F2); drift measures nothing for production (F3); the rules contract cannot verify "enforced" (F4); the pipeline board leaves R0 out (F5). Proven sound: staging build once (run 47470494411), the hub pin, the digest maths, deploy jobs needing R0. The loop scored 5% at the time on flat weights; Loop 5 recalculated it at 8% after merges and modifiers.

## Loop 2

Team: dr-of-security, role-backend-architect, role-frontend-integration, role-design-fe, role-qa-automation, role-sdet-sre, role-devops, role-data-scientist, role-product-owner
Conservative layer: assume the worst case. Pressure on Loop 1's findings and new worst-case failures.
Score: 0%

F6 rose to High (the first production build-once run will be the riskiest catch-up deploy, and rollback has never been practised). F16 was withdrawn (the hub pin is already a full sha in the manifest). New: deploy jobs apply database migrations before they download and verify the release (G1); coverage gaps in two 12F checks (G2, G3, detail private); drift "block" mode blocks nothing (G9); the owner checklist is incomplete and unverified (G10); production configuration is never rendered before shipping (G11).

## Loop 3

Team: dr-of-security, role-backend-architect, role-frontend-integration, role-design-fe, role-qa-automation, role-sdet-sre, role-devops, role-data-scientist, role-product-owner
Adversarial layer: the red seat tried to ship unverified bytes, or make a 12F check report green while the property is false, using copies and planted inputs only.
Score: 37%

New: a deploy-path trust boundary rated Security Critical, provisional on settings the review could not read (H1); a review gap for changes to gates (H2, detail private); the failure paths of the 12F checks are not proven by tests (H3, detail private); release triggers are invisible to the reconciler and board (H4). Hand-picked mutation testing killed 35 of 69 non-equivalent mutants in the 12F scripts. Attacks the gates caught: no event-field injection into scripts, all actions sha-pinned, release tags admin-only, artifact swap caught by the digest, ratchet raise caught when the base comparison runs.

## Loop 4

Team: dr-of-security, role-backend-architect, role-frontend-integration, role-design-fe, role-qa-automation, role-sdet-sre, role-devops, role-data-scientist, role-product-owner
Compliance layer: the gates against 12factor.net as written, NIST SSDF, SLSA, OpenSSF Scorecard (from knowledge, not fetched), and the repo's own written rules.
Score: 1%

Against 12factor.net, four factors are redefined (I, VII, VIII, IX) and five narrowed (II partly, III, V, X, XII); none is fully met by a check that can fail. SLSA Build level is L0 (no provenance). Both 12F pull requests merged with no approving review, and #1686 merged without the CCR its own rules require (I3). Process note: the frontend and design lenses for this loop ran after Loop 5, as an addendum; their three findings (D1 to D3) were not seen by Loop 5.

## Loop 5

Team: dr-of-security, role-backend-architect, role-frontend-integration, role-design-fe, role-qa-automation, role-sdet-sre, role-devops, role-data-scientist, role-product-owner
Recursive layer: a fresh reviewer re-checked the heaviest findings, looked for double counting, applied the protocol's modifiers and judged the review's honesty.
Score: 89.5%

Upheld at runtime: F1, G2, G3, H2. Lowered on evidence: F2 (fails safe), F3 (already labelled report-only), G1 (same state a failed deploy already leaves), I1 and I2 (the repo did not claim 12factor.net conformance; the app red team is outside 12F scope). Merged as duplicates: F4 into F8, F5 into H4, I8 into I3, and H7, H8, H12, H13, H14, G13, I4 into H3. New: J1, J2. Honesty corrections: I3's check run was green with a warning, not red; one Loop 3 sub-claim about a full test suite run was partial; the mutation rate is a sample, not a bound. Assessment confidence 70%: most heavy findings reproduced, but the facts H1 turns on are unreadable, the production leg has never run, and every seat is the same model, including the agent that opened #1712.

## Findings register

Findings marked "Detail private" describe a weakness; their detail is held outside this public repo and only the title and owner-level fix appear here.

| ID  | Finding                                                                                                                                                                                                            | Severity          | Status                | Evidence                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- | --------------------- | -------------------------------------- |
| H1  | Deploy-path trust boundary (detail private). Drops to Critical if the owner confirms the environment settings in the human gate                                                                                    | Security Critical | open, provisional     | runtime (staging), settings unreadable |
| F1  | Build-once wiring test coverage (detail private)                                                                                                                                                                   | Critical          | open                  | runtime harness                        |
| H2  | Review requirement for changes to gates (detail private)                                                                                                                                                           | Critical          | open                  | PR records, protection JSON            |
| H3  | Failure paths of the 12F checks are not proven by tests; includes placeholder check, literal-scan scope, drift CLI, parity CLI, rollbackability edges, flags requirement, the pyramid's empty top (detail private) | Critical          | open                  | mutation runs                          |
| F6  | Production build-once leg has never run; first use will be the catch-up deploy; rollback never practised                                                                                                           | High              | open                  | runtime (no prod runs, drill 0 runs)   |
| F8  | Registry and docs claim "enforced" for checks that cannot fail; counts and statuses stale                                                                                                                          | High              | open                  | source                                 |
| G2  | Dependency-resolution check coverage (detail private)                                                                                                                                                              | High              | open                  | runtime                                |
| G3  | Environment parity check coverage (detail private)                                                                                                                                                                 | High              | open                  | runtime                                |
| H4  | Reconciler and pipeline board expect only S0 and T0 on release triggers and leave out R0                                                                                                                           | High              | open                  | runtime (planted results)              |
| I3  | Required CCR for #1686 not done; worksheet moved outside the checked folder; #1712 changed a 12F check without one                                                                                                 | High              | open                  | PR and commit records                  |
| F2  | R0 build and verify are not required checks                                                                                                                                                                        | Medium            | open                  | source                                 |
| F3  | Drift measures nothing for production                                                                                                                                                                              | Medium            | open                  | runtime run 48555884656                |
| F7  | Host-literal ratchet counts hosts, not which hosts                                                                                                                                                                 | Medium            | open                  | source and mutants                     |
| F10 | Client test site rebuilds the Worker instead of using the release                                                                                                                                                  | Medium            | open                  | source                                 |
| F11 | Deployed-bindings check runs on staging only                                                                                                                                                                       | Medium            | open                  | source                                 |
| G1  | Deploy jobs apply migrations before downloading and verifying the release                                                                                                                                          | Medium            | open                  | runtime job 149459143579               |
| G5  | Rollbackability report prints an all-clear on unrecognised input                                                                                                                                                   | Medium            | open                  | runtime                                |
| G6  | Rollback drill can change staging between deploy and tests                                                                                                                                                         | Medium            | open                  | source                                 |
| G7  | Worker ships an in-repo copy of a shared package that differs from the pinned copy                                                                                                                                 | Medium            | open                  | runtime diff                           |
| G8  | Migration drift is measured one way only and never between environments                                                                                                                                            | Medium            | open                  | source                                 |
| G9  | Drift "block" mode does not block anything                                                                                                                                                                         | Medium            | open                  | source                                 |
| G10 | Owner checklist incomplete, unordered and unverified                                                                                                                                                               | Medium            | open                  | source and self-test                   |
| G11 | Production configuration never rendered before or after a production deploy                                                                                                                                        | Medium            | open                  | source                                 |
| H5  | Staging lock admission (detail private)                                                                                                                                                                            | Medium            | open                  | source                                 |
| H6  | Release digest proves transit, not provenance; build runs install scripts, no attestation                                                                                                                          | Medium            | open                  | source                                 |
| H9  | 12F-XI retention and JSON-line claims unchecked                                                                                                                                                                    | Medium            | open                  | runtime plant                          |
| H10 | 12F-XII dry run is opt-in per migration                                                                                                                                                                            | Medium            | open                  | source                                 |
| H11 | Script provenance on one page (detail private)                                                                                                                                                                     | Medium            | open                  | source                                 |
| I1  | Factors redefined or narrowed without naming the deviation                                                                                                                                                         | Medium            | open                  | 12factor.net fetched                   |
| I2  | No red-team process covers the gates; nothing closed after re-attack                                                                                                                                               | Medium            | open                  | runtime run 48635951538                |
| I5  | Gate code outside the blocking SAST paths                                                                                                                                                                          | Medium            | open                  | source                                 |
| I6  | No release ledger: 30-day artifact, no tags or releases                                                                                                                                                            | Medium            | open                  | source                                 |
| I7  | Unpinned tool run in a required job                                                                                                                                                                                | Medium            | open                  | source                                 |
| I9  | #1686 merged on stale CI and broke main for about 14 hours                                                                                                                                                         | Medium            | open                  | runtime runs 47341928290, 47391946943  |
| I10 | Registry rules have no owner, ticket or review date                                                                                                                                                                | Medium            | open                  | source                                 |
| I11 | New read token named in the 12F docs is not in the secrets manifest                                                                                                                                                | Medium            | open                  | source                                 |
| J1  | 12F-III baseline integrity (detail private)                                                                                                                                                                        | Medium            | open                  | runtime                                |
| D1  | Shared package acceptance check (detail private)                                                                                                                                                                   | Medium            | open                  | source                                 |
| D2  | Design and accessibility invariants not checked on the release bytes before production                                                                                                                             | Medium            | open                  | runtime run 48515966839                |
| F12 | Verify CLI accepts some edge inputs                                                                                                                                                                                | Low               | open                  | runtime                                |
| F13 | Upload tool is not built once                                                                                                                                                                                      | Low               | open                  | source                                 |
| F14 | Drift parser reads two edge cases as healthy                                                                                                                                                                       | Low               | open                  | runtime                                |
| F15 | Release smoke checks /health only                                                                                                                                                                                  | Low               | open                  | source                                 |
| G12 | Drift lag uses committer time                                                                                                                                                                                      | Low               | open                  | source                                 |
| G14 | Drift lag counts commits CI never deploys                                                                                                                                                                          | Low               | open                  | runtime                                |
| H15 | 12F-VIII "same shape" is config only, not behaviour                                                                                                                                                                | Low               | open                  | runtime plant                          |
| I12 | Post-merge records missing (role-state, Linear evidence, ADR)                                                                                                                                                      | Low               | open                  | source                                 |
| I13 | CCR protocol text contradicts the owner ruling on loops                                                                                                                                                            | Low               | open                  | source                                 |
| J2  | Release records the bundle but not the configuration it ships with                                                                                                                                                 | Low               | open                  | source                                 |
| D3  | A rule says a shared asset is served; no route serves it                                                                                                                                                           | Low               | open                  | source                                 |
| F4  | Merged into F8                                                                                                                                                                                                     | Medium            | withdrawn (duplicate) | Loop 5                                 |
| F5  | Merged into H4                                                                                                                                                                                                     | High              | withdrawn (duplicate) | Loop 5                                 |
| F9  | Merged into H3                                                                                                                                                                                                     | Medium            | withdrawn (duplicate) | Loop 3                                 |
| F16 | Hub pin missing from manifest: not a defect                                                                                                                                                                        | Low               | withdrawn             | Loop 2                                 |
| G4  | Merged into H1                                                                                                                                                                                                     | Medium            | withdrawn (duplicate) | Loop 3                                 |
| G13 | Merged into H3                                                                                                                                                                                                     | Low               | withdrawn (duplicate) | Loop 5                                 |
| H7  | Merged into H3                                                                                                                                                                                                     | Medium            | withdrawn (duplicate) | Loop 5                                 |
| H8  | Merged into H3                                                                                                                                                                                                     | Medium            | withdrawn (duplicate) | Loop 5                                 |
| H12 | Merged into H3                                                                                                                                                                                                     | Low               | withdrawn (duplicate) | Loop 5                                 |
| H13 | Merged into H3                                                                                                                                                                                                     | Low               | withdrawn (duplicate) | Loop 5                                 |
| H14 | Merged into H3                                                                                                                                                                                                     | Low               | withdrawn (duplicate) | Loop 5                                 |
| I4  | Merged into H3                                                                                                                                                                                                     | Medium            | withdrawn (duplicate) | Loop 5                                 |
| I8  | Merged into I3                                                                                                                                                                                                     | Medium            | withdrawn (duplicate) | Loop 5                                 |

Score arithmetic (flat weights): Security Critical 1 x 15 = 15; Critical 3 x 15 = 45; High 6 x 10 = 60; Medium 29 x 5 = 145; Low 11 x 2 = 22. Total 287. 100 - 287 is below zero, and the open Security Critical floors the score at 0% in any case. With the protocol's loop-position and environment modifiers the total is about 365. Regulatory: none; no legal or regulatory duty was found, and SSDF, SLSA and Scorecard are voluntary here.

## Solutioning

95% means at most 5 points open: every Security Critical, Critical and High row closed, and nearly every Medium. That is a programme of several pull requests, not one. Proposed order, each wave its own draft PR with its own CCR where it touches a governed path:

1. Owner settings (no code; owner only): answer the H1 question below; require one approving review on main, at least for `.github/`, `scripts/ci/`, the 12F tests, `docs/governance/` and the integrity baseline (H2); make R0 build and verify required through the protection JSON and the apply script, not the settings page alone (F2, G10).
2. Prove the checks can fail (H3, F1, G2, G3, J1, G5, F12, F14): failure-path tests for every 12F command, the 12F scripts added to mutation testing, and the private fixes for F1, G2, G3 and J1.
3. Deploy order and visibility (G1, H4, G6, H5): verify the release before any migration; reconciler and board expect the full lane on release triggers; one staging lock for every staging writer.
4. Honest records (F8, I1, I3, I10, I11, I12, I13, G9): registry statuses that match what can fail, a 12factor.net deviation column, owners and tickets per rule, the Dec 2 review marked superseded, "block" renamed to "alert" until something consumes it.
5. Production readiness, before the OSE-1511 catch-up (F6, G11, D2, J2, I6, H6, I5, I7, H9, H10, H11, D1, F10, F11): one rollback drill run, a production-config render and design checks on the release bytes, a tagged release with manifest, SBOM and attestation, blocking SAST for gate code.

After each wave the red seat re-attacks before a finding is closed.

## What must be true before shipping

Nothing here is to ship as is; this CCR reviews code already on main. Before the first production build-once deploy (the OSE-1511 catch-up), at least: H1 settled by the owner; H2, H3, F1, G1, G2, G3, H4 closed; F6 reduced by one practised rollback on staging; G11 and D2 checked on the release bytes.

## Verification

- Each finding closes only when its fix has a test that was seen failing on the planted fault (born red) and the red seat has re-attacked after that test passed.
- After the fixes, a new five-loop CCR on the new main commit, with a human gate after each loop (governance class).
- After the first production build-once deploy: confirm in the run log that the production job verified the digest and deployed with `--no-bundle`, and that drift reads a commit for production.

## Risks accepted

None by this review. Until the owner decides, every open row stands. The review's own limits are recorded instead: environment settings, classic protection, retention and the hub repo were unreadable; the production leg has never run; mutation results are a hand-picked sample; all seats were the same model, and the coordinating agent opened #1712, one of the reviewed PRs.

## Human gate

Raised in Loop 3 (Adversarial layer) and kept open through Loop 5. Questions for the owner:

- Does the production environment allow deployment only from main and v* tags, with a required reviewer, and does it hold its own Cloudflare token rather than the repo-wide one? A yes lowers H1 from Security Critical to Critical; a no keeps it and makes it the first fix.
- Should the detail of the ten private findings be recorded in a draft pull request in the private security repo, by role label?
- Which wave in Solutioning should start first?
