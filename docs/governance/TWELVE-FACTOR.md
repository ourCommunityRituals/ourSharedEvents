# Twelve-factor governance rules (OSE)

Owner ask, 2026-12-01: are we following [twelve-factor](https://12factor.net), and if not, define the rules and enforce them through CI/CD, verified by CCR.

The rules and their checks live in [`twelve-factor-rules.json`](twelve-factor-rules.json). That file is the source; this page explains it. `tests/contract/twelve-factor-rules.contract.test.js` fails when the two disagree, when a named check does not exist, or when a check is not run by any workflow.

## How a rule counts as enforced

A rule is enforced only when a CI check fails on a broken build, and that check was watched failing on an injected fault first (born red, AGENTS.md). A rule with no such check says so and names its gap. Gaps are listed in full; none are hidden behind a passing score.

## The rules

| Id | Factor | Rule | Checked by | Status |
| --- | --- | --- | --- | --- |
| 12F-I | Codebase | One repo per deployable; production ships only a commit on main. | `assert-on-main.sh`, release manifest | enforced |
| 12F-II | Dependencies | Every dependency declared and pinned; every local dependency resolves to the package it names; hub packages staged from the pinned merged commit or the build fails. | `deps-resolved.mjs`, `ci-stage-ocr-workspace.sh` (@ocr/flags now required) | enforced |
| 12F-III | Config | No credential in the repo; secrets present before changes; every env difference named; no new hard-coded OCR domain in Worker code. | `env-parity.mjs`, `config-literals.mjs` | enforced (ratchet) |
| 12F-IV | Backing services | Attached through bindings; no placeholder id; deployed bindings match declared. | `check-binding-placeholders.mjs`, `deployed-bindings.mjs` | enforced |
| 12F-V | Build, release, run | Build once; the bundle is byte-identical for staging and production; staging and production deploy that verified artifact. | `release-bundle.mjs` | enforced after merge |
| 12F-VI | Processes | Request state only in D1, KV, R2 or a limiter. | platform | platform |
| 12F-VII | Port binding | Served by routes, no server of its own. | platform | platform |
| 12F-VIII | Concurrency | Scale by request; cron triggers declared the same in every env. | `env-parity.mjs` | enforced |
| 12F-IX | Disposability | Rollback possible, and a release that cannot roll back is named first. | `release-rollbackability.mjs` (advisory: names it, never fails) | report-only |
| 12F-X | Dev/prod parity | Production runs a staging-proven commit, at most 0 migrations and 14 days behind. | `release-drift.mjs`, `env-parity.mjs` | report-only (not met today) |
| 12F-XI | Logs | JSON lines, redacted, kept by Workers Logs. | `log-redaction.invariant.spec.ts` | enforced |
| 12F-XII | Admin processes | One-off admin work runs from CI with a read-only dry run first. | `migration-dry-run.mjs` | enforced, with manual exceptions |
| CCR | Governance gate | Changes to these rules or checks carry a CCR at 95%+ over 5+ loops; every check born red; merge-blocking only as required checks. | `ccr-gate.mjs` | report-only |

## Build once, promote the same bundle (12F-V)

1. `R0 Build release (build once)` runs on every pull request and push. It bundles the Worker for staging and for production with `wrangler deploy --dry-run`, fails unless the two are byte-identical (README.md and source maps aside), and uploads one copy with `release-manifest.json` (commit, sha256 of each file, one digest). It also dry-runs the exact promote command for both environments and fails unless wrangler would upload exactly the built files.
2. `T1 Deploy → Staging` and `T1 Deploy → Production` download that artifact, run `release-bundle.mjs verify --expect-sha $GITHUB_SHA --expect-digest <R0's digest output>`, and deploy it with `wrangler deploy <release>/index.js --no-bundle`. Production uses the artifact from the same run that staging used, so production ships the bytes T2 to T4 tested.
3. Before upload, R0 boots the artifact with `wrangler dev --no-bundle` on the runner (local only, no remote bindings) and requires `/health` to answer 200 with `"ok":true` (`release-smoke.sh`).
4. `R0 Release verify (download path)` runs the deploy jobs' download and verify steps on every pull request, so the path is exercised before it reaches a deploy.
5. `WORKER_BUILD_VERSION` is still stamped per environment; it is a var (a binding), not part of the bundle, so the digest is the same for both.

## Dev/prod parity (12F-X)

`twelve-factor-drift.yml` runs daily and on dispatch, on main only. It reads each environment's unapplied migration count (`wrangler d1 migrations list --remote`, read only) and how far the deployed commit (from `/health`'s version) is behind main: the commits not yet shipped and the age of the oldest of them. It compares both with the limits. It reports in the job summary. It blocks only when the owner sets the repository variable `TWELVE_FACTOR_DRIFT_MODE` to `block`, which should follow the production catch-up (OSE-1511).

## Tests, by pyramid layer

| Layer | File | What it proves |
| --- | --- | --- |
| Unit | `tests/unit/ci/twelve-factor-gates.test.js` | Each check's logic, including each one failing on a planted fault (tampered file, wrong commit, stale link, new literal, one migration behind). |
| Contract | `tests/contract/twelve-factor-rules.contract.test.js` | The rules file and this page agree; every named check exists and a workflow runs it; every rule not enforced lists its gaps. |
| Integration | `tests/integration/twelve-factor-wiring.test.js` | The pipeline wiring: R0 cannot be skipped or swallowed, both deploys need it, verify sits between download and Deploy, nothing deploys a fresh build. Eight planted loosenings are each caught. |
| End to end (smoke) | `scripts/ci/release-smoke.sh` in R0 | The built artifact boots and answers `/health`. |

## What needs the owner

- Merging this change.
- Adding `R0 Build release (build once)` to the required status checks on main (a branch protection change). Until then a red R0 still stops every deploy, because both deploy jobs need it.
- Creating a Cloudflare API token with D1 read only, saved as the repository secret `CLOUDFLARE_API_TOKEN_D1_READ`, for the drift check. Without it the drift check reads "unknown".
- Setting `CCR_GATE_MODE` and, after the production catch-up, `TWELVE_FACTOR_DRIFT_MODE` to `block`.
- The production catch-up deploy itself (OSE-1511).
- Deciding whether the CCR gate should count these rules, their checks and their workflows as governed paths. Today it does not (`isGoverned` in `ccr-gate.mjs`), so a change to them passes the gate without a tied worksheet even in block mode. Changing that list is itself a governed CCR change.
