# Twelve-factor governance rules (OSE)

Owner ask, 2026-12-01: are we following [twelve-factor](https://12factor.net), and if not, define the rules and enforce them through CI/CD, verified by CCR.

The rules and their checks live in [`twelve-factor-rules.json`](twelve-factor-rules.json). That file is the source; this page explains it. `tests/contract/twelve-factor-rules.contract.test.js` fails when the two disagree, when a named check does not exist, or when a check is not run by any workflow.

## How a rule counts as enforced

A rule is enforced only when a CI check fails on a broken build for every part of the rule, and that check was watched failing on an injected fault first (born red, AGENTS.md). A rule whose check covers only some parts is partial, and names the parts no check covers. A rule with no such check says so and names its gap. Gaps are listed in full; none are hidden behind a passing score.

Statuses were re-checked on 2026-12-11 against what can actually fail, after the CCR of 2026-12-10 (`.claude/outputs/CCR-twelve-factor-gates-2026-12-10.md`) found the registry claiming "enforced" for checks that could not fail. Every rule in the registry carries an owner (a role), a ticket and a review date; the contract test fails once a review date has passed, so a status cannot quietly go stale.

| Status | Meaning |
| --- | --- |
| enforced | a CI check fails when any part of the rule is broken |
| partial | a CI check fails when some part of the rule is broken; every part no check covers is named in gaps |
| report-only | the check runs and reports; nothing waits on its result |
| platform | Cloudflare Workers provides it; there is nothing in this repo to break |
| not-enforced | no check exists yet; the gap is named |

## The rules

| Id | Factor | Rule | Checked by | Status |
| --- | --- | --- | --- | --- |
| 12F-I | Codebase | One repo per deployable; production ships only a commit on main. | `assert-on-main.sh`, release manifest | enforced |
| 12F-II | Dependencies | Every dependency declared and pinned; every local dependency resolves to the package it names; hub packages staged from the pinned merged commit or the build fails. | `deps-resolved.mjs`, `ci-stage-ocr-workspace.sh` (@ocr/flags now required) | enforced |
| 12F-III | Config | No credential in the repo; secrets present before changes; every env difference named; no new hard-coded OCR domain in Worker code. | `env-parity.mjs`, `config-literals.mjs`, `release-config.mjs` | partial (the ratchet counts hosts, not which) |
| 12F-IV | Backing services | Attached through bindings; no placeholder id; deployed bindings match declared. | `check-binding-placeholders.mjs`, `deployed-bindings.mjs` | partial (the production check has never run) |
| 12F-V | Build, release, run | Build once; the bundle is byte-identical for staging and production; the release records the configuration it ships with and boots under it; staging and production deploy that verified artifact and check its configuration. | `release-bundle.mjs`, `release-config.mjs` | partial (the production leg has never run) |
| 12F-VI | Processes | Request state only in D1, KV, R2 or a limiter. | platform | platform |
| 12F-VII | Port binding | Served by routes, no server of its own. | platform | platform |
| 12F-VIII | Concurrency | Scale by request; cron triggers declared the same in every env. | `env-parity.mjs` | enforced |
| 12F-IX | Disposability | Rollback possible, and a release that cannot roll back is named first. | `release-rollbackability.mjs` (advisory: names it, never fails) | report-only |
| 12F-X | Dev/prod parity | Production runs a staging-proven commit, at most 0 migrations and 14 days behind. | `release-drift.mjs`, `env-parity.mjs` | report-only (not met today) |
| 12F-XI | Logs | JSON lines, redacted, kept by Workers Logs. | `log-redaction.invariant.spec.ts`, `log-lines.mjs` | enforced |
| 12F-XII | Admin processes | One-off admin work runs from CI with a read-only dry run first. | `migration-dry-run.mjs`, `migration-dry-run-coverage.mjs` | partial (some work still runs by hand; 16 older migrations have no dry run) |
| CCR | Governance gate | Changes to these rules or checks carry a CCR at 95%+ over 5+ loops; every check born red; merge-blocking only as required checks. | `ccr-gate.mjs` | report-only |

## How these rules differ from 12factor.net

The rules above are this repository's rules. Where one asks less than, or something other than, what [12factor.net](https://12factor.net) asks, the difference is named here so a passing rule is never read as meeting the factor. The registry holds the same text (`twelve_factor` and `deviation`), and the contract test fails if a deviation is missing from this page.

| Id | 12factor.net asks | How our rule differs |
| --- | --- | --- |
| 12F-I | One codebase tracked in version control, with many deploys of it; a codebase is one app, and shared code is a library. | Two copies of the @ocr/flags library exist (this repository and the hub), so shared code is not yet one library. |
| 12F-II | Declare every dependency explicitly and isolate it, so nothing relies on packages that happen to be on the machine. | Three hub packages come from file: paths outside the repository and are staged by a script, not declared in the lockfile. |
| 12F-III | Keep config in the environment, separate from code, and do not group it into named environments. | Non-secret config is grouped as named environments in wrangler.toml, which 12factor.net advises against; Workers bind config per environment, so we keep that and name it. |
| 12F-V | Strictly separate build, release and run; a release is a build combined with the config of one deploy. | The release records each environment's configuration but does not carry it: the deploy still reads wrangler.toml from the commit and checks it against the record, and the version var stamped at deploy is named in the record rather than recorded. |
| 12F-VI | Run the app as stateless, share-nothing processes; anything that must persist lives in a backing service. | No check in this repository; we rely on the Workers isolate model. |
| 12F-VII | The app is self-contained and exports HTTP by binding to a port. | Deviation: Workers bind no port; the platform routes requests to the Worker. We follow the intent (self-contained, served as a service) but not the letter. |
| 12F-VIII | Scale out through the process model, with different process types for different work. | Our rule covers only scheduled work being declared the same in every environment; it does not check that behaviour is the same. |
| 12F-IX | Processes start fast and shut down gracefully, and work is safe to interrupt. | Deviation: our rule is about rolling back a release. Startup time, graceful shutdown and safe interruption are not checked; startup is measured by a script that no workflow runs. |
| 12F-X | Keep development, staging and production as similar as possible: small gaps in time, people and tools. | Our rule measures only the time and migration gap between staging and production. |
| 12F-XI | Treat logs as event streams written to stdout; the app does not route or store them. | We add redaction and JSON lines to what 12factor.net asks, and keep Workers Logs on in every environment. |
| 12F-XII | Run admin and management tasks as one-off processes, in the same environment and from the same code as the app. | We add a read-only dry run before a migration that loses data, which 12factor.net does not ask for. |

## Build once, promote the same bundle (12F-V)

1. `R0 Build release (build once)` runs on every pull request and push. It bundles the Worker for staging and for production with `wrangler deploy --dry-run`, fails unless the two are byte-identical (README.md and source maps aside), and uploads one copy with `release-manifest.json` (commit, sha256 of each file, one digest). It also dry-runs the exact promote command for both environments and fails unless wrangler would upload exactly the built files.
2. `T1 Deploy → Staging` and `T1 Deploy → Production` download that artifact, run `release-bundle.mjs verify --expect-sha $GITHUB_SHA --expect-digest <R0's digest output>`, and deploy it with `wrangler deploy <release>/index.js --no-bundle`. Production uses the artifact from the same run that staging used, so production ships the bytes T2 to T4 tested.
3. Before upload, R0 boots the artifact with `wrangler dev --no-bundle` on the runner (local only, no remote bindings) and requires `/health` to answer 200 with `"ok":true` (`release-smoke.sh`).
4. `R0 Release verify (download path)` runs the deploy jobs' download and verify steps on every pull request, so the path is exercised before it reaches a deploy.
5. `WORKER_BUILD_VERSION` is still stamped per environment; it is a var (a binding), not part of the bundle, so the digest is the same for both.
6. R0 records the configuration the release ships with (`release-config.mjs record`): for staging and production, wrangler's own reader renders the settings, every var and every binding, and the record goes into `release-manifest.json` with one digest, published as a job output like the bundle digest. It fails when production's `WORKER_ENV` does not say production, when an environment would answer nowhere, or when staging and production share a database, KV namespace, bucket or dataset that `SHARED_ON_PURPOSE` does not name with a reason.
7. R0 then boots the release under the staging and the production configuration (`release-smoke.sh <dir> <port> <env>`, local bindings only, no credential), and `/health` must name that environment. Before this, production's configuration first ran in the production deploy itself, because T2 to T4 test staging's.
8. Each deploy job, after it stamps the version and before it deploys, renders its environment again and fails unless it is the configuration the release recorded, pinned to R0's config digest (`release-config.mjs check`). The stamped version var is left out of the record by name.

## Dev/prod parity (12F-X)

`twelve-factor-drift.yml` runs daily and on dispatch, on main only. It reads each environment's unapplied migration count (`wrangler d1 migrations list --remote`, read only) and how far the deployed commit (from `/health`'s version) is behind main: the commits not yet shipped and the age of the oldest of them. It compares both with the limits. It reports in the job summary. When the owner sets the repository variable `TWELVE_FACTOR_DRIFT_MODE` to `block`, a drift over the limit turns the daily run red. That is an alert, not a gate: it does not stop a deploy or a merge, because nothing waits on the drift run. Setting it should follow the production catch-up (OSE-1511), and it needs the D1 read token, or the migration level reads unknown and the run is red every day.

## Tests, by pyramid layer

| Layer | File | What it proves |
| --- | --- | --- |
| Unit | `tests/unit/ci/twelve-factor-gates.test.js` | Each check's logic, including each one failing on a planted fault (tampered file, wrong commit, stale link, new literal, one migration behind). |
| Unit | `tests/unit/ci/twelve-factor-production-checks.test.js` | 12F-XI JSON log lines and Workers Logs settings, 12F-XII dry-run coverage for data-losing migrations, and the production bindings check after Deploy, each with its planted fault. |
| Unit | `tests/unit/ci/release-config.test.js` | 12F-V configuration record: rendering, the render problems, the deploy-time check and the CLI on a fake wrangler, each with its planted fault; the release smoke's environment argument; CodeQL gating covers gate code (I5). |
| Contract | `tests/contract/twelve-factor-rules.contract.test.js` | The rules file and this page agree; every named check exists and a workflow runs it; every rule not enforced lists its gaps. |
| Integration | `tests/integration/twelve-factor-wiring.test.js` | The pipeline wiring: R0 cannot be skipped or swallowed, both deploys need it, verify sits between download and Deploy, nothing deploys a fresh build. Each planted loosening of the wiring is caught. |
| End to end (smoke) | `scripts/ci/release-smoke.sh` in R0 | The built artifact boots and answers `/health`. |

## What needs the owner

- Adding `R0 Build release (build once)` to the required status checks on main (a branch protection change). Until then a red R0 still stops every deploy, because both deploy jobs need it.
- Creating a Cloudflare API token with D1 read only, saved as the repository secret `CLOUDFLARE_API_TOKEN_D1_READ`, for the drift check. Without it the drift check reads "unknown".
- Setting `CCR_GATE_MODE` and, after the production catch-up, `TWELVE_FACTOR_DRIFT_MODE` to `block`.
- The production catch-up deploy itself (OSE-1511).
- Deciding whether the CCR gate should count these rules, their checks and their workflows as governed paths. Today it does not (`isGoverned` in `ccr-gate.mjs`), so a change to them passes the gate without a tied worksheet even in block mode. Changing that list is itself a governed CCR change.
