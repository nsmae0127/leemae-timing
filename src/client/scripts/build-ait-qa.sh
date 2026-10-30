#!/usr/bin/env bash
set -euo pipefail

client_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$client_root"

campaign_env="$client_root/.env.ait-qa.local"
if [ -f "$campaign_env" ]; then
  set -a
  # shellcheck disable=SC1090
  source "$campaign_env"
  set +a
fi

if [ -z "${VITE_RANKING_PROMOTION_ENABLED:-}" ]; then
  printf '%s\n' \
    "Ranking promotion QA state must be explicit." \
    "Set VITE_RANKING_PROMOTION_ENABLED in .env.ait-qa.local." >&2
  exit 1
fi

node ./scripts/validate-version.mjs

qa_ws_url="${VITE_SERVER_WS_URL:-wss://3.39.21.210.sslip.io/ws}"
production_artifact="$client_root/leemae-timing.ait"
qa_artifact="$client_root/leemae-timing.qa.ait"
saved_production_artifact="$(mktemp "${TMPDIR:-/tmp}/leemae-timing-prod.XXXXXX")"
had_production_artifact=false

if [ -f "$production_artifact" ]; then
  cp "$production_artifact" "$saved_production_artifact"
  had_production_artifact=true
fi

restore_production_artifact() {
  if [ "$had_production_artifact" = true ]; then
    mv -f "$saved_production_artifact" "$production_artifact"
  else
    rm -f "$saved_production_artifact" "$production_artifact"
  fi
}
trap restore_production_artifact EXIT

export AIT_BUILD_PROFILE=qa
export VITE_AUTH_MODE=toss-qa
export VITE_SERVER_WS_URL="$qa_ws_url"
export VITE_ENABLE_CLIENT_FALLBACK=false
unset VITE_DEV_AUTH_TOKEN

node ./scripts/validate-ait-env.mjs
npm run build
node ./scripts/validate-ait-artifact.mjs ./leemae-timing.ait qa
mv -f "$production_artifact" "$qa_artifact"

restore_production_artifact
trap - EXIT

printf 'qa_ait=%s\nsha256=%s\n' \
  "$qa_artifact" \
  "$(shasum -a 256 "$qa_artifact" | awk '{print $1}')"
