#!/usr/bin/env bash
# 12F-V end-to-end smoke: the release artifact itself boots and answers /health.
#
# Runs the built bundle (not src/) with `wrangler dev --no-bundle` (local D1, no remote binding,
# no credential), then GET /health and require HTTP 200 and "ok":true. The bundle is
# environment-agnostic (release-bundle.mjs build proves it), so the same bytes run here that
# staging and production get. A bundle that does not start, or starts and cannot answer, fails
# here, on the pull request, before any deploy.
#
# With an environment name, the bundle runs under that environment's rendered configuration
# (its vars, its binding names, its routes), still all local, and /health must also name that
# environment. Without this, production's configuration was first run by the production deploy
# itself (12F-V, CCR finding G11). It runs over local https because the Worker upgrades plain
# http on any host but loopback, and under an environment with routes wrangler dev hands the
# Worker the route's host.
#
#   bash scripts/ci/release-smoke.sh dist/worker-release [port] [staging|production]
set -euo pipefail

REL="$(cd "${1:?usage: release-smoke.sh <release-dir> [port]}" && pwd)"
PORT="${2:-8799}"
ENV_NAME="${3:-}"
WORKER_DIR="${WORKER_DIR:-workers/oursharedevents}"
LOG="$(mktemp)"

[ -f "$REL/index.js" ] || { echo "::error title=12F-V smoke::$REL/index.js is missing"; exit 1; }
case "$ENV_NAME" in
  ''|staging|production) ;;
  *) echo "::error title=12F-V smoke::unknown environment '$ENV_NAME' (staging or production)"; exit 1 ;;
esac

ENV_ARGS=()
SCHEME=http
LABEL="the local config"
if [ -n "$ENV_NAME" ]; then
  ENV_ARGS=(--env "$ENV_NAME" --local-protocol https)
  SCHEME=https
  LABEL="the $ENV_NAME config"
fi
OUT="$(mktemp)"

cd "$WORKER_DIR"
# Its own process group, so the exit trap stops workerd too and the port is free for the next run.
WRANGLER_SEND_METRICS=false setsid npx wrangler dev "$REL/index.js" --no-bundle --config wrangler.toml \
  "${ENV_ARGS[@]}" --ip 127.0.0.1 --port "$PORT" >"$LOG" 2>&1 &
PID=$!
trap 'kill -- -"$PID" 2>/dev/null || kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true' EXIT

CODE=000
for _ in $(seq 1 45); do
  sleep 2
  if ! kill -0 "$PID" 2>/dev/null; then break; fi
  # -k: wrangler dev's https certificate is its own, made for this run.
  CODE="$(curl -sk -o "$OUT" -w '%{http_code}' "$SCHEME://127.0.0.1:$PORT/health" || true)"
  [ "$CODE" != "000" ] && break
done

if [ "$CODE" = "200" ] && grep -q '"ok":true' "$OUT"; then
  if [ -z "$ENV_NAME" ] || grep -q "\"env\":\"$ENV_NAME\"" "$OUT"; then
    echo "12F-V smoke: the release artifact boots under $LABEL and /health answers 200 ok."
    exit 0
  fi
  echo "::error title=12F-V smoke::under $LABEL, /health does not name $ENV_NAME: $(head -c 200 "$OUT")"
  exit 1
fi
echo "::error title=12F-V smoke::the release artifact did not answer /health with 200 ok under $LABEL (got HTTP $CODE)."
tail -40 "$LOG"
exit 1
