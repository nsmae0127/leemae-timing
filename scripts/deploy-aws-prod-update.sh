#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
remote_host="${TIMING_AWS_HOST:-13.124.169.109}"
remote_user="${TIMING_AWS_USER:-ubuntu}"
key_file="${TIMING_AWS_KEY:-$repo_root/secrets/infrastructure/aws/timing-aws-ssh.pem}"
prod_ready_url="${TIMING_PROD_READY_URL:-https://prod.13.124.169.109.sslip.io/health/ready}"
prod_ws_url="${TIMING_PROD_WS_URL:-https://prod.13.124.169.109.sslip.io/ws}"
public_origin="${TIMING_PROD_PUBLIC_ORIGIN:-https://leemae-timing.apps.tossmini.com}"
private_origin="${TIMING_PROD_PRIVATE_ORIGIN:-https://leemae-timing.private-apps.tossmini.com}"
local_backup_root="${TIMING_LOCAL_BACKUP_ROOT:-$HOME/timing-backups}"
backup_retention="${TIMING_BACKUP_RETENTION:-10}"
rollback_timeout="${TIMING_PROD_UPDATE_ROLLBACK_SECONDS:-120}"
expected_share_reward_enabled="${TIMING_EXPECT_SHARE_REWARD_ENABLED:-true}"
expected_ad_reward_enabled="${TIMING_EXPECT_AD_REWARD_ENABLED:-true}"
allow_midday_ranking_cutover="${TIMING_ALLOW_MIDDAY_RANKING_CUTOVER:-false}"

usage() {
  cat <<'USAGE'
Usage:
  deploy-aws-prod-update.sh prepare
  deploy-aws-prod-update.sh cutover <release-id> --confirm-release <release-id>
  deploy-aws-prod-update.sh discard <release-id> --confirm-release <release-id>
  deploy-aws-prod-update.sh rollback <release-id> --confirm-release <release-id>

`prepare` requires a completely clean tracked commit, runs Release tests,
builds a hashed linux-x64 artifact, snapshots PostgreSQL and Redis to an
off-host verified backup, installs a versioned release, and smokes it on the
isolated loopback candidate port. The active production service and route are
not changed.

`cutover` requires the release ID twice as an explicit operator gate. It
performs a short stop/symlink/start cutover, verifies readiness and all
WebSocket origin rules, and then disarms the remote rollback timer. By default
it may start only from 00:00 through 00:14 Asia/Seoul so one daily ranking day
does not span two ranking or ticket policies. Set
TIMING_ALLOW_MIDDAY_RANKING_CUTOVER=true only for an explicitly approved
exception. The single service restart closes
in-flight WebSockets and does not refund an already consumed round ticket.

`discard` removes only a prepared release whose exact staged marker matches.
It verifies the active service and health, and refuses to remove current-prod,
previous-prod, or an in-flight cutover. Off-host release and data backups are
retained.

`rollback` explicitly returns an in-flight update to the previous binary.
Rollback never restores PostgreSQL or Redis; database changes must follow
expand/contract compatibility with the previous release.
USAGE
}

if [ "$#" -eq 0 ]; then
  usage >&2
  exit 64
fi
action="$1"
release_id=""
case "$action" in
  prepare)
    [ "$#" -eq 1 ] || { usage >&2; exit 64; }
    ;;
  cutover | discard | rollback)
    [ "$#" -eq 4 ] || { usage >&2; exit 64; }
    release_id="$2"
    [ "$3" = --confirm-release ] || { usage >&2; exit 64; }
    [ "$4" = "$release_id" ] || {
      echo "The confirmation release ID does not match." >&2
      exit 64
    }
    ;;
  -h | --help)
    usage
    exit 0
    ;;
  *)
    usage >&2
    exit 64
    ;;
esac
if [ -n "$release_id" ] &&
   { [[ ! "$release_id" =~ ^[A-Za-z0-9._-]{1,128}$ ]] ||
     [ "$release_id" = . ] ||
     [ "$release_id" = .. ]; }; then
  echo "The production update release ID is invalid." >&2
  exit 64
fi
if [[ ! "$backup_retention" =~ ^[0-9]+$ ]] ||
   [ "$backup_retention" -lt 2 ] ||
   [ "$backup_retention" -gt 100 ]; then
  echo "TIMING_BACKUP_RETENTION must be between 2 and 100." >&2
  exit 64
fi
if [[ ! "$rollback_timeout" =~ ^[0-9]+$ ]] ||
   [ "$rollback_timeout" -lt 60 ] ||
   [ "$rollback_timeout" -gt 600 ]; then
  echo "TIMING_PROD_UPDATE_ROLLBACK_SECONDS must be between 60 and 600." >&2
  exit 64
fi
if [ "$expected_share_reward_enabled" != true ] &&
   [ "$expected_share_reward_enabled" != false ]; then
  echo "TIMING_EXPECT_SHARE_REWARD_ENABLED must be either true or false." >&2
  exit 64
fi
if [ "$expected_ad_reward_enabled" != true ] &&
   [ "$expected_ad_reward_enabled" != false ]; then
  echo "TIMING_EXPECT_AD_REWARD_ENABLED must be either true or false." >&2
  exit 64
fi
if [ "$allow_midday_ranking_cutover" != true ] &&
   [ "$allow_midday_ranking_cutover" != false ]; then
  echo "TIMING_ALLOW_MIDDAY_RANKING_CUTOVER must be either true or false." >&2
  exit 64
fi
for origin in "$public_origin" "$private_origin"; do
  if [[ ! "$origin" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ ]]; then
    echo "Production origins must be canonical HTTPS origins." >&2
    exit 64
  fi
done
if [ "$public_origin" = "$private_origin" ]; then
  echo "The public and private Toss origins must be distinct." >&2
  exit 64
fi
if [[ ! "$prod_ready_url" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/[^[:space:]]*$ ]] ||
   [[ ! "$prod_ws_url" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/[^[:space:]]*$ ]]; then
  echo "Production probe URLs must use HTTPS." >&2
  exit 64
fi
if [[ "$local_backup_root" != /* ]] ||
   [[ "$local_backup_root/" == "$repo_root/"* ]]; then
  echo "TIMING_LOCAL_BACKUP_ROOT must be an absolute path outside the repository." >&2
  exit 64
fi
if [ "$action" = prepare ]; then
  command -v git >/dev/null 2>&1 || {
    echo "Required preparation command is missing: git" >&2
    exit 69
  }
  git -C "$repo_root" diff --check
  if [ -n "$(git -C "$repo_root" status --porcelain --untracked-files=all)" ]; then
    echo "Production update preparation requires a completely clean worktree." >&2
    exit 65
  fi
fi
if [ ! -r "$key_file" ]; then
  echo "The AWS SSH key is not readable." >&2
  exit 66
fi
for command_name in curl grep install ssh tar; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "Required command is missing: $command_name" >&2
    exit 69
  }
done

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
release_root=""
artifact_archive=""
remote_upload=""
lock_token=""
remote_lock_acquired=false
cutover_open=false

release_remote_lock() {
  if [ "$remote_lock_acquired" != true ]; then
    return
  fi
  ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n env LOCK_TOKEN='$lock_token' bash -s" >/dev/null 2>&1 <<'REMOTE' || return 1
set -euo pipefail
lock_path=/run/lock/timing-prod-deploy.lock
if [ -f "$lock_path/owner" ] && [ "$(cat "$lock_path/owner")" = "$LOCK_TOKEN" ]; then
  rm -f "$lock_path/owner"
  rmdir "$lock_path"
fi
REMOTE
  remote_lock_acquired=false
}

remote_update_rollback() {
  local target_release_id="$1"
  if [ "$remote_lock_acquired" = true ]; then
    ssh "${ssh_options[@]}" "$ssh_target" \
      "sudo -n env TIMING_LOCK_TOKEN='$lock_token' /usr/local/sbin/timing-prod-update-rollback '$target_release_id'"
    remote_lock_acquired=false
  else
    ssh "${ssh_options[@]}" "$ssh_target" \
      "sudo -n /usr/local/sbin/timing-prod-update-rollback '$target_release_id'"
  fi
}

cleanup() {
  local exit_code=$?
  trap - EXIT INT TERM
  if [ "$cutover_open" = true ] && [ -n "$release_id" ]; then
    echo "The update did not finalize; requesting binary rollback." >&2
    if remote_update_rollback "$release_id" >/dev/null 2>&1; then
      cutover_open=false
    else
      echo "WARNING: rollback could not be confirmed; the remote rollback timer remains armed." >&2
    fi
  fi
  release_remote_lock || true
  if [ -n "$remote_upload" ]; then
    ssh "${ssh_options[@]}" "$ssh_target" \
      "rm -rf -- '$remote_upload'" >/dev/null 2>&1 || true
  fi
  [ -z "$release_root" ] || rm -rf "$release_root"
  [ -z "$artifact_archive" ] || rm -f "$artifact_archive"
  exit "$exit_code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

acquire_remote_lock() {
  lock_token="prod-update.$$.${RANDOM}.${RANDOM}"
  ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n env LOCK_TOKEN='$lock_token' bash -s" <<'REMOTE'
set -euo pipefail
install -d -m 0755 /run/lock
lock_path=/run/lock/timing-prod-deploy.lock
if ! mkdir "$lock_path" 2>/dev/null; then
  echo "Another production operation holds the remote lock." >&2
  exit 75
fi
printf '%s\n' "$LOCK_TOKEN" > "$lock_path/owner"
REMOTE
  remote_lock_acquired=true
}

websocket_http_status() {
  local origin="$1"
  curl --http1.1 --silent --output /dev/null --write-out '%{http_code}' \
    --max-time 5 \
    -H "Origin: $origin" \
    -H 'Connection: Upgrade' \
    -H 'Upgrade: websocket' \
    -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
    -H 'Sec-WebSocket-Version: 13' \
    "$prod_ws_url" 2>/dev/null || true
}

verify_public_release() {
  local expected_release_id="$1"
  local ready_body public_status private_status rejected_status
  ready_body="$(curl --fail --silent --show-error --max-time 10 "$prod_ready_url")" || return 1
  if ! printf '%s' "$ready_body" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"ready"' ||
     ! printf '%s' "$ready_body" | grep -Fq "\"releaseId\":\"$expected_release_id\"" ||
     ! printf '%s' "$ready_body" | grep -Eq '"dependency"[[:space:]]*:[[:space:]]*"redis\+postgres\+mtls"' ||
     ! printf '%s' "$ready_body" | grep -Eq \
       "\"shareRewardEnabled\"[[:space:]]*:[[:space:]]*$expected_share_reward_enabled[[:space:]]*[,}]" ||
     ! printf '%s' "$ready_body" | grep -Eq \
       "\"adRewardEnabled\"[[:space:]]*:[[:space:]]*$expected_ad_reward_enabled[[:space:]]*[,}]"; then
    echo "Production readiness did not match the expected release, dependencies, or reward states." >&2
    return 1
  fi
  public_status="$(websocket_http_status "$public_origin")"
  private_status="$(websocket_http_status "$private_origin")"
  rejected_status="$(websocket_http_status 'https://untrusted.invalid')"
  if [ "$public_status" != 101 ] || [ "$private_status" != 101 ] ||
     [ "$rejected_status" != 403 ]; then
    echo "Production WebSocket origin checks failed (public=$public_status, private=$private_status, rejected=$rejected_status)." >&2
    return 1
  fi
}

run_prepare() {
  local command_name source_commit server_sha dll_sha stages_sha titles_sha
  local prod_env_sha candidate_env_sha snapshot_sha candidate_service_sha rollback_sha
  local artifact_sha backup_output backup_id local_backup_directory
  local remote_backup_hashes local_backup_hashes

  for command_name in awk dotnet git sed shasum sort; do
    command -v "$command_name" >/dev/null 2>&1 || {
      echo "Required preparation command is missing: $command_name" >&2
      exit 69
    }
  done
  git -C "$repo_root" diff --check
  if [ -n "$(git -C "$repo_root" status --porcelain --untracked-files=all)" ]; then
    echo "Production update preparation requires a completely clean worktree." >&2
    exit 65
  fi
  git -C "$repo_root" ls-files --error-unmatch \
    scripts/deploy-aws-prod-update.sh \
    deploy/aws/prod.env.example \
    deploy/aws/backup-data.sh \
    deploy/aws/timing-server-prod.service \
    deploy/aws/timing-server-prod-candidate.service \
    deploy/aws/timing-prod-update-rollback.sh >/dev/null

  source_commit="$(git -C "$repo_root" rev-parse HEAD)"
  release_id="${TIMING_RELEASE_ID:-$(date -u +%Y%m%dT%H%M%SZ)-${source_commit:0:12}-clean}"
  if [[ ! "$release_id" =~ ^[A-Za-z0-9._-]{1,128}$ ]] ||
     [ "$release_id" = . ] ||
     [ "$release_id" = .. ]; then
    echo "TIMING_RELEASE_ID contains unsupported characters." >&2
    exit 64
  fi

  release_root="$(mktemp -d "${TMPDIR:-/tmp}/timing-prod-update.XXXXXX")"
  artifact_archive="$(mktemp "${TMPDIR:-/tmp}/timing-prod-update-artifact.XXXXXX")"
  mkdir -p "$release_root/app" "$release_root/ops"

  dotnet test "$repo_root/Timing.sln" --configuration Release
  dotnet publish "$repo_root/src/server/Timing.Server/Timing.Server.csproj" \
    --configuration Release \
    --runtime linux-x64 \
    --self-contained true \
    --output "$release_root/app" \
    /p:DebugType=none \
    /p:DebugSymbols=false

  install -m 0644 "$repo_root/deploy/aws/prod.env.example" "$release_root/prod.env"
  sed -i.bak "s/replace-at-deploy-time/$release_id/g" "$release_root/prod.env"
  rm -f "$release_root/prod.env.bak"
  install -m 0644 "$release_root/prod.env" "$release_root/candidate-prod.env"
  sed -i.bak \
    -e 's|http://127\.0\.0\.1:5091|http://127.0.0.1:5094|' \
    -e 's|Storage__PointLedgerMode="Postgres"|Storage__PointLedgerMode="Redis"|' \
    -e 's|GameAnalytics__Enabled="true"|GameAnalytics__Enabled="false"|' \
    -e 's|GameAnalytics__DailyRetentionDays="400"|GameAnalytics__DailyRetentionDays="7"|' \
    -e "s|timing:prod:|timing:prod-candidate:$release_id:|g" \
    "$release_root/candidate-prod.env"
  rm -f "$release_root/candidate-prod.env.bak"
  grep -Fqx 'ASPNETCORE_URLS="http://127.0.0.1:5094"' \
    "$release_root/candidate-prod.env"
  grep -Fqx 'Storage__PointLedgerMode="Redis"' \
    "$release_root/candidate-prod.env"
  grep -Fqx 'GameAnalytics__DailyRetentionDays="7"' \
    "$release_root/candidate-prod.env"
  grep -Fqx 'GameAnalytics__Enabled="false"' \
    "$release_root/candidate-prod.env"
  if grep -Fq 'http://127.0.0.1:5091' "$release_root/candidate-prod.env" ||
     grep -Fq 'timing:prod:' "$release_root/candidate-prod.env"; then
    echo "The isolated candidate environment still contains active-production settings." >&2
    exit 65
  fi
  install -m 0644 "$repo_root/deploy/aws/backup-data.sh" "$release_root/ops/backup-data.sh"
  install -m 0644 "$repo_root/deploy/aws/timing-server-prod.service" "$release_root/ops/timing-server-prod.service"
  install -m 0644 "$repo_root/deploy/aws/timing-server-prod-candidate.service" "$release_root/ops/timing-server-prod-candidate.service"
  install -m 0644 "$repo_root/deploy/aws/timing-prod-update-rollback.sh" "$release_root/ops/timing-prod-update-rollback.sh"

  git -C "$repo_root" archive --format=tar.gz \
    --output="$release_root/source-snapshot.tar.gz" \
    HEAD -- Timing.sln Directory.Build.props global.json src/server \
    src/client/public/data/stages.json src/client/public/data/titles.json
  if find "$release_root/app" -type f \
    \( -name '.env' -o -name '.env.*' -o -name '*.pem' -o -name '*.key' \
       -o -name '*.p12' -o -name '*.pfx' \) -print -quit | grep -q .; then
    echo "The production update publish unexpectedly contains secret material." >&2
    exit 65
  fi

  server_sha="$(shasum -a 256 "$release_root/app/Timing.Server" | awk '{print $1}')"
  dll_sha="$(shasum -a 256 "$release_root/app/Timing.Server.dll" | awk '{print $1}')"
  stages_sha="$(shasum -a 256 "$release_root/app/data/stages.json" | awk '{print $1}')"
  titles_sha="$(shasum -a 256 "$release_root/app/data/titles.json" | awk '{print $1}')"
  prod_env_sha="$(shasum -a 256 "$release_root/prod.env" | awk '{print $1}')"
  candidate_env_sha="$(shasum -a 256 "$release_root/candidate-prod.env" | awk '{print $1}')"
  snapshot_sha="$(shasum -a 256 "$release_root/source-snapshot.tar.gz" | awk '{print $1}')"
  candidate_service_sha="$(shasum -a 256 "$release_root/ops/timing-server-prod-candidate.service" | awk '{print $1}')"
  rollback_sha="$(shasum -a 256 "$release_root/ops/timing-prod-update-rollback.sh" | awk '{print $1}')"
  printf '{\n  "releaseId": "%s",\n  "builtAtUtc": "%s",\n  "sourceCommit": "%s",\n  "sourceDirty": false,\n  "runtime": "linux-x64",\n  "protocolVersion": 2,\n  "sha256": {\n    "Timing.Server": "%s",\n    "Timing.Server.dll": "%s",\n    "data/stages.json": "%s",\n    "data/titles.json": "%s",\n    "prod.env": "%s",\n    "candidate-prod.env": "%s",\n    "source-snapshot.tar.gz": "%s",\n    "ops/timing-server-prod-candidate.service": "%s",\n    "ops/timing-prod-update-rollback.sh": "%s"\n  }\n}\n' \
    "$release_id" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$source_commit" \
    "$server_sha" "$dll_sha" "$stages_sha" "$titles_sha" "$prod_env_sha" \
    "$candidate_env_sha" "$snapshot_sha" "$candidate_service_sha" "$rollback_sha" \
    > "$release_root/manifest.json"

  tar -C "$release_root" -czf "$artifact_archive" .
  artifact_sha="$(shasum -a 256 "$artifact_archive" | awk '{print $1}')"
  local_release_directory="$local_backup_root/releases/$release_id"
  [ ! -e "$local_release_directory" ] || {
    echo "The local release archive already exists." >&2
    exit 65
  }
  install -d -m 0700 "$local_release_directory"
  install -m 0600 "$artifact_archive" "$local_release_directory/release.tar.gz"
  install -m 0600 "$release_root/manifest.json" "$local_release_directory/manifest.json"
  printf '%s  %s\n' "$artifact_sha" release.tar.gz > "$local_release_directory/SHA256SUMS"
  chmod 0600 "$local_release_directory/SHA256SUMS"

  acquire_remote_lock
  remote_upload="/tmp/timing-prod-update-upload-$release_id"
  ssh "${ssh_options[@]}" "$ssh_target" \
    "umask 077; test ! -e '$remote_upload'; mkdir '$remote_upload'"
  tar -C "$release_root" -cf - . |
    ssh "${ssh_options[@]}" "$ssh_target" "tar -C '$remote_upload' -xf -"

  backup_output="$(ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n env TIMING_ENV_FILE=/etc/timing/prod-secrets.env TIMING_BACKUP_RETENTION='$backup_retention' bash '$remote_upload/ops/backup-data.sh'")"
  backup_id="$(printf '%s\n' "$backup_output" | awk -F= '$1 == "backup_id" { print $2 }')"
  unset backup_output
  [[ "$backup_id" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || {
    echo "The production backup did not return a valid ID." >&2
    exit 65
  }
  local_backup_directory="$local_backup_root/$backup_id"
  [ ! -e "$local_backup_directory" ] || {
    echo "The local backup directory already exists." >&2
    exit 65
  }
  install -d -m 0700 "$local_backup_directory"
  ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n tar -C /var/backups/timing -cf - postgres-$backup_id.dump redis-$backup_id.tar.gz" |
    tar -C "$local_backup_directory" -xf -
  chmod 0600 "$local_backup_directory"/*
  remote_backup_hashes="$(ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n sha256sum /var/backups/timing/postgres-$backup_id.dump /var/backups/timing/redis-$backup_id.tar.gz" |
    awk '{print $1}' | sort)"
  local_backup_hashes="$(shasum -a 256 "$local_backup_directory"/* | awk '{print $1}' | sort)"
  [ "$remote_backup_hashes" = "$local_backup_hashes" ] || {
    echo "The off-host production backup hash verification failed." >&2
    exit 74
  }

  ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n env RELEASE_ID='$release_id' EXPECTED_DLL_SHA='$dll_sha' EXPECTED_PROD_ENV_SHA='$prod_env_sha' EXPECTED_CANDIDATE_ENV_SHA='$candidate_env_sha' EXPECTED_CANDIDATE_SERVICE_SHA='$candidate_service_sha' EXPECTED_ROLLBACK_SHA='$rollback_sha' EXPECTED_SHARE_REWARD_ENABLED='$expected_share_reward_enabled' EXPECTED_AD_REWARD_ENABLED='$expected_ad_reward_enabled' LOCK_TOKEN='$lock_token' UPLOAD_ROOT='$remote_upload' PUBLIC_ORIGIN='$public_origin' PRIVATE_ORIGIN='$private_origin' bash -s" <<'REMOTE'
set -euo pipefail
release_root="/opt/timing/releases/$RELEASE_ID"
lock_path=/run/lock/timing-prod-deploy.lock
for command_name in caddy chmod chown cmp cp curl find grep id install ln mv readlink rm seq sha256sum sleep sudo systemctl; do
  command -v "$command_name" >/dev/null 2>&1 || exit 69
done
test -f "$lock_path/owner"
test "$(cat "$lock_path/owner")" = "$LOCK_TOKEN"
test -s /etc/timing/prod-secrets.env
id timing-prod >/dev/null 2>&1
sudo -n -u timing-prod test -r /etc/timing/secrets/apps-in-toss/current/client-cert.pem
sudo -n -u timing-prod test -r /etc/timing/secrets/apps-in-toss/current/client-key.pem
test "$(systemctl is-active timing-server-prod.service)" = active
test "$(systemctl is-enabled timing-server-prod.service)" = enabled
test "$(systemctl is-active timing-server-prod-candidate.service 2>/dev/null || true)" != active
current_target="$(readlink /opt/timing/current-prod)"
[[ "$current_target" =~ ^releases/[A-Za-z0-9._-]{1,128}$ ]]
test -d "/opt/timing/$current_target"
test ! -e "$release_root"
test ! -e /etc/timing/prod-update-release
test ! -e /etc/timing/staged-prod-update
test ! -e /opt/timing/candidate-prod
test ! -L /opt/timing/candidate-prod

caddy_state_root=/etc/timing/caddy
active_site="$(cat "$caddy_state_root/active-site-path")"
[[ "$active_site" =~ ^/etc/caddy/conf\.d/[A-Za-z0-9._-]+\.caddy$ ]]
cmp -s "$active_site" "$caddy_state_root/production.caddy"
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
cmp -s /etc/systemd/system/timing-server-prod.service \
  "$UPLOAD_ROOT/ops/timing-server-prod.service"

current_id="${current_target#releases/}"
test -r /etc/timing/active-prod-release
test "$(cat /etc/timing/active-prod-release)" = "$current_id"
current_ready="$(curl -fsS --max-time 3 http://127.0.0.1:5091/health/ready)"
printf '%s' "$current_ready" | grep -Fq "\"releaseId\":\"$current_id\""
printf '%s' "$current_ready" | grep -Eq '"dependency"[[:space:]]*:[[:space:]]*"redis\+postgres\+mtls"'

stage_complete=false
cleanup_candidate() {
  exit_code=$?
  systemctl stop timing-server-prod-candidate.service >/dev/null 2>&1 || true
  rm -f /opt/timing/candidate-prod
  if [ -r /etc/timing/staged-prod-update ] &&
     [ "$(cat /etc/timing/staged-prod-update)" = "$RELEASE_ID" ]; then
    rm -f /etc/timing/staged-prod-update
  fi
  if [ "$stage_complete" != true ]; then
    rm -rf -- "$release_root"
  fi
  trap - EXIT
  exit "$exit_code"
}
trap cleanup_candidate EXIT

install -d -m 0755 -o root -g root "$release_root"
cp -a "$UPLOAD_ROOT/." "$release_root/"
chown -R root:root "$release_root"
find "$release_root" -type d -exec chmod 0755 {} +
find "$release_root" -type f -exec chmod 0644 {} +
chmod 0755 "$release_root/app/Timing.Server"
test "$(sha256sum "$release_root/app/Timing.Server.dll" | awk '{print $1}')" = "$EXPECTED_DLL_SHA"
test "$(sha256sum "$release_root/prod.env" | awk '{print $1}')" = "$EXPECTED_PROD_ENV_SHA"
test "$(sha256sum "$release_root/candidate-prod.env" | awk '{print $1}')" = "$EXPECTED_CANDIDATE_ENV_SHA"
test "$(sha256sum "$release_root/ops/timing-server-prod-candidate.service" | awk '{print $1}')" = "$EXPECTED_CANDIDATE_SERVICE_SHA"
test "$(sha256sum "$release_root/ops/timing-prod-update-rollback.sh" | awk '{print $1}')" = "$EXPECTED_ROLLBACK_SHA"

install -m 0644 "$release_root/ops/timing-server-prod-candidate.service" \
  /etc/systemd/system/timing-server-prod-candidate.service
install -m 0755 "$release_root/ops/timing-prod-update-rollback.sh" \
  /usr/local/sbin/timing-prod-update-rollback
systemctl daemon-reload
rm -f /opt/timing/.candidate-prod.new
ln -s "releases/$RELEASE_ID" /opt/timing/.candidate-prod.new
mv -Tf /opt/timing/.candidate-prod.new /opt/timing/candidate-prod

systemctl start timing-server-prod-candidate.service
candidate_ready=""
for _ in $(seq 1 120); do
  candidate_ready="$(curl -fsS --max-time 2 http://127.0.0.1:5094/health/ready 2>/dev/null || true)"
  if printf '%s' "$candidate_ready" | grep -Fq "\"releaseId\":\"$RELEASE_ID\""; then
    break
  fi
  sleep 0.25
done
printf '%s' "$candidate_ready" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"ready"'
printf '%s' "$candidate_ready" | grep -Fq "\"releaseId\":\"$RELEASE_ID\""
printf '%s' "$candidate_ready" | grep -Eq '"dependency"[[:space:]]*:[[:space:]]*"redis\+mtls"'
if ! printf '%s' "$candidate_ready" | grep -Eq \
  "\"shareRewardEnabled\"[[:space:]]*:[[:space:]]*$EXPECTED_SHARE_REWARD_ENABLED[[:space:]]*[,}]"; then
  echo "Candidate shareRewardEnabled did not match the deployment expectation." >&2
  exit 65
fi
if ! printf '%s' "$candidate_ready" | grep -Eq \
  "\"adRewardEnabled\"[[:space:]]*:[[:space:]]*$EXPECTED_AD_REWARD_ENABLED[[:space:]]*[,}]"; then
  echo "Candidate adRewardEnabled did not match the deployment expectation." >&2
  exit 65
fi

ws_status() {
  curl --http1.1 -sS -o /dev/null -w '%{http_code}' --max-time 3 \
    -H "Origin: $1" -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
    -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
    -H 'Sec-WebSocket-Version: 13' http://127.0.0.1:5094/ws 2>/dev/null || true
}
test "$(ws_status "$PUBLIC_ORIGIN")" = 101
test "$(ws_status "$PRIVATE_ORIGIN")" = 101
test "$(ws_status 'https://untrusted.invalid')" = 403
test "$(systemctl is-active timing-server-prod.service)" = active
test "$(readlink /opt/timing/current-prod)" = "$current_target"

printf '%s\n' "$RELEASE_ID" > /etc/timing/.staged-prod-update.new
chmod 0644 /etc/timing/.staged-prod-update.new
mv -Tf /etc/timing/.staged-prod-update.new /etc/timing/staged-prod-update
systemctl stop timing-server-prod-candidate.service
rm -f /opt/timing/candidate-prod
stage_complete=true
trap - EXIT
REMOTE

  release_remote_lock
  ssh "${ssh_options[@]}" "$ssh_target" "rm -rf -- '$remote_upload'"
  remote_upload=""
  printf 'Production update staged without changing live traffic.\nrelease_id=%s\nbackup_id=%s\nartifact_sha256=%s\nshare_reward_expected=%s\nad_reward_expected=%s\n' \
    "$release_id" "$backup_id" "$artifact_sha" "$expected_share_reward_enabled" \
    "$expected_ad_reward_enabled"
  printf 'Next: %s cutover %s --confirm-release %s\n' "$0" "$release_id" "$release_id"
}

run_discard() {
  acquire_remote_lock
  ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n env RELEASE_ID='$release_id' LOCK_TOKEN='$lock_token' bash -s" <<'REMOTE'
set -euo pipefail
lock_path=/run/lock/timing-prod-deploy.lock
release_root="/opt/timing/releases/$RELEASE_ID"
new_target="releases/$RELEASE_ID"
for command_name in cat curl grep readlink rm systemctl; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "A required production discard command is unavailable: $command_name" >&2
    exit 69
  }
done
test -f "$lock_path/owner"
test "$(cat "$lock_path/owner")" = "$LOCK_TOKEN"
test -f /etc/timing/staged-prod-update
test "$(cat /etc/timing/staged-prod-update)" = "$RELEASE_ID"
test ! -e /etc/timing/prod-update-release
test ! -e /etc/timing/prod-update-rollback-target
test ! -e /etc/timing/prod-update-rollback-unit
test "$(systemctl is-active timing-server-prod.service)" = active
test "$(systemctl is-enabled timing-server-prod.service)" = enabled
test "$(systemctl is-active timing-server-prod-candidate.service 2>/dev/null || true)" != active
test ! -e /opt/timing/candidate-prod
test ! -L /opt/timing/candidate-prod
test -d "$release_root"
test ! -L "$release_root"
test -f "$release_root/manifest.json"
test -f "$release_root/prod.env"
grep -Eq \
  "\"releaseId\"[[:space:]]*:[[:space:]]*\"$RELEASE_ID\"" \
  "$release_root/manifest.json"
grep -Fqx "Deployment__ReleaseId=\"$RELEASE_ID\"" "$release_root/prod.env"

current_target="$(readlink /opt/timing/current-prod)"
[[ "$current_target" =~ ^releases/[A-Za-z0-9._-]{1,128}$ ]]
test "$current_target" != "$new_target"
test -d "/opt/timing/$current_target"
current_id="${current_target#releases/}"
test -f /etc/timing/active-prod-release
test "$(cat /etc/timing/active-prod-release)" = "$current_id"

previous_target="$(readlink /opt/timing/previous-prod 2>/dev/null || true)"
if [ -n "$previous_target" ]; then
  [[ "$previous_target" =~ ^releases/[A-Za-z0-9._-]{1,128}$ ]]
  test "$previous_target" != "$new_target"
fi

ready_before="$(curl -fsS --max-time 3 http://127.0.0.1:5091/health/ready)"
printf '%s' "$ready_before" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"ready"'
printf '%s' "$ready_before" | grep -Fq "\"releaseId\":\"$current_id\""
printf '%s' "$ready_before" | grep -Eq \
  '"dependency"[[:space:]]*:[[:space:]]*"redis\+postgres\+mtls"'

rm -rf -- "$release_root"
test ! -e "$release_root"
rm -f /etc/timing/staged-prod-update
test ! -e /etc/timing/staged-prod-update
test "$(readlink /opt/timing/current-prod)" = "$current_target"
test "$(readlink /opt/timing/previous-prod 2>/dev/null || true)" = "$previous_target"
test "$(systemctl is-active timing-server-prod.service)" = active
ready_after="$(curl -fsS --max-time 3 http://127.0.0.1:5091/health/ready)"
printf '%s' "$ready_after" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"ready"'
printf '%s' "$ready_after" | grep -Fq "\"releaseId\":\"$current_id\""
printf '%s' "$ready_after" | grep -Eq \
  '"dependency"[[:space:]]*:[[:space:]]*"redis\+postgres\+mtls"'
REMOTE
  release_remote_lock
  printf 'Prepared production update discarded.\nrelease_id=%s\n' "$release_id"
  printf 'Off-host release and data backups were retained for audit and recovery.\n'
}

run_cutover() {
  acquire_remote_lock
  ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n env RELEASE_ID='$release_id' LOCK_TOKEN='$lock_token' ROLLBACK_SECONDS='$rollback_timeout' EXPECTED_SHARE_REWARD_ENABLED='$expected_share_reward_enabled' EXPECTED_AD_REWARD_ENABLED='$expected_ad_reward_enabled' ALLOW_MIDDAY_RANKING_CUTOVER='$allow_midday_ranking_cutover' bash -s" <<'REMOTE'
set -euo pipefail
lock_path=/run/lock/timing-prod-deploy.lock
for command_name in caddy chmod cmp curl date grep ln mv readlink rm sha256sum sleep systemctl systemd-run; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "A required production cutover command is unavailable: $command_name" >&2
    exit 69
  }
done
test -f "$lock_path/owner"
test "$(cat "$lock_path/owner")" = "$LOCK_TOKEN"
test "$(cat /etc/timing/staged-prod-update)" = "$RELEASE_ID"
if [ "$ALLOW_MIDDAY_RANKING_CUTOVER" != true ]; then
  kst_hhmm="$(TZ=Asia/Seoul date +%H%M)"
  case "$kst_hhmm" in
    000[0-9] | 001[0-4]) ;;
    *)
      echo "Ranking-policy cutover is allowed only from 00:00 through 00:14 Asia/Seoul. Set TIMING_ALLOW_MIDDAY_RANKING_CUTOVER=true only for an explicitly approved exception." >&2
      exit 65
      ;;
  esac
fi
test "$(systemctl is-active timing-server-prod.service)" = active
test "$(systemctl is-enabled timing-server-prod.service)" = enabled
caddy_state_root=/etc/timing/caddy
active_site="$(cat "$caddy_state_root/active-site-path")"
[[ "$active_site" =~ ^/etc/caddy/conf\.d/[A-Za-z0-9._-]+\.caddy$ ]]
cmp -s "$active_site" "$caddy_state_root/production.caddy"
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
new_target="releases/$RELEASE_ID"
test -d "/opt/timing/$new_target"
old_target="$(readlink /opt/timing/current-prod)"
[[ "$old_target" =~ ^releases/[A-Za-z0-9._-]{1,128}$ ]]
test "$old_target" != "$new_target"
old_id="${old_target#releases/}"
test -r /etc/timing/active-prod-release
test "$(cat /etc/timing/active-prod-release)" = "$old_id"
ready_body="$(curl -fsS --max-time 3 http://127.0.0.1:5091/health/ready)"
printf '%s' "$ready_body" | grep -Fq "\"releaseId\":\"$old_id\""
printf '%s' "$ready_body" | grep -Eq '"dependency"[[:space:]]*:[[:space:]]*"redis\+postgres\+mtls"'

cutover_complete=false
rollback_on_error() {
  exit_code=$?
  if [ "$cutover_complete" != true ]; then
    if [ "$(readlink /opt/timing/current-prod 2>/dev/null || true)" = "$new_target" ]; then
      TIMING_LOCK_TOKEN="$LOCK_TOKEN" /usr/local/sbin/timing-prod-update-rollback "$RELEASE_ID" || true
    else
      if [ -r /etc/timing/prod-update-rollback-unit ]; then
        failed_unit="$(cat /etc/timing/prod-update-rollback-unit)"
        if [[ "$failed_unit" =~ ^timing-prod-update-rollback-[0-9a-f]{16}$ ]]; then
          systemctl stop "$failed_unit.timer" >/dev/null 2>&1 || true
          systemctl stop "$failed_unit.service" >/dev/null 2>&1 || true
        fi
      fi
      systemctl reset-failed timing-server-prod.service >/dev/null 2>&1 || true
      systemctl start timing-server-prod.service >/dev/null 2>&1 || true
      rm -f /etc/timing/prod-update-release \
        /etc/timing/prod-update-rollback-target \
        /etc/timing/prod-update-rollback-unit
      if [ -f "$lock_path/owner" ] &&
         [ "$(cat "$lock_path/owner")" = "$LOCK_TOKEN" ]; then
        rm -f "$lock_path/owner"
        rmdir "$lock_path"
      fi
    fi
  fi
  trap - EXIT
  exit "$exit_code"
}
trap rollback_on_error EXIT

printf '%s\n' "$old_target" > /etc/timing/.prod-update-rollback-target.new
chmod 0644 /etc/timing/.prod-update-rollback-target.new
mv -Tf /etc/timing/.prod-update-rollback-target.new /etc/timing/prod-update-rollback-target
printf '%s\n' "$RELEASE_ID" > /etc/timing/.prod-update-release.new
chmod 0644 /etc/timing/.prod-update-release.new
mv -Tf /etc/timing/.prod-update-release.new /etc/timing/prod-update-release

rollback_hash="$(printf '%s' "$RELEASE_ID-$LOCK_TOKEN" | sha256sum | awk '{print substr($1, 1, 16)}')"
rollback_unit="timing-prod-update-rollback-$rollback_hash"
printf '%s\n' "$rollback_unit" > /etc/timing/.prod-update-rollback-unit.new
chmod 0644 /etc/timing/.prod-update-rollback-unit.new
mv -Tf /etc/timing/.prod-update-rollback-unit.new /etc/timing/prod-update-rollback-unit
systemd-run --quiet --unit="$rollback_unit" --on-active="${ROLLBACK_SECONDS}s" \
  --timer-property=AccuracySec=1s --property=Restart=on-failure \
  --property=RestartSec=5s /usr/local/sbin/timing-prod-update-rollback "$RELEASE_ID"

systemctl stop timing-server-prod.service
rm -f /opt/timing/.previous-prod.update
ln -s "$old_target" /opt/timing/.previous-prod.update
mv -Tf /opt/timing/.previous-prod.update /opt/timing/previous-prod
rm -f /opt/timing/.current-prod.update
ln -s "$new_target" /opt/timing/.current-prod.update
mv -Tf /opt/timing/.current-prod.update /opt/timing/current-prod
systemctl reset-failed timing-server-prod.service >/dev/null 2>&1 || true
systemctl start timing-server-prod.service

ready_body=""
for _ in $(seq 1 120); do
  ready_body="$(curl -fsS --max-time 2 http://127.0.0.1:5091/health/ready 2>/dev/null || true)"
  if printf '%s' "$ready_body" | grep -Fq "\"releaseId\":\"$RELEASE_ID\""; then
    break
  fi
  sleep 0.25
done
printf '%s' "$ready_body" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"ready"'
printf '%s' "$ready_body" | grep -Fq "\"releaseId\":\"$RELEASE_ID\""
printf '%s' "$ready_body" | grep -Eq '"dependency"[[:space:]]*:[[:space:]]*"redis\+postgres\+mtls"'
if ! printf '%s' "$ready_body" | grep -Eq \
  "\"shareRewardEnabled\"[[:space:]]*:[[:space:]]*$EXPECTED_SHARE_REWARD_ENABLED[[:space:]]*[,}]"; then
  echo "Cutover shareRewardEnabled did not match the deployment expectation." >&2
  exit 65
fi
if ! printf '%s' "$ready_body" | grep -Eq \
  "\"adRewardEnabled\"[[:space:]]*:[[:space:]]*$EXPECTED_AD_REWARD_ENABLED[[:space:]]*[,}]"; then
  echo "Cutover adRewardEnabled did not match the deployment expectation." >&2
  exit 65
fi

rm -f "$lock_path/owner"
rmdir "$lock_path"
cutover_complete=true
trap - EXIT
REMOTE
  remote_lock_acquired=false
  cutover_open=true

  if ! verify_public_release "$release_id"; then
    echo "Public production checks failed; rolling back the binary." >&2
    if remote_update_rollback "$release_id"; then
      cutover_open=false
    fi
    exit 1
  fi

  acquire_remote_lock
  ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n env RELEASE_ID='$release_id' LOCK_TOKEN='$lock_token' EXPECTED_SHARE_REWARD_ENABLED='$expected_share_reward_enabled' EXPECTED_AD_REWARD_ENABLED='$expected_ad_reward_enabled' bash -s" <<'REMOTE'
set -euo pipefail
lock_path=/run/lock/timing-prod-deploy.lock
test -f "$lock_path/owner"
test "$(cat "$lock_path/owner")" = "$LOCK_TOKEN"
test "$(cat /etc/timing/prod-update-release)" = "$RELEASE_ID"
test "$(readlink /opt/timing/current-prod)" = "releases/$RELEASE_ID"
test "$(systemctl is-active timing-server-prod.service)" = active
test "$(systemctl is-enabled timing-server-prod.service)" = enabled
ready_body="$(curl -fsS --max-time 3 http://127.0.0.1:5091/health/ready)"
printf '%s' "$ready_body" | grep -Fq "\"releaseId\":\"$RELEASE_ID\""
printf '%s' "$ready_body" | grep -Eq '"dependency"[[:space:]]*:[[:space:]]*"redis\+postgres\+mtls"'
if ! printf '%s' "$ready_body" | grep -Eq \
  "\"shareRewardEnabled\"[[:space:]]*:[[:space:]]*$EXPECTED_SHARE_REWARD_ENABLED[[:space:]]*[,}]"; then
  echo "Final shareRewardEnabled did not match the deployment expectation." >&2
  exit 65
fi
if ! printf '%s' "$ready_body" | grep -Eq \
  "\"adRewardEnabled\"[[:space:]]*:[[:space:]]*$EXPECTED_AD_REWARD_ENABLED[[:space:]]*[,}]"; then
  echo "Final adRewardEnabled did not match the deployment expectation." >&2
  exit 65
fi
rollback_unit="$(cat /etc/timing/prod-update-rollback-unit)"
[[ "$rollback_unit" =~ ^timing-prod-update-rollback-[0-9a-f]{16}$ ]]
systemctl stop "$rollback_unit.timer"
systemctl stop "$rollback_unit.service" >/dev/null 2>&1 || true
if systemctl is-active --quiet "$rollback_unit.timer" ||
   systemctl is-active --quiet "$rollback_unit.service"; then
  echo "The production update rollback timer could not be disarmed." >&2
  exit 70
fi
printf '%s\n' "$RELEASE_ID" > /etc/timing/.active-prod-release.new
chmod 0644 /etc/timing/.active-prod-release.new
mv -Tf /etc/timing/.active-prod-release.new /etc/timing/active-prod-release
rm -f /etc/timing/staged-prod-update /etc/timing/prod-update-release \
  /etc/timing/prod-update-rollback-target /etc/timing/prod-update-rollback-unit
rm -f "$lock_path/owner"
rmdir "$lock_path"
REMOTE
  remote_lock_acquired=false
  cutover_open=false
  printf 'Production update complete.\nrelease_id=%s\nshare_reward_expected=%s\nad_reward_expected=%s\n' \
    "$release_id" "$expected_share_reward_enabled" "$expected_ad_reward_enabled"
}

run_rollback() {
  remote_update_rollback "$release_id"
  cutover_open=false
  printf 'Production binary rollback requested and completed.\nrelease_id=%s\n' "$release_id"
}

case "$action" in
  prepare) run_prepare ;;
  cutover) run_cutover ;;
  discard) run_discard ;;
  rollback) run_rollback ;;
esac
