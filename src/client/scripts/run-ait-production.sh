#!/usr/bin/env bash
set -euo pipefail

client_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$client_root"

action="${1:-build}"
case "$action" in
  build|deploy) ;;
  *)
    printf 'Unsupported Apps in Toss production action: %s\n' "$action" >&2
    exit 1
    ;;
esac

campaign_env="$client_root/.env.ait-production.local"
if [ -f "$campaign_env" ]; then
  set -a
  # shellcheck disable=SC1090
  source "$campaign_env"
  set +a
fi

production_ws_url="wss://prod.168.107.10.139.sslip.io/ws"
export VITE_SERVER_WS_URL="${VITE_SERVER_WS_URL:-$production_ws_url}"
if [ "$VITE_SERVER_WS_URL" != "$production_ws_url" ]; then
  printf '%s\n' \
    "Production has moved to OCI; the configured endpoint is no longer accepted." \
    "Set VITE_SERVER_WS_URL=$production_ws_url in .env.ait-production.local and the calling environment, or remove the override to use the OCI default." \
    "Build/deploy stopped before creating or uploading an artifact." >&2
  exit 1
fi

if [ -z "${VITE_RANKING_PROMOTION_ENABLED:-}" ]; then
  printf '%s\n' \
    "Ranking promotion production state must be explicit." \
    "Set VITE_RANKING_PROMOTION_ENABLED in .env.ait-production.local." >&2
  exit 1
fi

export AIT_BUILD_PROFILE=production
export VITE_AUTH_MODE=toss
export VITE_SHARE_URL="${VITE_SHARE_URL:-https://leemae-timing.apps.tossmini.com}"
export VITE_CONTACTS_VIRAL_MODULE_ID="${VITE_CONTACTS_VIRAL_MODULE_ID:-5cf78f1c-d0ab-45c3-a9b4-60b1069defdd}"
export VITE_ENABLE_CLIENT_FALLBACK=false
unset VITE_DEV_AUTH_TOKEN

node ./scripts/validate-version.mjs
node ./scripts/validate-ait-env.mjs
if [ "$action" = "build" ]; then
  npm run build
fi
# SDK 3 deploy uploads an existing file instead of compiling it. Reject an
# ordinary web/QA/stale-version artifact before any console upload.
node ./scripts/validate-ait-artifact.mjs ./leemae-timing.ait production
if [ "$action" = "deploy" ]; then
  ait deploy
fi

if [ "$action" = "build" ]; then
  artifact="$client_root/leemae-timing.ait"
  printf 'production_ait=%s\nsha256=%s\n' \
    "$artifact" \
    "$(shasum -a 256 "$artifact" | awk '{print $1}')"
fi
