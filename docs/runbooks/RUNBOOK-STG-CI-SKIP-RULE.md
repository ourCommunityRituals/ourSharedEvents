# Runbook: the stg CI skip rule (OSE-1812)

The owner runs this once. After that, the daily "Stock data (stg)" run and the twice-daily stg watch pass the Cloudflare edge with no manual step.

## Why

From GitHub runners, the edge answers stg reads of `/s/<code>` and `/events/<id>` with a managed challenge. The stock check never reaches the Worker, so every run is red. The dashboard skip rule for the `X-OCR-CI` header covers `/q/*` only (edge probe runs 42450169540 and 42518385175, 2026-11-08).

`scripts/ci/cf-waf-stg-ci-skip.mjs` writes one skip rule, `ose-1812-stg-ci-skip`, in the zone's custom rules. It matches all four of these, and nothing else:

- the host `stg.oursharedevents.com`;
- a read (`GET` or `HEAD`);
- the `X-OCR-CI` header equal to the CI token;
- a path CI reads: `/`, `/events`, `/events/…`, `/brands/…`, `/q/…`, `/s/…`, `/api/v2/uploads/…`, and the short-code addresses `/e/…`, `/p/…`, `/tv/…`, `/r/…`, `/c/…`, and each other language's pages: `/es`, `/es/…`, `/ja/…` and so on for the 21 non-English languages (not `/en`).

The language paths were added on 2026-12-12: the T4l "Dead Links" read of `/es/events/<no such id>` was challenged (main run 48917985179). A rule applied before that date does not cover them: run the script again (dry run, then `--apply`).

The rule covers curl-style reads and the browser smoke test. The browser smoke test is covered only because it sends the `X-OCR-CI` header, and it sends it to the stg host and no other host (`tests/ui/smoke/support/ci-edge-header.ts`, OSE-2363). A browser read that does not send the header is challenged like any other visitor.

`/brands/…` was added on 2026-11-13 for the brand calendar feed (`/brands/<brand>/calendar.ics`, OSE-2022). A rule applied before that date does not cover it: run the script again (dry run, then `--apply`). It updates its own rule in place.

The short-code addresses (`/e/`, `/p/`, `/tv/`, `/r/`, `/c/`) were added on 2026-12-10: the T4e short-code journey got `cf-mitigated=challenge` on `/r/<code>` (T4 run 48543256184). A rule applied before that date does not cover them: run the script again. The "stg edge probe" run reads `/e/`, `/p/`, `/tv/`, `/r/` and `/c/` with the synthetic fixture codes (HEAD), and it must be green before the next stock run. Before 12 Dec 2026 the edge probe did not read the short-code paths, so a green probe then did not show that they pass. On a real GET, `/e/`, `/p/`, `/r/` and `/c/` of a public event write one share-open row (what and when, never who); `/tv/` and HEAD do not. So CI uses only the seeded synthetic fixture codes on these paths (`W8RH3K`, `U9PCMG`), never a real event's code, and uses HEAD where it only needs the status.

A request without the token is challenged as before. The rule sits first, so it covers the rules after it.

The script writes only its own rule, through Cloudflare's per-rule endpoints (add, update or delete one rule by its id). It never rewrites the rule set, so it cannot drop or change another rule. It stops without writing when the read of the rules is not a clean answer. After writing, it checks that every other rule is still there, in the same order.

If the zone has exactly one X-OCR-CI skip rule (the `/q/` one), and only skip rules come before it, the script copies what that rule skips and only widens the paths. Otherwise it uses its default skip set: the rest of the custom rules, Super Bot Fight Mode, and the challenge products (browser integrity check, hotlink, security level, user agent and zone lockdown).

stg shares its zone with production (`oursharedevents.com`). The host match keeps the rule off production traffic, and the script refuses any host but stg.

## Before you start

1. In Cloudflare → My Profile → API Tokens, create a custom token:
   - Permissions: **Zone → Zone WAF → Edit** and **Zone → Zone → Read**.
   - Zone resources: **Include → Specific zone → oursharedevents.com**.
   - TTL: end it tomorrow. Delete it when you are done.
2. Have the `OCR_CI_EDGE_TOKEN` value (the repository secret CI sends).

Type both in your own terminal (Git Bash). They stay out of the shell history and are never printed:

```bash
read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN
read -rs OCR_CI_EDGE_TOKEN && export OCR_CI_EDGE_TOKEN
```

## Run it

1. Dry run. It reads the zone and writes nothing:

   ```bash
   node scripts/ci/cf-waf-stg-ci-skip.mjs
   ```

   Check the output:
   - each current rule, with no expression or description printed (either may hold the token);
   - which skip set it uses (copied from the X-OCR-CI rule, or the default);
   - the rule it would write, with the token shown as `<OCR_CI_EDGE_TOKEN>`.

2. Apply:

   ```bash
   node scripts/ci/cf-waf-stg-ci-skip.mjs --apply
   ```

   It ends with `Applied.` and exits 0 only when Cloudflare saved this rule first and every other rule is still there. If it says `check the dashboard now`, open Security → WAF → Custom rules and compare against the dry run's list.

   A zone with no custom rules at all has nothing to add to. The script stops, and the rule is added in the dashboard instead.

3. Clear the variables and delete the API token:

   ```bash
   unset CLOUDFLARE_API_TOKEN OCR_CI_EDGE_TOKEN
   ```

## Check it

```bash
gh workflow run stg-watch.yml
```

The `edge` job must be green: every `check` read gets the Worker's own answer, and none is challenged. Then run the stock load, or wait for its 09:23 UTC schedule:

```bash
gh workflow run stock-data-full.yml
```

A green run closes the open `ci-red:stock-data-stg` issue, and its summary shows the Poster showcase table.

## Turn on the calendar strict switch (OSE-2022)

The edge probe reads the two calendar addresses, `/brands/root/calendar.ics` and `/events/test-event-001/calendar.ics`. If the rule on the zone does not cover `/brands/`, the `edge` job is red on the first of them, and the T2 and T4 calendar checks show a warning, "Edge challenge (OSE-2022)", and stay green. In the first run after the feed merged (43532167205, 2026-11-14) CI's read of `/brands/root/calendar.ics` reached the Worker, so the path may already pass; the `edge` job is the check.

Once the `edge` job is green for both addresses, make a challenged calendar read a failure:

```bash
gh variable set CALENDAR_EDGE_STRICT --body 1
```

From the next run, a calendar read the edge challenges fails T2 (Bruno Pages) and T4g (Launch Story Smoke) by name. In T4g the same switch covers the two event pages its browser opens (`/events/<id>/<slug>` and `/events/<id>` after go-live): the page sends `X-OCR-CI` to the site's own origin (`tests/e2e/helpers/stg-edge.ts`), a challenge is a warning that says whether the header was sent, and with the switch on it fails the test. To go back, delete the variable:

```bash
gh variable delete CALENDAR_EDGE_STRICT
```

The owner sets this variable. An agent never sets repository variables (AGENTS.md).

This rule lets CI through. It does not let a calendar app through: that is a separate decision, `docs/adr/ADR-028-calendar-addresses-and-the-edge.md`.

## If a read is still challenged

The run summary names the first challenged read with its Ray ID. Look it up in Cloudflare → Security → Events to see which product challenged it:

- If it is a product the copied skip set leaves out, add it to that rule in the dashboard, then run the script again. It copies the dashboard rule's skip set each time.
- If the write fails with a plan error (for example, skipping Super Bot Fight Mode needs Pro or above), the default skip set asks for more than the plan allows. Add an X-OCR-CI skip rule in the dashboard with what the plan allows, then run the script again.

## One way to change the rule (OSE-2082)

Recorded after the outage of 2026-11-07 to 2026-11-14, when "Stock data (stg)" was red for seven days and every red run purged stg.

- **The challenge is Super Bot Fight Mode (SBFM).** On the Pro plan it answers a "definitely automated" request, such as a GitHub runner's, with a managed challenge. Cloudflare's Security Events list it under "Custom rules", which is misleading: no custom rule issues the challenge. The skip rule has to skip SBFM, on every path CI reads.
- **This script is the only way to change the rule.** Do not edit it in the dashboard. During the outage, eight dashboard edits targeted the wrong thing and none of them saved: the rule set stayed at version 41. The fix was found by reading the rules, not the events (rule 1 lost its `/q/` term, version 41 to 42, 2026-11-14 00:22Z, OSE-1831).
- **After any change, two things must be true before the next stock run:**
  1. The rule set's `version` has moved. It is the `version` field of the zone's custom rule set (the `http_request_firewall_custom` phase entry point) in Cloudflare's API. A change that leaves the version where it was did not save. The script reads its rule back after writing, but it does not print the version today.
  2. A dispatched "stg edge probe" run is green.
- **The stock run now checks the edge first.** Its first job, "Edge check: can CI read stg?", makes the stock check's own reads before anything is loaded. If one is challenged, the run stops there with stg untouched (no load, no purge), and the issue it opens names the path, the Ray ID and this runbook's fix.

## Roll back

```bash
node scripts/ci/cf-waf-stg-ci-skip.mjs --remove --apply
```

This needs only `CLOUDFLARE_API_TOKEN`. It removes this rule and keeps every other rule as it was. CI's `/s/`, `/events/` and `/brands/` reads are challenged again. Delete `CALENDAR_EDGE_STRICT` first, or T2 and T4 go red.

## Apply it from GitHub (no terminal)

The workflow `stg ci edge rule` (`.github/workflows/stg-ci-edge-rule.yml`) runs the same script from Actions. It needs two stored values, `CLOUDFLARE_WAF_EDIT_TOKEN` (the one the checker rule workflow already uses) and `OCR_CI_EDGE_TOKEN` (the value CI sends in `X-OCR-CI`). Dispatch it with `dry-run` first and read the printed rule. Then dispatch `apply` with `APPLY` in the confirm box, wait a minute, and dispatch `stg edge probe`. `remove` with `APPLY` takes the rule off again.

Before the first apply (Jon, 2026-12-10): all three edge-rule workflows (`stg ci edge rule`, `stg checker edge rule`, `calendar edge rule`) run in the GitHub Environment `stg-edge`. Create it under Settings > Environments, require the owner's approval, and restrict it to the `main` branch. Then add these environment secrets:

- `OCR_CHECKER_EDGE_TOKEN`: new, environment only. Nothing to delete.
- `OCR_CI_EDGE_TOKEN`: add the same value as the repository secret. **Keep the repository copy**: the main CI and seven other workflows (`staging-event-lifecycle`, `stg-edge-probe`, `stg-example-fair`, `stg-room-burst`, `stg-tier-walkthrough`, `stg-watch`, `stock-data-full`) read it outside the environment, and deleting it removes the `X-OCR-CI` header from them. It only skips the staging challenge on public reads, so the exposure is accepted.
- `CLOUDFLARE_WAF_EDIT_TOKEN`: add it, then delete the repository copy **only after** the PR that put `calendar-edge-rule.yml` in `stg-edge` has merged (until then that workflow still reads the repository copy). Rotate the token once after the repository copy is gone, then every 90 days. A dry run is fine before then; no apply until the repository copy is gone.

The name alone protects nothing: GitHub creates an unprotected environment on first use if the name does not exist. The control exists only after `stg-edge` is created with required approval and branch `main` only, and the repository-level WAF token is deleted. Then prove it before any apply: dispatch a workflow in `dry-run` from a throwaway branch and expect GitHub to refuse the branch. Record the result here (date, run link, refused or not). No apply before that proof.

Proof record: 2026-12-11, done. A `stg ci edge rule` dry run dispatched from branch `claude/project-thread-5nw8pp` was refused before any step ran: run 48816448505, "Branch ... is not allowed to deploy to stg-edge due to environment protection rules." The branch rule holds. Next: the same dry run from `main`, approved by the owner.
