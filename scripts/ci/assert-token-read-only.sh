#!/usr/bin/env bash
# assert-token-read-only.sh — prove at run time that this job's token cannot
# push, comment or open issues (OSE-1466 item 0.6, ADR-012 Phase 0.6).
#
#   GH_TOKEN=<job token> GITHUB_REPOSITORY=<owner/repo> PROBE_ISSUE=<n> \
#     bash scripts/ci/assert-token-read-only.sh
#
# Two optional settings point it at a token that is not the job token:
#   PROBE_REPOSITORY=<owner/repo>  probe this repository instead of GITHUB_REPOSITORY
#   PROBE_REQUIRE_READ=1           first prove the token CAN read that repository. A revoked,
#                                  expired or wrongly scoped token is refused on every write
#                                  too, so without this it would look safe. 200 passes; any
#                                  other status fails.
#
# The static gate reads the `permissions:` a job is written with. This asks
# GitHub what the token is actually allowed to do. A job that runs PR code
# hands that code its token, so the token must be refused on every write.
#
# Nothing is ever created. Each probe is a request GitHub refuses for either
# reason, and the status says which:
#   - create a label with an empty body     403 no permission | 422 would have been allowed
#     (not "open an issue": on a public repository any signed-in token may open an issue, so that
#      probe answered 422 for a read-only token and could never pass. Creating a label needs triage
#      or issues:write.)
#   - comment with an empty body            403 no permission | 422 would have been allowed
#   - ask for the push (receive-pack) refs  403 no permission | 200 push allowed
# Checked against a write-capable token on 2026-10-06: 422, 422, 200 (issue probe, since replaced by
# the label probe: the label statuses are from GitHub's documented behaviour, not yet re-read).
#
# The result is only as good as the token it ran with. Check the token's scope by eye on the next
# replacement (OCR_HUB_READ expires 12 Jan 2027).
#
# Only 403 passes. Any other status fails, so an outage or a changed API does
# not read as "safe". The token goes to curl on stdin, never on a command line.
# Exit 0 read-only, 1 a write was not refused, 2 bad usage.

set -uo pipefail

: "${GH_TOKEN:?GH_TOKEN is required}"
REPO="${PROBE_REPOSITORY:-${GITHUB_REPOSITORY:-}}"
: "${REPO:?GITHUB_REPOSITORY or PROBE_REPOSITORY is required}"
API="${GITHUB_API_URL:-https://api.github.com}"
SERVER="${GITHUB_SERVER_URL:-https://github.com}"
ISSUE="${PROBE_ISSUE:-1}"

case "$ISSUE" in
  '' | *[!0-9]*)
    echo "::error::PROBE_ISSUE must be a number"
    exit 2
    ;;
esac

status=0

# probe <label> <curl config line for auth> <curl args...>
probe() {
  local label="$1" auth="$2" code
  shift 2
  code="$(printf '%s\n' "$auth" | curl -sS -o /dev/null -w '%{http_code}' --max-time 20 -K - "$@" 2>/dev/null)" || code="000"
  if [ "$code" = "403" ]; then
    echo "[token-read-only] $label: refused (403)"
  else
    echo "::error title=job token can write::$label: expected 403, got $code"
    status=1
  fi
}

BEARER="header = \"Authorization: Bearer ${GH_TOKEN}\""
BASIC="user = \"x-access-token:${GH_TOKEN}\""

if [ "${PROBE_REQUIRE_READ:-}" = "1" ]; then
  read_code="$(printf '%s\n' "$BEARER" | curl -sS -o /dev/null -w '%{http_code}' --max-time 20 -K - "$API/repos/$REPO" 2>/dev/null)" || read_code="000"
  if [ "$read_code" = "200" ]; then
    echo "[token-read-only] read $REPO: allowed (200)"
  else
    echo "::error title=token cannot read::read $REPO: expected 200, got $read_code, so the write refusals below would prove nothing"
    status=1
  fi
fi

probe 'create a label' "$BEARER" -X POST -H 'Accept: application/vnd.github+json' \
  -d '{}' "$API/repos/$REPO/labels"

probe 'comment on an issue or pull request' "$BEARER" -X POST -H 'Accept: application/vnd.github+json' \
  -d '{}' "$API/repos/$REPO/issues/$ISSUE/comments"

probe 'push' "$BASIC" "$SERVER/$REPO.git/info/refs?service=git-receive-pack"

exit "$status"
