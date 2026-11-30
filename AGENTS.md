# AGENTS.md: OurSharedEvents (OSE)

The operating contract for every coding agent in this repo (Claude Code, Copilot, Codex, others) and for people. It holds what stays true; history and status live in `docs/brain/`. Keep it under 12 KB: `tests/integration/agent-instructions-budget.test.js` fails above that.

OSE is one product in the OurCommunityRituals (OCR) line: event infrastructure, API and admin. The org vision is `OCR-docs/docs/OCR_VISION.md`; this file governs OSE only.

## Sources of truth

- **Code and tests are the system of record.** Linear, STORIES.md and docs can lag. Close or claim anything only with direct source + test evidence.
- **ADRs are the rationale** (`docs/adr/`). Read the ADR for intent, then check the code; if they differ, update or supersede the ADR in the same change (`docs/adr/ADR-RECONCILIATION-PROCESS.md`). Numbers overlap with OCR-docs by design: cite `OCR-docs ADR-NNN` or `OSE ADR-NNN`.
- The canonical route list is the header of `workers/oursharedevents/src/router.ts`; the canonical schema is `workers/oursharedevents/migrations/` (DB) + `migrations-forms/` (FORMS_DB).

## Architecture

- One Cloudflare Worker + D1 (`workers/oursharedevents/`). Surfaces: admin, public event page, `/events`, display (TV), poster, SharedReport, sponsor home, form pages.
- **Two databases, never crossed:** `DB` is the anonymous public side (events, sponsors, scans, audit log); `FORMS_DB` is the identified side (registrations, check-ins, surveys, email sign-ups, flags, PII audit). Gate: `workers/oursharedevents/tests/architecture.spec.ts`.
- **Runtime is LLM-free:** no model-provider SDK or API URL under `src/`. The only sanctioned AI seam is `src/lib/ai-sanitization.ts` (dormant, CODEOWNERS-locked). Gate: `tests/e2e/0-architecture/runtime-llm-free.invariant.spec.ts`.
- Admin auth: Cloudflare Access JWT (JWKS-verified) + allowlist; `X-OCR-Internal` / Bearer `ADMIN_KEY` fallbacks are env-gated (staging). Every admin request that is not GET/HEAD/OPTIONS passes `lib/admin-write-guard.ts` (same-origin or key actor, JSON body only).
- **Brand scoping:** `guardAdminObjectScope` (`lib/admin-object-scope.ts`) covers `/admin/events/:id/**` and poster-deployments by id; sponsors scope inside their handlers; public reads sit outside. A new by-id handler must scope by brand.
- Public reads are rate-limited at the route (`lib/public-read-limit.ts`); public event responses are an allowlist (`lib/public-event-projection.ts`), never a spread of the row.
- `web/shared/` is live (generated test ids gate CI; `assetState.js` is served). Never delete it.
- `@ocr/ui` lives in the spine repo (OurCommunityRituals), pinned to an exact spine commit (on its `main`) in `.ocr-hub-ref`; bump the pin in a PR. Local dev needs the spine's `packages/ui` at `../packages/ui` (`scripts/ci-stage-ocr-workspace.sh`). More in `docs/brain/CONSTRAINTS.md`.

## Invariants (owner decisions; do not reopen)

The org list is `OCR-docs/ocr-docs-brain/architectural-invariants.yaml`; `[#n]` maps a decision to it, `[OSE]` marks what only OSE states.

1. **Never who, only how many.** [#1 #7] Publish counts, never identities. Presenters who opt in are the only exception.
2. **The under-5 floor has no exceptions** [#7 OSE]: a published count below 5 is withheld, for a brand's own admin too and at every tier. Totals and rates use `lib/count-floor.ts` (`floorTotalOfParts`, `flooredRatePct`). A withheld count reads in words ("Fewer than 5"), never as 0. Open gaps: OSE-2087 and the list in `docs/brain/CONSTRAINTS.md`.
3. **Place, not person** [OSE]: location is an H3 cell, res 7 (the area a link was published into) or res 9 (a physical placement), never request geo or IP; no `CF-IP*` header is read. Public reads refuse coordinate-shaped input (`/api/v2/events/map`); admin placement writes take coordinates only to derive the cell.
4. **No cookies on public surfaces** [#1], except the anonymous `ose_anon` token (one-year lifetime) on `/q` and the forms routes (owner ruling 2026-10-22), and the edge's bot-check cookie `cf_clearance`, never set or read by the Worker (owner, 2026-11-30). `/s` sets none. Geolocation picks what to show and is never stored.
5. **The display shows no counts** [OSE]. The public check-in answer carries no count; counts are post-event.
6. **Sponsors need two-sided consent** [OSE]: a sponsor shows only when it accepted and the organizer accepted (`SPONSOR_ON_SHOW_SQL` in `lib/sponsor-card.ts`). On a page that shows an event title, the sponsor strip sits below the title and date and above the content and map.
7. **Security is never tier-gated** [#5 #8 #9 #24]: audit, roles, isolation and retention are the same at every tier. Templates never gate; tiers gate features.
8. **Design system** [#14 OSE]: colours only from `packages/tokens`; never a raw hex in a page; never change colours in `packages/ui`. One `<h1>` per page; touch targets ≥ 44 px (the org floor, brain #14; the spine targets 48); input text ≥ 16 px.
9. **PII** [#1 #8] is encrypted and scrubbed in `lib/forms-db.ts` / `lib/pii.ts`; forms tables store a per-event keyed id, never the raw anonymous id.

## Commands

Install with `npm ci` at the root and in `workers/oursharedevents/` (in a worktree too; never symlink `node_modules`).

- Root unit, contract and integration tests: `npm test`
- Worker tests: `npm test` in `workers/oursharedevents` (`test:node` / `test:workers` for one project)
- Lint: `npm run lint:ci`
- Architecture invariants: `npm run test:arch` (the structural gates run locally; the runtime ones need a deployed worker)
- After adding a worker spec or changing a spec's test count: `node scripts/triage-vitest-pool.mjs`, commit the manifest, then `--check`
- Local worker: `npm run dev` in `workers/oursharedevents`

On Windows, Git Bash mangles `git show <ref>:<path>`; use PowerShell for it.

## Quality gates

- **Born red:** every new test, check or gate is watched failing on an injected fault before it is trusted. A gate that cannot fail counts as absent.
- **Coverage is what CI runs.** A `tests/e2e/` or Playwright spec counts only if a workflow names it; a Bruno run counts only if its `test()` names print.
- Every case at two layers: the workers-pool mock layer and staging (Bruno / Playwright).
- A new structural invariant spec must be listed in the T0 `invariants` step (`tests/integration/infra-consistency.test.js` enforces it).
- Run lint and tests locally before pushing. Each push cancels the running OSE CI run, so batch review fixes into one push.

## Human approval (an agent never does these)

- **Production:** deploys only through CI (tag or `deploy_production=PRODUCTION` dispatch). No workstation `wrangler deploy`, remote D1 writes or production changes. Once production is active, every production change (deploy, migration, setting) has a Linear ticket named in its PR, with the post-deploy evidence recorded on it.
- **Secrets:** never in chat or logs, never read from credential files; the owner sets them in their own terminal. A secret that reaches a transcript is rotated.
- **Repository controls:** branch protection, rulesets, runners, repo secrets and variables, `--admin` merges, force pushes.
- **Destructive data steps:** D1 Time Travel restores; deleting databases, buckets or namespaces (break-glass runbooks only).

This binds every agent. For Claude Code, `.claude/hooks/policy-gate.mjs` blocks most of it where the owner has installed it (it matches command text and fails open). **A model's confidence, a CCR score included, is a signal, never permission;** required checks and the PO are the authority.

## Production posture: in sync, and closed (owner, 2026-10-12)

Staging and production stay in sync and ready for each other. The only difference in posture is the live switch, which is off: production is closed to the outer network. Both are brought fully aligned before production availability is announced; then the owner may turn the live switch on to support customers.

- **In sync:** the same code (a SHA that passed the staging chain), the same migration level on both databases, the same binding shapes, and only listed intentional differences (`node scripts/ci/env-parity.mjs`; `--strict` is the pre-announce check). Updating production when the owner asks keeps it ready; it does not make it live.
- **Closed:** no `PRODUCTION_LIVE`, no announcing, no clients. An agent never sets `PRODUCTION_LIVE`, plans a go-live sequence, or treats a deploy as a launch.
- **Held, not closed, today:** no code switch closes the host; the Worker answers on `oursharedevents.com`. Closing it is an owner edge setting (an Access policy over the whole host, OSE-1353 / OSE-1377). Do not call production dark until then.
- **Not yet enforced:** the migration level of the two databases is not compared in CI. Until it is, in sync holds only on a day both were read.
- **This hold ends when the owner activates production** (owner, 2026-10-12). Until then it binds; after, this section lapses and the owner removes it. Activation does not change who sets repository variables, and from then production changes need a ticket (Human approval, above).
- **Done bar** while closed: the staging chain.

## Definition of Done: two stages (OSE-1443)

- **Merged** (Linear: In Progress): on `main`; levels 1–5 ran on the PR; a named CI job goes red if it regresses.
- **Done** (Linear: Done): merged **and** the post-merge staging chain is green for the merge SHA, or a later `main` SHA containing it. All four jobs must be `success`: `T1 Deploy → Staging`, `T2 Contract → Staging (Bruno)`, `T3 E2E Smoke → Staging (Playwright)`, `T4 Functional → Staging`.
- The full pyramid, no partial pyramids: security (XSS, injection, auth boundaries), lint, contract (API shape, D1 schema parity), unit, integration (Worker D1 + forms security), API (Bruno on staging), E2E (Playwright).
- A CI/CD testing ticket is attached to the story.
- After first launch (`PRODUCTION_LIVE`), production deploy + smoke join the Done bar.
- Keep Linear matched to `main` with evidence comments (owner, 2026-10-06: no need to ask first): In Progress at merge; when T1–T4 are green for the merge SHA, comment the run id and move it to Done. If any part cannot be verified from code or CI (owner actions, other repos), move it to In Review and say what was not verified. Check with `gh run list --workflow "OurSharedEvents CI/CD" --branch main --event push`, then `gh run view <id> --json jobs`.

## Pull requests (Linear close-guard)

- A merge never closes a story by itself. Use `Part of OSE-###` in the PR body; keep ids out of the branch name and title.
- Keep closing words (close, fix, resolve, complete, implement) away from ids in the body **and** in commit messages (a squash copies them to `main`). `scripts/check-pr-linear-close.mjs` fails a PR that breaks this. Only a PR that finishes a story says `Closes OSE-###`.
- Copilot-authored PRs wait for a human CI approval by design (ADR-020).

## Reviews: CCR

Code and PR reviews, security and architecture assessments, readiness and test-gating decisions use CCR (Critical, Conservative, Recursive): loops run in order, a weighted score (`100 − Σ finding × 25/15/10/5/2`, plus the protocol's modifiers), a 95% gate, and a human gate below it. Security Critical findings get no partial credit. **Changes to this file, CLAUDE.md, STORIES.md or the protocol need 5+ loops with a human gate after every loop.** Worksheets go in `.claude/outputs/CCR-<topic>-<date>.md`. Protocol: `.claude/skills/ccr/SKILL.md` → `.claude/skills/ccr-protocol.md`.

## Where things live

- Role current states: `docs/brain/ROLE-STATE.md`
- Known constraints: `docs/brain/CONSTRAINTS.md`
- Phases, brand motif (Triangle / Ring), ecosystem: `docs/brain/PRODUCT.md`
- Story template: `docs/brain/STORY-FORMAT.md`; story specs: `docs/stories/`
- Worker boundaries and test pools: `workers/oursharedevents/CLAUDE.md`
- Security baselines and threat ledger: `docs/security/`; runbooks: `docs/runbooks/`
- Design system: spine `packages/ui/design-system/`
- Intake and working files: `.claude/inputs/`, `.claude/outputs/`, `.claude/documents/`, `.claude/research/`; Linear id map: `.claude/sync/LINEAR-MAP.md`
- Work queue: Linear (team OSE). `STORIES.md` is historical.
