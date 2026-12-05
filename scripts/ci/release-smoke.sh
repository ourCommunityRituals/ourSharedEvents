#!/usr/bin/env bash
# 12F-V end-to-end smoke: the release artifact itself boots and answers /health.
#
# Runs the built bundle (not src/) with `wrangler dev --no-bundle` on the local dev config
# (local D1, no remote binding, no credential), then GET /health and require HTTP 200 and
# "ok":true. The bundle is environment-agnostic (release-bundle.mjs build proves it), so the
# local config runs the same bytes staging and production get. A bundle that does not start,
# or starts and cannot answer, fails here, on the pull request, before any deploy.
#
#   bash scripts/ci/release-smoke.sh dist/worker-release [port]
set -euo pipefail

REL="$(cd "${1:?usage: release-smoke.sh <release-dir> [port]}" && pwd)"
PORT="${2:-8799}"
WORKER_DIR="${WORKER_DIR:-workers/oursharedevents}"
LOG="$(mktemp)"

[ -f "$REL/index.js" ] || { echo "::error title=12F-V smoke::$REL/index.js is missing"; exit 1; }

cd "$WORKER_DIR"
WRANGLER_SEND_METRICS=false npx wrangler dev "$REL/index.js" --no-bundle --config wrangler.toml \
  --ip 127.0.0.1 --port "$PORT" >"$LOG" 2>&1 &
PID=$!
trap 'kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true' EXIT

CODE=000
for _ in $(seq 1 45); do
  sleep 2
  if ! kill -0 "$PID" 2>/dev/null; then break; fi
  CODE="$(curl -s -o /tmp/release-smoke-health.json -w '%{http_code}' "http://127.0.0.1:$PORT/health" || true)"
  [ "$CODE" != "000" ] && break
done

if [ "$CODE" = "200" ] && grep -q '"ok":true' /tmp/release-smoke-health.json; then
  echo "12F-V smoke: the release artifact boots and /health answers 200 ok."
  exit 0
fi
echo "::error title=12F-V smoke::the release artifact did not answer /health with 200 ok (got HTTP $CODE)."
tail -40 "$LOG"
exit 1
