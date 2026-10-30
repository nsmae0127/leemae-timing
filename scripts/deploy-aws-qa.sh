#!/usr/bin/env bash
set -euo pipefail

# Permanent QA was explicitly retired; do not recreate its application or stores.
printf '%s\n' \
  'ERROR: AWS QA deployment is retired; the permanent QA environment was removed.' \
  'Use Apps in Toss testing and src/server/deploy/oci/application-update.md.' \
  'No build or remote action was run. There is no environment-variable bypass.' >&2
exit 78

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
remote_host="${TIMING_AWS_HOST:-3.39.21.210}"
remote_user="${TIMING_AWS_USER:-ubuntu}"
key_file="${TIMING_AWS_KEY:-$repo_root/secrets/infrastructure/aws/timing-aws-ssh.pem}"
public_ready_url="${TIMING_QA_READY_URL:-https://3.39.21.210.sslip.io/health/ready}"
public_ws_url="${TIMING_QA_WS_URL:-wss://3.39.21.210.sslip.io/ws}"
prod_ready_url="${TIMING_PROD_READY_URL:-https://prod.3.39.21.210.sslip.io/health/ready}"
prod_ws_url="${TIMING_PROD_WS_URL:-https://prod.3.39.21.210.sslip.io/ws}"
skip_tests="${TIMING_SKIP_TESTS:-false}"
skip_backup="${TIMING_SKIP_BACKUP:-false}"
allow_dirty_deploy="${TIMING_ALLOW_DIRTY_DEPLOY:-false}"
local_backup_root="${TIMING_LOCAL_BACKUP_ROOT:-$HOME/timing-backups}"
release_retention="${TIMING_RELEASE_RETENTION:-5}"
backup_retention="${TIMING_BACKUP_RETENTION:-10}"
candidate_tunnel_port="${TIMING_CANDIDATE_TUNNEL_PORT:-15093}"

if [[ ! "$release_retention" =~ ^[0-9]+$ ]] ||
   [ "$release_retention" -lt 2 ] ||
   [ "$release_retention" -gt 20 ]; then
  echo "TIMING_RELEASE_RETENTION must be between 2 and 20." >&2
  exit 64
fi
if [[ ! "$backup_retention" =~ ^[0-9]+$ ]] ||
   [ "$backup_retention" -lt 2 ] ||
   [ "$backup_retention" -gt 100 ]; then
  echo "TIMING_BACKUP_RETENTION must be between 2 and 100." >&2
  exit 64
fi
if [[ ! "$candidate_tunnel_port" =~ ^[0-9]+$ ]] ||
   [ "$candidate_tunnel_port" -lt 1024 ] ||
   [ "$candidate_tunnel_port" -gt 65535 ]; then
  echo "TIMING_CANDIDATE_TUNNEL_PORT must be between 1024 and 65535." >&2
  exit 64
fi

if [ ! -r "$key_file" ]; then
  echo "SSH key is not readable: $key_file" >&2
  exit 66
fi

for command_name in awk curl dotnet git install node rsync sed shasum sort ssh tar; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Required command is missing: $command_name" >&2
    exit 69
  fi
done
node_major="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [ "$node_major" -lt 22 ]; then
  echo "Node.js 22 or newer is required for the WebSocket deployment smoke test." >&2
  exit 69
fi

ssh_options=(
  -F /dev/null
  -i "$key_file"
  -o BatchMode=yes
  -o ConnectTimeout=10
  -o StrictHostKeyChecking=yes
  -o UserKnownHostsFile="$HOME/.ssh/known_hosts"
  -o LogLevel=ERROR
)
ssh_target="$remote_user@$remote_host"
production_guard_mode=""
production_release_id=""
production_websocket_status=""

read_production_state() {
  local ready_body http_status websocket_status release_id
  ready_body="$(curl -sS --max-time 10 "$prod_ready_url" 2>/dev/null || true)"
  http_status="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 \
    "$prod_ready_url" 2>/dev/null || true)"
  websocket_status="$(curl --http1.1 -sS -o /dev/null -w '%{http_code}' --max-time 10 \
    -H 'Connection: Upgrade' \
    -H 'Upgrade: websocket' \
    -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
    -H 'Sec-WebSocket-Version: 13' \
    "$prod_ws_url" 2>/dev/null || true)"
  release_id="$(printf '%s' "$ready_body" |
    sed -n 's/.*"releaseId":"\([^"]*\)".*/\1/p')"
  printf '%s\n%s\n%s\n%s\n' \
    "$http_status" "$websocket_status" "$release_id" "$ready_body"
}

capture_production_guard() {
  local state http_status websocket_status release_id ready_body
  state="$(read_production_state)"
  http_status="$(printf '%s\n' "$state" | sed -n '1p')"
  websocket_status="$(printf '%s\n' "$state" | sed -n '2p')"
  release_id="$(printf '%s\n' "$state" | sed -n '3p')"
  ready_body="$(printf '%s\n' "$state" | sed -n '4,$p')"

  if [ "$http_status" = 503 ] && [ "$websocket_status" = 503 ]; then
    production_guard_mode="closed"
    production_websocket_status="$websocket_status"
    return
  fi
  if [ "$http_status" = 200 ] &&
     [ -n "$release_id" ] &&
     printf '%s' "$ready_body" | grep -q '"status":"ready"'; then
    production_guard_mode="active"
    production_release_id="$release_id"
    production_websocket_status="$websocket_status"
    return
  fi

  echo "Production state is neither safely closed nor healthy (HTTP=$http_status, WebSocket=$websocket_status)." >&2
  return 1
}

verify_production_unchanged() {
  local state http_status websocket_status release_id ready_body
  state="$(read_production_state)"
  http_status="$(printf '%s\n' "$state" | sed -n '1p')"
  websocket_status="$(printf '%s\n' "$state" | sed -n '2p')"
  release_id="$(printf '%s\n' "$state" | sed -n '3p')"
  ready_body="$(printf '%s\n' "$state" | sed -n '4,$p')"

  if [ "$production_guard_mode" = "closed" ]; then
    if [ "$http_status" = 503 ] && [ "$websocket_status" = 503 ]; then
      return
    fi
  elif [ "$production_guard_mode" = "active" ]; then
    if [ "$http_status" = 200 ] &&
       [ "$release_id" = "$production_release_id" ] &&
       [ "$websocket_status" = "$production_websocket_status" ] &&
       printf '%s' "$ready_body" | grep -q '"status":"ready"'; then
      return
    fi
  fi

  echo "Production changed during QA deployment (mode=$production_guard_mode, HTTP=$http_status, WebSocket=$websocket_status, releaseId=$release_id)." >&2
  return 1
}

git -C "$repo_root" diff --check
capture_production_guard
source_commit="$(git -C "$repo_root" rev-parse HEAD)"
source_suffix="clean"
source_dirty=false
if [ -n "$(git -C "$repo_root" status --porcelain --untracked-files=all)" ]; then
  source_suffix="dirty"
  source_dirty=true
fi
if [ "$source_dirty" = true ] && [ "$allow_dirty_deploy" != true ]; then
  echo "The worktree is dirty. Commit/stash it, or set TIMING_ALLOW_DIRTY_DEPLOY=true for an explicitly approved emergency deployment." >&2
  exit 65
fi

release_id="${TIMING_RELEASE_ID:-$(date -u +%Y%m%dT%H%M%SZ)-${source_commit:0:12}-$source_suffix}"
if [[ ! "$release_id" =~ ^[A-Za-z0-9._-]{1,128}$ ]]; then
  echo "TIMING_RELEASE_ID contains unsupported characters." >&2
  exit 64
fi

release_root="$(mktemp -d "${TMPDIR:-/tmp}/timing-release.XXXXXX")"
artifact_archive="$(mktemp "${TMPDIR:-/tmp}/timing-artifact.XXXXXX")"
lock_token="$release_id.$$.$RANDOM.$RANDOM"
remote_lock_acquired=false
tunnel_pid=""
cleanup() {
  if [ -n "$tunnel_pid" ]; then
    kill "$tunnel_pid" >/dev/null 2>&1 || true
    wait "$tunnel_pid" >/dev/null 2>&1 || true
  fi
  rm -rf "$release_root"
  rm -f "$artifact_archive"
  if [ "$remote_lock_acquired" = true ]; then
    ssh "${ssh_options[@]}" "$ssh_target" \
      "sudo -n env RELEASE_ID='$release_id' LOCK_TOKEN='$lock_token' bash -s" \
      >/dev/null 2>&1 <<'REMOTE' || true
set -euo pipefail
lock_path=/run/lock/timing-qa-deploy.lock
if [ ! -f "$lock_path/owner" ] || [ "$(cat "$lock_path/owner")" != "$LOCK_TOKEN" ]; then
  exit 0
fi

candidate_target="$(readlink /opt/timing/candidate-qa 2>/dev/null || true)"
if [ "$candidate_target" = "releases/$RELEASE_ID" ]; then
  systemctl stop timing-server-candidate.service 2>/dev/null || true
  rm -f /opt/timing/candidate-qa
fi
rm -rf -- "/tmp/timing-upload-$RELEASE_ID"

release_path="/opt/timing/releases/$RELEASE_ID"
current_release="$(readlink -f /opt/timing/current-qa 2>/dev/null || true)"
previous_release="$(readlink -f /opt/timing/previous-qa 2>/dev/null || true)"
if [ -d "$release_path" ] &&
   [ "$release_path" != "$current_release" ] &&
   [ "$release_path" != "$previous_release" ]; then
  manifest_id="$(sed -n 's/^  "releaseId": "\([A-Za-z0-9._-]\{1,128\}\)",$/\1/p' "$release_path/manifest.json" 2>/dev/null || true)"
  if [ "$manifest_id" = "$RELEASE_ID" ]; then
    rm -rf -- "$release_path"
  fi
fi

rm -f "$lock_path/owner"
rmdir "$lock_path"
REMOTE
  fi
}
trap cleanup EXIT
mkdir -p "$release_root/app"

if [ "$skip_tests" != true ]; then
  dotnet test "$repo_root/Timing.sln" --configuration Release
fi

dotnet publish "$repo_root/src/server/Timing.Server/Timing.Server.csproj" \
  --configuration Release \
  --runtime linux-x64 \
  --self-contained true \
  --output "$release_root/app" \
  /p:DebugType=none \
  /p:DebugSymbols=false

install -m 0644 "$repo_root/deploy/aws/qa.env.example" "$release_root/qa.env"
install -m 0644 "$repo_root/deploy/aws/candidate.env.example" "$release_root/candidate.env"
sed -i.bak "s/replace-at-deploy-time/$release_id/g" \
  "$release_root/qa.env" "$release_root/candidate.env"
rm -f "$release_root/qa.env.bak" "$release_root/candidate.env.bak"

tar -C "$repo_root" \
  --exclude='*/bin' \
  --exclude='*/obj' \
  -czf "$release_root/source-snapshot.tar.gz" \
  Timing.sln Directory.Build.props global.json \
  src/server \
  src/client/public/data/stages.json \
  src/client/public/data/titles.json

server_sha="$(shasum -a 256 "$release_root/app/Timing.Server" | awk '{print $1}')"
dll_sha="$(shasum -a 256 "$release_root/app/Timing.Server.dll" | awk '{print $1}')"
stages_sha="$(shasum -a 256 "$release_root/app/data/stages.json" | awk '{print $1}')"
titles_sha="$(shasum -a 256 "$release_root/app/data/titles.json" | awk '{print $1}')"
qa_env_sha="$(shasum -a 256 "$release_root/qa.env" | awk '{print $1}')"
candidate_env_sha="$(shasum -a 256 "$release_root/candidate.env" | awk '{print $1}')"
source_snapshot_sha="$(shasum -a 256 "$release_root/source-snapshot.tar.gz" | awk '{print $1}')"

printf '{\n  "releaseId": "%s",\n  "builtAtUtc": "%s",\n  "sourceCommit": "%s",\n  "sourceDirty": %s,\n  "runtime": "linux-x64",\n  "protocolVersion": 2,\n  "sha256": {\n    "Timing.Server": "%s",\n    "Timing.Server.dll": "%s",\n    "data/stages.json": "%s",\n    "data/titles.json": "%s",\n    "qa.env": "%s",\n    "candidate.env": "%s",\n    "source-snapshot.tar.gz": "%s"\n  }\n}\n' \
  "$release_id" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$source_commit" "$source_dirty" \
  "$server_sha" "$dll_sha" "$stages_sha" "$titles_sha" "$qa_env_sha" "$candidate_env_sha" "$source_snapshot_sha" \
  > "$release_root/manifest.json"

tar -C "$release_root" -czf "$artifact_archive" .
artifact_sha="$(shasum -a 256 "$artifact_archive" | awk '{print $1}')"
local_release_directory="$local_backup_root/releases/$release_id"
install -d -m 0700 "$local_release_directory"
install -m 0600 "$artifact_archive" "$local_release_directory/release.tar.gz"
install -m 0600 "$release_root/manifest.json" "$local_release_directory/manifest.json"
printf '%s  %s\n' "$artifact_sha" release.tar.gz \
  > "$local_release_directory/SHA256SUMS"
chmod 0600 "$local_release_directory/SHA256SUMS"
printf 'local_release_artifact=%s\nartifact_sha256=%s\n' \
  "$local_release_directory/release.tar.gz" "$artifact_sha"

remote_upload="/tmp/timing-upload-$release_id"
ssh "${ssh_options[@]}" "$ssh_target" \
  "sudo -n env LOCK_TOKEN='$lock_token' bash -s" <<'REMOTE'
set -euo pipefail
install -d -m 0755 /run/lock
lock_path=/run/lock/timing-qa-deploy.lock
if ! mkdir "$lock_path" 2>/dev/null; then
  owner="$(cat "$lock_path/owner" 2>/dev/null || printf 'unknown')"
  echo "Another Timing QA deployment holds the remote lock (owner: $owner). Inspect it before manual removal." >&2
  exit 75
fi
printf '%s\n' "$LOCK_TOKEN" > "$lock_path/owner"
REMOTE
remote_lock_acquired=true

rsync -az --delete \
  -e "ssh -F /dev/null -i '$key_file' -o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=yes -o UserKnownHostsFile='$HOME/.ssh/known_hosts' -o LogLevel=ERROR" \
  "$release_root/" "$ssh_target:$remote_upload/"
rsync -az \
  -e "ssh -F /dev/null -i '$key_file' -o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=yes -o UserKnownHostsFile='$HOME/.ssh/known_hosts' -o LogLevel=ERROR" \
  "$repo_root/deploy/aws/backup-data.sh" \
  "$repo_root/deploy/aws/timing-server-dev.service" \
  "$repo_root/deploy/aws/timing-server-candidate.service" \
  "$ssh_target:/tmp/"

if [ "$skip_backup" != true ]; then
  backup_output="$(ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n env TIMING_BACKUP_RETENTION='$backup_retention' bash /tmp/backup-data.sh")"
  printf '%s\n' "$backup_output"
  backup_id="$(printf '%s\n' "$backup_output" | awk -F= '$1 == "backup_id" { print $2 }')"
  if [[ ! "$backup_id" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]; then
    echo "Remote backup did not return a valid backup ID." >&2
    exit 65
  fi

  local_backup_directory="$local_backup_root/$backup_id"
  install -d -m 0700 "$local_backup_directory"
  ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n tar -C /var/backups/timing -cf - postgres-$backup_id.dump redis-$backup_id.tar.gz" \
    | tar -C "$local_backup_directory" -xf -
  chmod 0600 "$local_backup_directory"/*

  remote_backup_hashes="$(ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n sha256sum /var/backups/timing/postgres-$backup_id.dump /var/backups/timing/redis-$backup_id.tar.gz" \
    | awk '{print $1}' | sort)"
  local_backup_hashes="$(shasum -a 256 "$local_backup_directory"/* | awk '{print $1}' | sort)"
  if [ "$remote_backup_hashes" != "$local_backup_hashes" ]; then
    echo "Off-host backup hash verification failed." >&2
    exit 74
  fi
  printf 'local_backup_directory=%s\n' "$local_backup_directory"
fi

ssh "${ssh_options[@]}" "$ssh_target" \
  "sudo -n env RELEASE_ID='$release_id' EXPECTED_DLL_SHA='$dll_sha' LOCK_TOKEN='$lock_token' bash -s" <<'REMOTE'
set -euo pipefail
release_root="/opt/timing/releases/$RELEASE_ID"
upload_root="/tmp/timing-upload-$RELEASE_ID"
lock_path=/run/lock/timing-qa-deploy.lock

test -f "$lock_path/owner"
test "$(cat "$lock_path/owner")" = "$LOCK_TOKEN"
test -s /etc/timing/qa-secrets.env
test ! -e /etc/timing/qa-overrides.env
prod_service_state="$(systemctl is-active timing-server-prod.service 2>/dev/null || true)"
prod_service_boot_state="$(systemctl is-enabled timing-server-prod.service 2>/dev/null || true)"
case "$prod_service_state:$prod_service_boot_state" in
  active:enabled|inactive:disabled)
    ;;
  *)
    echo "Production service is in an unexpected state: $prod_service_state/$prod_service_boot_state" >&2
    exit 65
    ;;
esac

if [ -e "$release_root" ]; then
  echo "Release already exists: $release_root" >&2
  exit 65
fi

install -d -m 0755 -o root -g root "$release_root"
cp -a "$upload_root/." "$release_root/"
chown -R root:root "$release_root"
find "$release_root" -type d -exec chmod 0755 {} +
find "$release_root" -type f -exec chmod 0644 {} +
chmod 0755 "$release_root/app/Timing.Server"
actual_dll_sha="$(sha256sum "$release_root/app/Timing.Server.dll" | awk '{print $1}')"
test "$actual_dll_sha" = "$EXPECTED_DLL_SHA"

install -m 0644 /tmp/timing-server-dev.service /etc/systemd/system/timing-server-dev.service
install -m 0644 /tmp/timing-server-candidate.service /etc/systemd/system/timing-server-candidate.service
ln -sfn "releases/$RELEASE_ID" /opt/timing/candidate-qa
systemctl daemon-reload
cleanup_candidate() {
  systemctl stop timing-server-candidate.service 2>/dev/null || true
  rm -f /opt/timing/candidate-qa
}
trap cleanup_candidate EXIT
systemctl reset-failed timing-server-candidate.service 2>/dev/null || true
systemctl start timing-server-candidate.service

candidate_body=""
for _ in $(seq 1 80); do
  candidate_body="$(curl -fsS --max-time 2 http://127.0.0.1:5093/health/ready 2>/dev/null || true)"
  if printf '%s' "$candidate_body" | grep -q "\"releaseId\":\"$RELEASE_ID\""; then
    break
  fi
  sleep 0.25
done
if ! printf '%s' "$candidate_body" | grep -q '"status":"ready"' ||
   ! printf '%s' "$candidate_body" | grep -q '"dependency":"redis"' ||
   ! printf '%s' "$candidate_body" | grep -Eq \
     '"adRewardEnabled"[[:space:]]*:[[:space:]]*true[[:space:]]*[,}]' ||
   ! printf '%s' "$candidate_body" | grep -Eq \
     '"dailyBaseTickets"[[:space:]]*:[[:space:]]*3[[:space:]]*[,}]' ||
   ! printf '%s' "$candidate_body" | grep -Eq \
     '"maximumAdBonusTickets"[[:space:]]*:[[:space:]]*2[[:space:]]*[,}]' ||
   ! printf '%s' "$candidate_body" | grep -Eq \
     '"maximumConnectionsPerUser"[[:space:]]*:[[:space:]]*1[[:space:]]*[,}]'; then
  journalctl -u timing-server-candidate.service --no-pager -n 100 -p warning || true
  exit 1
fi
trap - EXIT
printf 'candidate_ready=%s\n' "$candidate_body"
REMOTE

ssh "${ssh_options[@]}" \
  -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=5 \
  -o ServerAliveCountMax=2 \
  -N \
  -L "127.0.0.1:$candidate_tunnel_port:127.0.0.1:5093" \
  "$ssh_target" &
tunnel_pid=$!

candidate_tunnel_body=""
for _ in $(seq 1 40); do
  candidate_tunnel_body="$(curl -fsS --max-time 1 "http://127.0.0.1:$candidate_tunnel_port/health/ready" 2>/dev/null || true)"
  if printf '%s' "$candidate_tunnel_body" | grep -q "\"releaseId\":\"$release_id\""; then
    break
  fi
  if ! kill -0 "$tunnel_pid" >/dev/null 2>&1; then
    wait "$tunnel_pid" || true
    tunnel_pid=""
    echo "The SSH tunnel to the candidate server exited before it became ready." >&2
    exit 1
  fi
  sleep 0.25
done
if ! printf '%s' "$candidate_tunnel_body" | grep -q '"status":"ready"'; then
  echo "The candidate was not reachable through the local SSH tunnel." >&2
  exit 1
fi

candidate_smoke="$(node "$repo_root/tests/load/websocket-smoke.mjs" \
  "ws://127.0.0.1:$candidate_tunnel_port/ws" "dev:deploy-smoke")"
printf 'candidate_websocket_smoke=%s\n' "$candidate_smoke"
kill "$tunnel_pid" >/dev/null 2>&1 || true
wait "$tunnel_pid" >/dev/null 2>&1 || true
tunnel_pid=""

ssh "${ssh_options[@]}" "$ssh_target" \
  "sudo -n env RELEASE_ID='$release_id' LOCK_TOKEN='$lock_token' bash -s" <<'REMOTE'
set -euo pipefail
lock_path=/run/lock/timing-qa-deploy.lock
upload_root="/tmp/timing-upload-$RELEASE_ID"
test -f "$lock_path/owner"
test "$(cat "$lock_path/owner")" = "$LOCK_TOKEN"
test "$(readlink /opt/timing/candidate-qa)" = "releases/$RELEASE_ID"
test "$(systemctl is-active timing-server-candidate.service)" = active

candidate_body="$(curl -fsS --max-time 2 http://127.0.0.1:5093/health/ready)"
if ! printf '%s' "$candidate_body" | grep -q "\"releaseId\":\"$RELEASE_ID\""; then
  exit 1
fi
systemctl stop timing-server-candidate.service

old_target="$(readlink /opt/timing/current-qa)"
rm -f /opt/timing/.previous-qa.new /opt/timing/.current-qa.new
ln -s "$old_target" /opt/timing/.previous-qa.new
mv -Tf /opt/timing/.previous-qa.new /opt/timing/previous-qa
ln -s "releases/$RELEASE_ID" /opt/timing/.current-qa.new
mv -Tf /opt/timing/.current-qa.new /opt/timing/current-qa

rollback() {
  rm -f /opt/timing/.current-qa.rollback
  ln -s "$old_target" /opt/timing/.current-qa.rollback
  mv -Tf /opt/timing/.current-qa.rollback /opt/timing/current-qa
  systemctl reset-failed timing-server-dev.service 2>/dev/null || true
  systemctl restart timing-server-dev.service
  for _ in $(seq 1 80); do
    if curl -fsS --max-time 2 http://127.0.0.1:5092/health/ready >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.25
  done
  echo "QA rollback did not become ready." >&2
  return 1
}

systemctl reset-failed timing-server-dev.service 2>/dev/null || true
if ! systemctl restart timing-server-dev.service; then
  rollback
  exit 1
fi

ready_body=""
for _ in $(seq 1 80); do
  ready_body="$(curl -fsS --max-time 2 http://127.0.0.1:5092/health/ready 2>/dev/null || true)"
  if printf '%s' "$ready_body" | grep -q "\"releaseId\":\"$RELEASE_ID\""; then
    break
  fi
  sleep 0.25
done
if ! printf '%s' "$ready_body" | grep -q '"status":"ready"' ||
   ! printf '%s' "$ready_body" | grep -q '"dependency":"redis+postgres"' ||
   ! printf '%s' "$ready_body" | grep -Eq \
     '"adRewardEnabled"[[:space:]]*:[[:space:]]*true[[:space:]]*[,}]' ||
   ! printf '%s' "$ready_body" | grep -Eq \
     '"dailyBaseTickets"[[:space:]]*:[[:space:]]*3[[:space:]]*[,}]' ||
   ! printf '%s' "$ready_body" | grep -Eq \
     '"maximumAdBonusTickets"[[:space:]]*:[[:space:]]*2[[:space:]]*[,}]' ||
   ! printf '%s' "$ready_body" | grep -Eq \
     '"maximumConnectionsPerUser"[[:space:]]*:[[:space:]]*1[[:space:]]*[,}]'; then
  rollback
  exit 1
fi

rm -f /opt/timing/candidate-qa
rm -rf "$upload_root"
printf 'release_id=%s\ninternal_ready=%s\n' "$RELEASE_ID" "$ready_body"
REMOTE

rollback_public_release() {
  ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n env RELEASE_ID='$release_id' LOCK_TOKEN='$lock_token' bash -s" <<'REMOTE'
set -euo pipefail
lock_path=/run/lock/timing-qa-deploy.lock
test -f "$lock_path/owner"
test "$(cat "$lock_path/owner")" = "$LOCK_TOKEN"
test "$(readlink /opt/timing/current-qa)" = "releases/$RELEASE_ID"
previous_target="$(readlink /opt/timing/previous-qa)"
rm -f /opt/timing/.current-qa.rollback
ln -s "$previous_target" /opt/timing/.current-qa.rollback
mv -Tf /opt/timing/.current-qa.rollback /opt/timing/current-qa
systemctl reset-failed timing-server-dev.service 2>/dev/null || true
systemctl restart timing-server-dev.service
for _ in $(seq 1 80); do
  if curl -fsS --max-time 2 http://127.0.0.1:5092/health/ready >/dev/null 2>&1; then
    exit 0
  fi
  sleep 0.25
done
echo "QA rollback did not become ready." >&2
exit 1
REMOTE
}

public_body="$(curl -fsS --max-time 10 "$public_ready_url" 2>/dev/null || true)"
if ! printf '%s' "$public_body" | grep -q "\"releaseId\":\"$release_id\"" ||
   ! printf '%s' "$public_body" | grep -Eq \
     '"adRewardEnabled"[[:space:]]*:[[:space:]]*true[[:space:]]*[,}]' ||
   ! printf '%s' "$public_body" | grep -Eq \
     '"dailyBaseTickets"[[:space:]]*:[[:space:]]*3[[:space:]]*[,}]' ||
   ! printf '%s' "$public_body" | grep -Eq \
     '"maximumAdBonusTickets"[[:space:]]*:[[:space:]]*2[[:space:]]*[,}]' ||
   ! printf '%s' "$public_body" | grep -Eq \
     '"maximumConnectionsPerUser"[[:space:]]*:[[:space:]]*1[[:space:]]*[,}]'; then
  echo "Public readiness did not report the new release and 3+2 admission policy; rolling back." >&2
  rollback_public_release
  exit 1
fi

if ! public_smoke="$(node "$repo_root/tests/load/websocket-smoke.mjs" \
  "$public_ws_url" "dev:deploy-smoke")"; then
  echo "Public WebSocket authentication/bootstrap smoke failed; rolling back." >&2
  rollback_public_release
  exit 1
fi
printf 'public_websocket_smoke=%s\n' "$public_smoke"
verify_production_unchanged

run_release_retention() {
  ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n env RELEASE_RETENTION='$release_retention' bash -s" <<'REMOTE'
set -euo pipefail
current_release="$(readlink -f /opt/timing/current-qa)"
previous_release="$(readlink -f /opt/timing/previous-qa)"
mapfile -t versioned_releases < <(
  find /opt/timing/releases -mindepth 2 -maxdepth 2 -type f \
    -name manifest.json -printf '%T@ %h\n' \
    | sort -nr \
    | awk '{print $2}'
)
kept_unprotected=0
for release_path in "${versioned_releases[@]}"; do
  if [ "$release_path" = "$current_release" ] || [ "$release_path" = "$previous_release" ]; then
    continue
  fi
  kept_unprotected=$((kept_unprotected + 1))
  if [ "$kept_unprotected" -gt "$RELEASE_RETENTION" ]; then
    release_name="$(basename "$release_path")"
    manifest_id="$(sed -n 's/^  "releaseId": "\([A-Za-z0-9._-]\{1,128\}\)",$/\1/p' "$release_path/manifest.json" 2>/dev/null || true)"
    if [[ "$release_name" =~ ^[A-Za-z0-9._-]{1,128}$ ]] &&
       [ "$manifest_id" = "$release_name" ]; then
      rm -rf -- "$release_path"
    fi
  fi
done
REMOTE
}

if ! run_release_retention; then
  echo "WARNING: QA is healthy, but old release retention failed. Clean it up separately." >&2
fi

printf 'QA deployment complete.\nrelease_id=%s\ndll_sha256=%s\npublic_ready=%s\n' \
  "$release_id" "$dll_sha" "$public_body"
