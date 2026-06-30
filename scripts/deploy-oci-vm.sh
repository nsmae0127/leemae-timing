#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "Usage: $0 <ssh-target> <server-host>" >&2
  echo "Example: $0 ubuntu@203.0.113.10 203.0.113.10.sslip.io" >&2
  exit 64
fi

ssh_target="$1"
server_host="$2"
repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

aspenv="${ASPNETCORE_ENVIRONMENT:-Development}"
auth_mode="${AUTHENTICATION_MODE:-Development}"

rsync -az \
  --exclude node_modules \
  --exclude src/client/node_modules \
  --exclude src/client/dist \
  --exclude '*/bin' \
  --exclude '*/obj' \
  --exclude '.git' \
  --exclude '.DS_Store' \
  "$repo_root/" \
  "$ssh_target:~/timing/"

ssh "$ssh_target" \
  "SERVER_HOST='$server_host' ASPNETCORE_ENVIRONMENT='$aspenv' AUTHENTICATION_MODE='$auth_mode' bash -s" <<'REMOTE'
set -euo pipefail

if ! command -v docker >/dev/null 2>&1; then
  sudo apt-get update
  sudo apt-get install -y ca-certificates curl
  curl -fsSL https://get.docker.com | sudo sh
fi

docker_cmd="docker"
if ! docker info >/dev/null 2>&1; then
  docker_cmd="sudo docker"
fi

cd ~/timing/deploy/oci

if [ ! -f .env ]; then
  if command -v openssl >/dev/null 2>&1; then
    redis_password="$(openssl rand -hex 32)"
  else
    redis_password="$(date +%s)-$(hostname)-timing-redis"
  fi

  cat > .env <<ENV
SERVER_HOST=${SERVER_HOST}
REDIS_PASSWORD=${redis_password}
ASPNETCORE_ENVIRONMENT=${ASPNETCORE_ENVIRONMENT}
AUTHENTICATION_MODE=${AUTHENTICATION_MODE}
ENV
else
  tmp="$(mktemp)"
  awk -v host="$SERVER_HOST" '
    BEGIN { wrote = 0 }
    /^SERVER_HOST=/ { print "SERVER_HOST=" host; wrote = 1; next }
    { print }
    END { if (!wrote) print "SERVER_HOST=" host }
  ' .env > "$tmp"
  mv "$tmp" .env
fi

$docker_cmd compose up -d --build
$docker_cmd compose ps
REMOTE

echo "Deployed. Check: https://$server_host/health/ready"
echo "Set Vercel VITE_SERVER_WS_URL to: wss://$server_host/ws"

