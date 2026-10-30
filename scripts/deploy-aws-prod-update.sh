#!/usr/bin/env bash
set -euo pipefail

# Preserve the historical implementation below without allowing it to recreate
# the retired AWS writer or replace the compatibility proxy. No recovery toggle:
# disaster recovery must be reviewed against the current OCI data and topology.
printf '%s\n' \
  'ERROR: AWS production updates are retired after the 2026-09-17 OCI migration.' \
  'Production is the OCI timing-prod Compose project; AWS is only a legacy-client proxy.' \
  'Use src/server/deploy/oci/application-update.md. No build or remote action was run.' >&2
exit 78

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
remote_host="${TIMING_AWS_HOST:-3.39.21.210}"
remote_user="${TIMING_AWS_USER:-ubuntu}"
key_file="${TIMING_AWS_KEY:-$repo_root/secrets/infrastructure/aws/timing-aws-ssh.pem}"
prod_ready_url="${TIMING_PROD_READY_URL:-https://prod.3.39.21.210.sslip.io/health/ready}"
prod_ws_url="${TIMING_PROD_WS_URL:-https://prod.3.39.21.210.sslip.io/ws}"
public_origin="${TIMING_PROD_PUBLIC_ORIGIN:-https://leemae-timing.apps.tossmini.com}"
private_origin="${TIMING_PROD_PRIVATE_ORIGIN:-https://leemae-timing.private-apps.tossmini.com}"
local_backup_root="${TIMING_LOCAL_BACKUP_ROOT:-$HOME/timing-backups}"
backup_retention="${TIMING_BACKUP_RETENTION:-10}"
rollback_timeout="${TIMING_PROD_UPDATE_ROLLBACK_SECONDS:-120}"
policy_boundary_wait_seconds="${TIMING_PROD_POLICY_BOUNDARY_WAIT_SECONDS:-90}"
expected_share_reward_enabled="${TIMING_EXPECT_SHARE_REWARD_ENABLED:-true}"
expected_ad_reward_enabled="${TIMING_EXPECT_AD_REWARD_ENABLED:-true}"
expected_story_interstitial_ad_enabled="${TIMING_EXPECT_STORY_INTERSTITIAL_AD_ENABLED:-true}"
expected_daily_base_tickets="${TIMING_EXPECT_DAILY_BASE_TICKETS:-3}"
expected_maximum_ad_bonus_tickets="${TIMING_EXPECT_MAXIMUM_AD_BONUS_TICKETS:-2}"
expected_maximum_connections_per_user="${TIMING_EXPECT_MAXIMUM_CONNECTIONS_PER_USER:-1}"
expected_ticket_key_prefix="timing:prod:tickets:v2"

usage() {
  cat <<'USAGE'
Usage:
  deploy-aws-prod-update.sh prepare
  deploy-aws-prod-update.sh cutover <release-id> --confirm-release <release-id>
  deploy-aws-prod-update.sh cutover-preserve-day <release-id> --confirm-release <release-id> --confirm-kst-day YYYYMMDD
  deploy-aws-prod-update.sh discard <release-id> --confirm-release <release-id>
  deploy-aws-prod-update.sh rollback <release-id> --confirm-release <release-id>

`prepare` requires a completely clean tracked commit, runs Release tests,
builds a hashed linux-x64 artifact, snapshots PostgreSQL and Redis to an
off-host verified backup, installs a versioned release, and smokes it on the
isolated loopback candidate port. The active production service and route are
not changed.

`cutover` requires the release ID twice as an explicit operator gate. It
first puts the public production route into the reviewed 503 maintenance
state, closes in-flight WebSockets, switches the binary, verifies readiness,
and reopens traffic. The first 3+2 policy activation must be invoked so its
maintenance gate begins between 23:59:00 and 23:59:15 Asia/Seoul. With traffic
closed and the old backend stopped, it commits the release-independent policy
on the captured old day, waits for the Korean day to change, then starts the
new binary. Later binary-only updates skip the boundary wait but use the same
short 503 maintenance gate.

`cutover-preserve-day` is an explicit one-time alternative for the first 3+2
activation only. It requires the current KST day as a third confirmation,
rejects a boundary-adjacent invocation, gates traffic, stops the old backend,
and proves from authoritative Redis keys that no rewarded-ad ticket was
granted and every remaining/ranked-remaining mirror matches. It does not
rewrite or expire any ticket key. Existing balances are preserved for the
rest of the confirmed day, while users without a key use the new base value.

`discard` removes only a prepared release whose exact staged marker matches.
It verifies the active service and health, and refuses to remove current-prod,
previous-prod, or an in-flight cutover. Off-host release and data backups are
retained.

`rollback` explicitly returns an in-flight update to the previous binary.
Rollback never restores PostgreSQL or Redis; database changes must follow
expand/contract compatibility with the previous release. Once committed, the
release-independent 3+2 ticket policy remains loaded when the previous binary
starts. A pre-commit rollback is recoverable only on the captured old KST day;
crossing the boundary without a committed policy remains fail-closed.
USAGE
}

if [ "$#" -eq 0 ]; then
  usage >&2
  exit 64
fi
action="$1"
release_id=""
confirmed_kst_day=""
cutover_policy_request=automatic
case "$action" in
  prepare)
    [ "$#" -eq 1 ] || { usage >&2; exit 64; }
    ;;
  cutover-preserve-day)
    [ "$#" -eq 6 ] || { usage >&2; exit 64; }
    release_id="$2"
    [ "$3" = --confirm-release ] || { usage >&2; exit 64; }
    [ "$4" = "$release_id" ] || {
      echo "The confirmation release ID does not match." >&2
      exit 64
    }
    [ "$5" = --confirm-kst-day ] || { usage >&2; exit 64; }
    confirmed_kst_day="$6"
    [[ "$confirmed_kst_day" =~ ^[0-9]{8}$ ]] || {
      echo "The confirmed KST day must use YYYYMMDD." >&2
      exit 64
    }
    cutover_policy_request=preserve-day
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
if [[ ! "$policy_boundary_wait_seconds" =~ ^[0-9]+$ ]] ||
   [ "$policy_boundary_wait_seconds" -lt 60 ] ||
   [ "$policy_boundary_wait_seconds" -gt 180 ]; then
  echo "TIMING_PROD_POLICY_BOUNDARY_WAIT_SECONDS must be between 60 and 180." >&2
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
if [ "$expected_story_interstitial_ad_enabled" != true ] &&
   [ "$expected_story_interstitial_ad_enabled" != false ]; then
  echo "TIMING_EXPECT_STORY_INTERSTITIAL_AD_ENABLED must be either true or false." >&2
  exit 64
fi
if [[ ! "$expected_daily_base_tickets" =~ ^[0-9]+$ ]] ||
   [ "$expected_daily_base_tickets" -lt 1 ] ||
   [ "$expected_daily_base_tickets" -gt 100 ]; then
  echo "TIMING_EXPECT_DAILY_BASE_TICKETS must be between 1 and 100." >&2
  exit 64
fi
if [[ ! "$expected_maximum_ad_bonus_tickets" =~ ^[0-9]+$ ]] ||
   [ "$expected_maximum_ad_bonus_tickets" -gt 1000 ]; then
  echo "TIMING_EXPECT_MAXIMUM_AD_BONUS_TICKETS must be between 0 and 1000." >&2
  exit 64
fi
if [[ ! "$expected_maximum_connections_per_user" =~ ^[0-9]+$ ]] ||
   [ "$expected_maximum_connections_per_user" -lt 1 ] ||
   [ "$expected_maximum_connections_per_user" -gt 100 ]; then
  echo "TIMING_EXPECT_MAXIMUM_CONNECTIONS_PER_USER must be between 1 and 100." >&2
  exit 64
fi
if [ "$expected_maximum_ad_bonus_tickets" -gt 1 ] &&
   [ "$expected_maximum_connections_per_user" -ne 1 ]; then
  echo "More than one daily ad ticket requires MaximumConnectionsPerUser=1 until distributed ad-claim reservation exists." >&2
  exit 64
fi
if [ "$expected_daily_base_tickets" -ne 3 ] ||
   [ "$expected_maximum_ad_bonus_tickets" -ne 2 ] ||
   [ "$expected_maximum_connections_per_user" -ne 1 ]; then
  echo "This production cutover is pinned to DailyBaseTickets=3, MaximumAdBonusTickets=2, and MaximumConnectionsPerUser=1." >&2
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
if [[ ! "$prod_ready_url" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/[A-Za-z0-9._~/-]*$ ]] ||
   [[ ! "$prod_ws_url" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/[A-Za-z0-9._~/-]*$ ]]; then
  echo "Production probe URLs must use HTTPS." >&2
  exit 64
fi
prod_ready_authority="${prod_ready_url#https://}"
prod_ready_authority="${prod_ready_authority%%/*}"
prod_ready_host="${prod_ready_authority%%:*}"
prod_ready_port=443
if [ "$prod_ready_authority" != "$prod_ready_host" ]; then
  prod_ready_port="${prod_ready_authority##*:}"
fi
if [[ ! "$prod_ready_host" =~ ^[A-Za-z0-9.-]+$ ]] ||
   [[ ! "$prod_ready_port" =~ ^[0-9]+$ ]] ||
   [ "$prod_ready_port" -lt 1 ] ||
   [ "$prod_ready_port" -gt 65535 ]; then
  echo "The production readiness probe authority is invalid." >&2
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
      "sudo -n env TIMING_LOCK_TOKEN='$lock_token' TIMING_PROD_READY_URL='$prod_ready_url' TIMING_PROD_POLICY_BOUNDARY_WAIT_SECONDS='$policy_boundary_wait_seconds' /usr/local/sbin/timing-prod-update-rollback '$target_release_id'" ||
      return $?
    remote_lock_acquired=false
  else
    ssh "${ssh_options[@]}" "$ssh_target" \
      "sudo -n env TIMING_PROD_READY_URL='$prod_ready_url' TIMING_PROD_POLICY_BOUNDARY_WAIT_SECONDS='$policy_boundary_wait_seconds' /usr/local/sbin/timing-prod-update-rollback '$target_release_id'"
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
       "\"adRewardEnabled\"[[:space:]]*:[[:space:]]*$expected_ad_reward_enabled[[:space:]]*[,}]" ||
     ! printf '%s' "$ready_body" | grep -Eq \
       "\"storyInterstitialAdEnabled\"[[:space:]]*:[[:space:]]*$expected_story_interstitial_ad_enabled[[:space:]]*[,}]" ||
     ! printf '%s' "$ready_body" | grep -Eq \
       "\"dailyBaseTickets\"[[:space:]]*:[[:space:]]*$expected_daily_base_tickets[[:space:]]*[,}]" ||
     ! printf '%s' "$ready_body" | grep -Eq \
       "\"maximumAdBonusTickets\"[[:space:]]*:[[:space:]]*$expected_maximum_ad_bonus_tickets[[:space:]]*[,}]" ||
     ! printf '%s' "$ready_body" | grep -Eq \
       "\"maximumConnectionsPerUser\"[[:space:]]*:[[:space:]]*$expected_maximum_connections_per_user[[:space:]]*[,}]"; then
    echo "Production readiness did not match the expected release, dependencies, ad states, or 3+2 admission policy." >&2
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
  local prod_env_sha candidate_env_sha snapshot_sha prod_service_sha
  local candidate_service_sha maintenance_caddy_sha rollback_sha ticket_audit_sha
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
    deploy/aws/timing-update-maintenance.caddy \
    deploy/aws/timing-prod-update-rollback.sh \
    deploy/aws/timing-prod-preserve-day-ticket-audit.sh >/dev/null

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
  install -m 0644 "$repo_root/deploy/aws/timing-update-maintenance.caddy" "$release_root/ops/timing-update-maintenance.caddy"
  install -m 0644 "$repo_root/deploy/aws/timing-prod-update-rollback.sh" "$release_root/ops/timing-prod-update-rollback.sh"
  install -m 0644 "$repo_root/deploy/aws/timing-prod-preserve-day-ticket-audit.sh" "$release_root/ops/timing-prod-preserve-day-ticket-audit.sh"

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
  prod_service_sha="$(shasum -a 256 "$release_root/ops/timing-server-prod.service" | awk '{print $1}')"
  candidate_service_sha="$(shasum -a 256 "$release_root/ops/timing-server-prod-candidate.service" | awk '{print $1}')"
  maintenance_caddy_sha="$(shasum -a 256 "$release_root/ops/timing-update-maintenance.caddy" | awk '{print $1}')"
  rollback_sha="$(shasum -a 256 "$release_root/ops/timing-prod-update-rollback.sh" | awk '{print $1}')"
  ticket_audit_sha="$(shasum -a 256 "$release_root/ops/timing-prod-preserve-day-ticket-audit.sh" | awk '{print $1}')"
  printf '{\n  "releaseId": "%s",\n  "builtAtUtc": "%s",\n  "sourceCommit": "%s",\n  "sourceDirty": false,\n  "runtime": "linux-x64",\n  "protocolVersion": 2,\n  "sha256": {\n    "Timing.Server": "%s",\n    "Timing.Server.dll": "%s",\n    "data/stages.json": "%s",\n    "data/titles.json": "%s",\n    "prod.env": "%s",\n    "candidate-prod.env": "%s",\n    "source-snapshot.tar.gz": "%s",\n    "ops/timing-server-prod.service": "%s",\n    "ops/timing-server-prod-candidate.service": "%s",\n    "ops/timing-update-maintenance.caddy": "%s",\n    "ops/timing-prod-update-rollback.sh": "%s",\n    "ops/timing-prod-preserve-day-ticket-audit.sh": "%s"\n  }\n}\n' \
    "$release_id" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$source_commit" \
    "$server_sha" "$dll_sha" "$stages_sha" "$titles_sha" "$prod_env_sha" \
    "$candidate_env_sha" "$snapshot_sha" "$prod_service_sha" \
    "$candidate_service_sha" "$maintenance_caddy_sha" "$rollback_sha" \
    "$ticket_audit_sha" \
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
    "sudo -n env RELEASE_ID='$release_id' EXPECTED_DLL_SHA='$dll_sha' EXPECTED_PROD_ENV_SHA='$prod_env_sha' EXPECTED_CANDIDATE_ENV_SHA='$candidate_env_sha' EXPECTED_PROD_SERVICE_SHA='$prod_service_sha' EXPECTED_CANDIDATE_SERVICE_SHA='$candidate_service_sha' EXPECTED_MAINTENANCE_CADDY_SHA='$maintenance_caddy_sha' EXPECTED_ROLLBACK_SHA='$rollback_sha' EXPECTED_TICKET_AUDIT_SHA='$ticket_audit_sha' EXPECTED_SHARE_REWARD_ENABLED='$expected_share_reward_enabled' EXPECTED_AD_REWARD_ENABLED='$expected_ad_reward_enabled' EXPECTED_STORY_INTERSTITIAL_AD_ENABLED='$expected_story_interstitial_ad_enabled' EXPECTED_DAILY_BASE_TICKETS='$expected_daily_base_tickets' EXPECTED_MAXIMUM_AD_BONUS_TICKETS='$expected_maximum_ad_bonus_tickets' EXPECTED_MAXIMUM_CONNECTIONS_PER_USER='$expected_maximum_connections_per_user' LOCK_TOKEN='$lock_token' UPLOAD_ROOT='$remote_upload' PUBLIC_ORIGIN='$public_origin' PRIVATE_ORIGIN='$private_origin' bash -s" <<'REMOTE'
set -euo pipefail
release_root="/opt/timing/releases/$RELEASE_ID"
lock_path=/run/lock/timing-prod-deploy.lock
for command_name in awk bash caddy cat chmod chown cmp cp curl find flock grep id install ln mktemp mv readlink rm sed seq sha256sum sleep stat sudo systemctl wc; do
  command -v "$command_name" >/dev/null 2>&1 || exit 69
done
test -f "$lock_path/owner"
test "$(cat "$lock_path/owner")" = "$LOCK_TOKEN"

# Prove the Ubuntu host's actual flock inheritance semantics before staging the
# helper that relies on them. This touches only an explicit release-scoped file
# under /run/lock and runs before any service, route, symlink, or PID mutation.
(
  flock_probe_path="/run/lock/timing-prod-flock-probe-$RELEASE_ID.lock"
  cleanup_flock_probe() {
    rm -f -- "$flock_probe_path"
  }
  trap cleanup_flock_probe EXIT
  test ! -e "$flock_probe_path"
  (
    exec 9>"$flock_probe_path"
    flock -n 9
    bash -c \
      'test -e /proc/$$/fd/9 && test "$(readlink /proc/$$/fd/9)" = "$1" && flock -n 9' \
      _ "$flock_probe_path"
    if bash -c 'exec 9>&-; exec 8>"$1"; flock -n 8' _ "$flock_probe_path"; then
      echo "A separate file description bypassed the held production mutation lock." >&2
      exit 1
    fi
  )
  bash -c 'exec 8>"$1"; flock -n 8' _ "$flock_probe_path"
)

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
test ! -e /etc/timing/prod-update-maintenance-state
test ! -e /etc/timing/prod-update-old-day
test ! -e /etc/timing/prod-update-policy-mode
test ! -e /etc/timing/staged-prod-update
test ! -e /opt/timing/candidate-prod
test ! -L /opt/timing/candidate-prod

caddy_state_root=/etc/timing/caddy
active_site="$(cat "$caddy_state_root/active-site-path")"
[[ "$active_site" =~ ^/etc/caddy/conf\.d/[A-Za-z0-9._-]+\.caddy$ ]]
cmp -s "$active_site" "$caddy_state_root/production.caddy"
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null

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
test "$(sha256sum "$release_root/ops/timing-server-prod.service" | awk '{print $1}')" = "$EXPECTED_PROD_SERVICE_SHA"
test "$(sha256sum "$release_root/ops/timing-server-prod-candidate.service" | awk '{print $1}')" = "$EXPECTED_CANDIDATE_SERVICE_SHA"
test "$(sha256sum "$release_root/ops/timing-update-maintenance.caddy" | awk '{print $1}')" = "$EXPECTED_MAINTENANCE_CADDY_SHA"
test "$(sha256sum "$release_root/ops/timing-prod-update-rollback.sh" | awk '{print $1}')" = "$EXPECTED_ROLLBACK_SHA"
test "$(sha256sum "$release_root/ops/timing-prod-preserve-day-ticket-audit.sh" | awk '{print $1}')" = "$EXPECTED_TICKET_AUDIT_SHA"

# Migrate the release-independent production unit without restarting the live
# process. Only the exact previous unit (the new optional EnvironmentFile line
# removed) is accepted as a legacy source, so local drift remains fail-closed.
prod_unit=/etc/systemd/system/timing-server-prod.service
uploaded_prod_unit="$release_root/ops/timing-server-prod.service"
live_main_pid="$(systemctl show --property=MainPID --value timing-server-prod.service)"
[[ "$live_main_pid" =~ ^[1-9][0-9]*$ ]]
if ! cmp -s "$prod_unit" "$uploaded_prod_unit"; then
  legacy_prod_unit="$(mktemp /run/timing-server-prod.legacy.XXXXXX)"
  sed '\|^EnvironmentFile=-/etc/timing/prod-ticket-policy.env$|d' \
    "$uploaded_prod_unit" > "$legacy_prod_unit"
  if ! cmp -s "$prod_unit" "$legacy_prod_unit"; then
    rm -f "$legacy_prod_unit"
    echo "The installed production service is neither the reviewed legacy unit nor the reviewed policy-aware unit." >&2
    exit 65
  fi
  rm -f "$legacy_prod_unit"
  install -m 0644 "$uploaded_prod_unit" \
    /etc/systemd/system/.timing-server-prod.service.new
  mv -Tf /etc/systemd/system/.timing-server-prod.service.new "$prod_unit"
fi
systemctl daemon-reload
test "$(systemctl is-active timing-server-prod.service)" = active
test "$(systemctl show --property=MainPID --value timing-server-prod.service)" = "$live_main_pid"
test "$(systemctl show --property=FragmentPath --value timing-server-prod.service)" = "$prod_unit"
cmp -s "$prod_unit" "$uploaded_prod_unit"
test "$(stat -c '%U:%G:%a' "$prod_unit")" = "root:root:644"
policy_file=/etc/timing/prod-ticket-policy.env
if [ -e "$policy_file" ]; then
  test -f "$policy_file"
  test ! -L "$policy_file"
  test "$(stat -c '%U:%G:%a' "$policy_file")" = "root:root:644"
  test "$(wc -l < "$policy_file")" -eq 3
  grep -Fqx "PlayTickets__DailyBaseTickets=\"$EXPECTED_DAILY_BASE_TICKETS\"" "$policy_file"
  grep -Fqx "PlayTickets__MaximumAdBonusTickets=\"$EXPECTED_MAXIMUM_AD_BONUS_TICKETS\"" "$policy_file"
  grep -Fqx "WebSocket__MaximumConnectionsPerUser=\"$EXPECTED_MAXIMUM_CONNECTIONS_PER_USER\"" "$policy_file"
fi

caddy validate \
  --config "$release_root/ops/timing-update-maintenance.caddy" \
  --adapter caddyfile >/dev/null
install -o root -g root -m 0644 \
  "$release_root/ops/timing-update-maintenance.caddy" \
  "$caddy_state_root/.update-maintenance.caddy.new"
mv -Tf "$caddy_state_root/.update-maintenance.caddy.new" \
  "$caddy_state_root/update-maintenance.caddy"
test "$(stat -c '%U:%G:%a' "$caddy_state_root/update-maintenance.caddy")" = "root:root:644"
cmp -s "$caddy_state_root/update-maintenance.caddy" \
  "$release_root/ops/timing-update-maintenance.caddy"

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
if ! printf '%s' "$candidate_ready" | grep -Eq \
  "\"storyInterstitialAdEnabled\"[[:space:]]*:[[:space:]]*$EXPECTED_STORY_INTERSTITIAL_AD_ENABLED[[:space:]]*[,}]"; then
  echo "Candidate storyInterstitialAdEnabled did not match the deployment expectation." >&2
  exit 65
fi
if ! printf '%s' "$candidate_ready" | grep -Eq \
  "\"dailyBaseTickets\"[[:space:]]*:[[:space:]]*$EXPECTED_DAILY_BASE_TICKETS[[:space:]]*[,}]" ||
   ! printf '%s' "$candidate_ready" | grep -Eq \
  "\"maximumAdBonusTickets\"[[:space:]]*:[[:space:]]*$EXPECTED_MAXIMUM_AD_BONUS_TICKETS[[:space:]]*[,}]" ||
   ! printf '%s' "$candidate_ready" | grep -Eq \
  "\"maximumConnectionsPerUser\"[[:space:]]*:[[:space:]]*$EXPECTED_MAXIMUM_CONNECTIONS_PER_USER[[:space:]]*[,}]"; then
  echo "Candidate ticket or per-user connection policy did not match the deployment expectation." >&2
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
  printf 'Production update staged without changing live traffic.\nrelease_id=%s\nbackup_id=%s\nartifact_sha256=%s\nshare_reward_expected=%s\nad_reward_expected=%s\nstory_interstitial_ad_expected=%s\ndaily_base_tickets_expected=%s\nmaximum_ad_bonus_tickets_expected=%s\nmaximum_connections_per_user_expected=%s\n' \
    "$release_id" "$backup_id" "$artifact_sha" "$expected_share_reward_enabled" \
    "$expected_ad_reward_enabled" "$expected_story_interstitial_ad_enabled" \
    "$expected_daily_base_tickets" \
    "$expected_maximum_ad_bonus_tickets" "$expected_maximum_connections_per_user"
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
test ! -e /etc/timing/prod-update-maintenance-state
test ! -e /etc/timing/prod-update-old-day
test ! -e /etc/timing/prod-update-policy-mode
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
    "sudo -n env RELEASE_ID='$release_id' LOCK_TOKEN='$lock_token' ROLLBACK_SECONDS='$rollback_timeout' BOUNDARY_WAIT_SECONDS='$policy_boundary_wait_seconds' PROD_READY_URL='$prod_ready_url' PROD_READY_HOST='$prod_ready_host' PROD_READY_PORT='$prod_ready_port' CUTOVER_POLICY_REQUEST='$cutover_policy_request' CONFIRMED_KST_DAY='$confirmed_kst_day' EXPECTED_SHARE_REWARD_ENABLED='$expected_share_reward_enabled' EXPECTED_AD_REWARD_ENABLED='$expected_ad_reward_enabled' EXPECTED_STORY_INTERSTITIAL_AD_ENABLED='$expected_story_interstitial_ad_enabled' EXPECTED_DAILY_BASE_TICKETS='$expected_daily_base_tickets' EXPECTED_MAXIMUM_AD_BONUS_TICKETS='$expected_maximum_ad_bonus_tickets' EXPECTED_MAXIMUM_CONNECTIONS_PER_USER='$expected_maximum_connections_per_user' EXPECTED_TICKET_KEY_PREFIX='$expected_ticket_key_prefix' bash -s" <<'REMOTE'
set -euo pipefail
lock_path=/run/lock/timing-prod-deploy.lock
mutation_lock_path=/run/lock/timing-prod-mutation.lock
for command_name in awk caddy cat chmod chown cmp curl date flock grep install ln mktemp mv readlink rm rmdir seq sha256sum sleep stat systemctl systemd-run tr wc; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "A required production cutover command is unavailable: $command_name" >&2
    exit 69
  }
done
if [[ ! "$PROD_READY_URL" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/[A-Za-z0-9._~/-]*$ ]] ||
   [[ ! "$PROD_READY_HOST" =~ ^[A-Za-z0-9.-]+$ ]] ||
   [[ ! "$PROD_READY_PORT" =~ ^[0-9]+$ ]] ||
   [ "$PROD_READY_PORT" -lt 1 ] ||
   [ "$PROD_READY_PORT" -gt 65535 ]; then
  echo "The remote maintenance probe configuration is invalid." >&2
  exit 64
fi
ready_authority="${PROD_READY_URL#https://}"
ready_authority="${ready_authority%%/*}"
expected_ready_authority="$PROD_READY_HOST"
if [ "$PROD_READY_PORT" -ne 443 ]; then
  expected_ready_authority="$PROD_READY_HOST:$PROD_READY_PORT"
fi
test "$ready_authority" = "$expected_ready_authority"
if [ "$CUTOVER_POLICY_REQUEST" != automatic ] &&
   [ "$CUTOVER_POLICY_REQUEST" != preserve-day ]; then
  echo "The production cutover policy request is invalid." >&2
  exit 64
fi
if [ "$CUTOVER_POLICY_REQUEST" = preserve-day ]; then
  if [[ ! "$CONFIRMED_KST_DAY" =~ ^[0-9]{8}$ ]]; then
    echo "The preserve-day cutover requires a valid confirmed KST day." >&2
    exit 64
  fi
elif [ -n "$CONFIRMED_KST_DAY" ]; then
  echo "A confirmed KST day is valid only for preserve-day cutover." >&2
  exit 64
fi
if [[ ! "$EXPECTED_TICKET_KEY_PREFIX" =~ ^[A-Za-z0-9:_-]{1,128}$ ]]; then
  echo "The expected production ticket key prefix is invalid." >&2
  exit 64
fi
exec 9>"$mutation_lock_path"
if ! flock -n 9; then
  echo "Another production process owns the mutation lock." >&2
  exit 75
fi
test -f "$lock_path/owner"
test "$(cat "$lock_path/owner")" = "$LOCK_TOKEN"
test "$(cat /etc/timing/staged-prod-update)" = "$RELEASE_ID"
test "$(systemctl is-active timing-server-prod.service)" = active
test "$(systemctl is-enabled timing-server-prod.service)" = enabled
caddy_state_root=/etc/timing/caddy
active_site="$(cat "$caddy_state_root/active-site-path")"
[[ "$active_site" =~ ^/etc/caddy/conf\.d/[A-Za-z0-9._-]+\.caddy$ ]]
production_template="$caddy_state_root/production.caddy"
maintenance_template="$caddy_state_root/update-maintenance.caddy"
cmp -s "$active_site" "$production_template"
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
new_target="releases/$RELEASE_ID"
test -d "/opt/timing/$new_target"
cmp -s /etc/systemd/system/timing-server-prod.service \
  "/opt/timing/$new_target/ops/timing-server-prod.service"
cmp -s "$maintenance_template" \
  "/opt/timing/$new_target/ops/timing-update-maintenance.caddy"
rollback_helper=/usr/local/sbin/timing-prod-update-rollback
staged_rollback_helper="/opt/timing/$new_target/ops/timing-prod-update-rollback.sh"
ticket_audit_helper="/opt/timing/$new_target/ops/timing-prod-preserve-day-ticket-audit.sh"
test -f "$rollback_helper"
test ! -L "$rollback_helper"
test -x "$rollback_helper"
test "$(stat -c '%U:%G:%a' "$rollback_helper")" = "root:root:755"
cmp -s "$rollback_helper" "$staged_rollback_helper"
if [ "$CUTOVER_POLICY_REQUEST" = preserve-day ]; then
  test -f "$ticket_audit_helper"
  test ! -L "$ticket_audit_helper"
  test "$(stat -c '%U:%G:%a' "$ticket_audit_helper")" = "root:root:644"
fi
grep -Fqx "PlayTickets__DailyBaseTickets=\"$EXPECTED_DAILY_BASE_TICKETS\"" \
  "/opt/timing/$new_target/prod.env"
grep -Fqx "PlayTickets__MaximumAdBonusTickets=\"$EXPECTED_MAXIMUM_AD_BONUS_TICKETS\"" \
  "/opt/timing/$new_target/prod.env"
grep -Fqx "WebSocket__MaximumConnectionsPerUser=\"$EXPECTED_MAXIMUM_CONNECTIONS_PER_USER\"" \
  "/opt/timing/$new_target/prod.env"
if [ "$CUTOVER_POLICY_REQUEST" = preserve-day ]; then
  grep -Fqx "PlayTickets__KeyPrefix=\"$EXPECTED_TICKET_KEY_PREFIX\"" \
    "/opt/timing/$new_target/prod.env"
fi

transition_marker=/etc/timing/prod-update-release
rollback_target_file=/etc/timing/prod-update-rollback-target
timer_unit_file=/etc/timing/prod-update-rollback-unit
maintenance_state_file=/etc/timing/prod-update-maintenance-state
old_day_file=/etc/timing/prod-update-old-day
policy_mode_file=/etc/timing/prod-update-policy-mode
policy_file=/etc/timing/prod-ticket-policy.env
for marker_path in "$transition_marker" "$rollback_target_file" \
  "$timer_unit_file" "$maintenance_state_file" "$old_day_file" \
  "$policy_mode_file"; do
  test ! -e "$marker_path"
done

write_marker() {
  local target="$1"
  local value="$2"
  local temporary="${target}.new.$$"
  printf '%s\n' "$value" > "$temporary"
  chmod 0644 "$temporary"
  mv -Tf "$temporary" "$target"
}

activate_caddy_template() {
  local template="$1"
  local label="$2"
  local next_site="${active_site}.prod-update-${label}.$$"

  install -o root -g root -m 0644 "$template" "$next_site"
  if ! caddy validate --config "$next_site" --adapter caddyfile >/dev/null; then
    rm -f "$next_site"
    return 1
  fi
  mv -Tf "$next_site" "$active_site"
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null &&
    systemctl reload caddy.service &&
    cmp -s "$active_site" "$template"
}

probe_maintenance_url() {
  local probe_url="$1"
  shift
  local probe_root headers body normalized_headers status
  local result=1

  probe_root="$(mktemp -d /run/timing-maintenance-probe.XXXXXX)" || return 1
  headers="$probe_root/headers"
  body="$probe_root/body"
  normalized_headers="$probe_root/headers.normalized"
  if status="$(curl --silent --show-error --max-time 5 \
    --noproxy '*' \
    --dump-header "$headers" --output "$body" --write-out '%{http_code}' \
    "$@" "$probe_url")"; then
    tr -d '\r' < "$headers" > "$normalized_headers"
    if [ "$status" = 503 ] &&
       grep -Eiq '^Retry-After:[[:space:]]*60[[:space:]]*$' "$normalized_headers" &&
       grep -Eiq '^Cache-Control:[[:space:]]*no-store[[:space:]]*$' "$normalized_headers" &&
       grep -Fqx 'Timing production is updating. Please try again shortly.' "$body"; then
      result=0
    fi
  fi
  rm -f "$headers" "$body" "$normalized_headers"
  rmdir "$probe_root"
  return "$result"
}

verify_maintenance_gate() {
  probe_maintenance_url "$PROD_READY_URL" \
    --resolve "$PROD_READY_HOST:$PROD_READY_PORT:127.0.0.1" &&
    probe_maintenance_url "$PROD_READY_URL"
}

verify_preserve_day_window() {
  local current_stamp current_day current_hms hour minute second
  local seconds_since_midnight seconds_until_midnight boundary_margin

  current_stamp="$(TZ=Asia/Seoul date +%Y%m%d-%H%M%S)"
  current_day="${current_stamp%%-*}"
  current_hms="${current_stamp#*-}"
  if [ "$current_day" != "$CONFIRMED_KST_DAY" ]; then
    echo "The confirmed KST day no longer matches the production host." >&2
    return 1
  fi
  hour="${current_hms:0:2}"
  minute="${current_hms:2:2}"
  second="${current_hms:4:2}"
  seconds_since_midnight=$((10#$hour * 3600 + 10#$minute * 60 + 10#$second))
  seconds_until_midnight=$((86400 - seconds_since_midnight))
  boundary_margin=$((ROLLBACK_SECONDS + BOUNDARY_WAIT_SECONDS + 60))
  if [ "$seconds_since_midnight" -le "$boundary_margin" ] ||
     [ "$seconds_until_midnight" -le "$boundary_margin" ]; then
    echo "Preserve-day activation is not allowed near the KST day boundary." >&2
    return 1
  fi
}

policy_activation=initial
if [ -e "$policy_file" ]; then
  if [ ! -f "$policy_file" ] ||
     [ -L "$policy_file" ] ||
     [ "$(stat -c '%U:%G:%a' "$policy_file")" != "root:root:644" ] ||
     [ "$(wc -l < "$policy_file")" -ne 3 ] ||
     ! grep -Fqx "PlayTickets__DailyBaseTickets=\"$EXPECTED_DAILY_BASE_TICKETS\"" "$policy_file" ||
     ! grep -Fqx "PlayTickets__MaximumAdBonusTickets=\"$EXPECTED_MAXIMUM_AD_BONUS_TICKETS\"" "$policy_file" ||
     ! grep -Fqx "WebSocket__MaximumConnectionsPerUser=\"$EXPECTED_MAXIMUM_CONNECTIONS_PER_USER\"" "$policy_file"; then
    echo "The existing persistent production policy is not the exact reviewed 3/2/1 policy." >&2
    exit 65
  fi
  if [ "$CUTOVER_POLICY_REQUEST" = preserve-day ]; then
    echo "Preserve-day activation is valid only before the first persistent 3+2 policy activation." >&2
    exit 65
  fi
  policy_activation=binary-only
elif [ "$CUTOVER_POLICY_REQUEST" = preserve-day ]; then
  verify_preserve_day_window
  policy_activation=initial-preserve-day
fi

captured_old_day=""
seconds_until_midnight=0
if [ "$policy_activation" = initial ]; then
  gate_stamp="$(TZ=Asia/Seoul date +%Y%m%d-%H%M%S)"
  captured_old_day="${gate_stamp%%-*}"
  gate_hms="${gate_stamp#*-}"
  if [[ "$gate_hms" < 235900 || "$gate_hms" > 235915 ]]; then
    echo "First 3+2 activation must reach its maintenance gate between 23:59:00 and 23:59:15 Asia/Seoul." >&2
    exit 65
  fi
  gate_second="${gate_hms:4:2}"
  seconds_until_midnight=$((60 - 10#$gate_second))
elif [ "$policy_activation" = initial-preserve-day ]; then
  captured_old_day="$CONFIRMED_KST_DAY"
fi
old_target="$(readlink /opt/timing/current-prod)"
[[ "$old_target" =~ ^releases/[A-Za-z0-9._-]{1,128}$ ]]
test "$old_target" != "$new_target"
if [ "$CUTOVER_POLICY_REQUEST" = preserve-day ]; then
  grep -Fqx "PlayTickets__KeyPrefix=\"$EXPECTED_TICKET_KEY_PREFIX\"" \
    "/opt/timing/$old_target/prod.env"
fi
old_id="${old_target#releases/}"
test -r /etc/timing/active-prod-release
test "$(cat /etc/timing/active-prod-release)" = "$old_id"
ready_body="$(curl -fsS --max-time 3 http://127.0.0.1:5091/health/ready)"
printf '%s' "$ready_body" | grep -Fq "\"releaseId\":\"$old_id\""
printf '%s' "$ready_body" | grep -Eq '"dependency"[[:space:]]*:[[:space:]]*"redis\+postgres\+mtls"'

cutover_started=false
cutover_complete=false
rollback_on_error() {
  exit_code=$?
  if [ "$cutover_complete" != true ] &&
     [ "$cutover_started" = true ]; then
    TIMING_LOCK_TOKEN="$LOCK_TOKEN" \
      TIMING_MUTATION_LOCK_INHERITED=true \
      TIMING_PROD_READY_URL="$PROD_READY_URL" \
      TIMING_PROD_POLICY_BOUNDARY_WAIT_SECONDS="$BOUNDARY_WAIT_SECONDS" \
      /usr/local/sbin/timing-prod-update-rollback "$RELEASE_ID" || true
  fi
  trap - EXIT
  exit "$exit_code"
}
trap rollback_on_error EXIT

rollback_delay_seconds="$ROLLBACK_SECONDS"
if [ "$policy_activation" = initial ]; then
  gate_stamp="$(TZ=Asia/Seoul date +%Y%m%d-%H%M%S)"
  gate_day="${gate_stamp%%-*}"
  gate_hms="${gate_stamp#*-}"
  if [ "$gate_day" != "$captured_old_day" ] ||
     [[ "$gate_hms" < 235900 || "$gate_hms" > 235915 ]]; then
    echo "The 23:59 gate window elapsed before transition state was recorded; cutover aborted unchanged." >&2
    exit 65
  fi
  gate_second="${gate_hms:4:2}"
  seconds_until_midnight=$((60 - 10#$gate_second))
  rollback_delay_seconds=$((seconds_until_midnight + ROLLBACK_SECONDS))
fi

write_marker "$rollback_target_file" "$old_target"
write_marker "$transition_marker" "$RELEASE_ID"
write_marker "$policy_mode_file" "$policy_activation"
write_marker "$maintenance_state_file" transition-recorded
if [ "$policy_activation" = initial ] ||
   [ "$policy_activation" = initial-preserve-day ]; then
  write_marker "$old_day_file" "$captured_old_day"
fi

rollback_hash="$(printf '%s' "$RELEASE_ID-$LOCK_TOKEN" | sha256sum | awk '{print substr($1, 1, 16)}')"
rollback_unit="timing-prod-update-rollback-$rollback_hash"
watchdog_lock_token="prod-watchdog.$rollback_hash"
write_marker "$timer_unit_file" "$rollback_unit"

if ! systemd-run --quiet --unit="$rollback_unit" \
  --on-active="${rollback_delay_seconds}s" \
  --timer-property=AccuracySec=1s --property=Restart=on-failure \
  --property=RestartSec=5s --setenv="TIMING_LOCK_TOKEN=$watchdog_lock_token" \
  --setenv=TIMING_WATCHDOG=true \
  --setenv="TIMING_PROD_READY_URL=$PROD_READY_URL" \
  --setenv="TIMING_PROD_POLICY_BOUNDARY_WAIT_SECONDS=$BOUNDARY_WAIT_SECONDS" \
  /usr/local/sbin/timing-prod-update-rollback "$RELEASE_ID"; then
  write_marker "$maintenance_state_file" timer-arm-failed
  echo "The fail-closed rollback timer could not be proven armed; live traffic is unchanged and transition markers were retained for explicit recovery." >&2
  exit 70
fi
if ! systemctl is-active --quiet "$rollback_unit.timer"; then
  write_marker "$maintenance_state_file" timer-not-active
  echo "The rollback timer unit was created but is not active; live traffic is unchanged and transition markers were retained for explicit recovery." >&2
  exit 70
fi

cutover_started=true
if [ "$policy_activation" = initial ]; then
  gate_stamp="$(TZ=Asia/Seoul date +%Y%m%d-%H%M%S)"
  gate_day="${gate_stamp%%-*}"
  gate_hms="${gate_stamp#*-}"
  if [ "$gate_day" != "$captured_old_day" ] ||
     [[ "$gate_hms" < 235900 || "$gate_hms" > 235915 ]]; then
    if [ "$gate_day" != "$captured_old_day" ]; then
      write_marker "$maintenance_state_file" boundary-race-before-maintenance
      echo "KST day changed after the watchdog was armed; possible boundary race, entering fail-closed rollback." >&2
    else
      write_marker "$maintenance_state_file" gate-window-race
      echo "The reviewed maintenance window elapsed after the watchdog was armed; entering the gated rollback path." >&2
    fi
    exit 65
  fi
elif [ "$policy_activation" = initial-preserve-day ]; then
  if ! verify_preserve_day_window; then
    write_marker "$maintenance_state_file" preserve-day-window-race
    echo "The preserve-day window changed after the watchdog was armed; entering rollback." >&2
    exit 65
  fi
fi

if ! activate_caddy_template "$maintenance_template" maintenance ||
   ! verify_maintenance_gate; then
  write_marker "$maintenance_state_file" maintenance-gate-unproven
  echo "The reviewed update-maintenance Caddy gate could not be proven locally and through the production URL." >&2
  exit 1
fi
write_marker "$maintenance_state_file" maintenance-gated

systemctl stop timing-server-prod.service
test "$(systemctl is-active timing-server-prod.service 2>/dev/null || true)" = inactive
write_marker "$maintenance_state_file" old-service-stopped

if [ "$policy_activation" = initial ] &&
   [ "$(TZ=Asia/Seoul date +%Y%m%d)" != "$captured_old_day" ]; then
  write_marker "$maintenance_state_file" boundary-race-before-policy
  echo "KST day changed before the old service fully stopped; possible mixed-day race, 503 and stopped backend retained." >&2
  exit 65
fi

if [ "$policy_activation" = initial-preserve-day ]; then
  if ! verify_preserve_day_window; then
    write_marker "$maintenance_state_file" preserve-day-window-before-audit
    echo "The preserve-day window changed before the authoritative ticket audit." >&2
    exit 65
  fi
  ticket_audit_output=""
  if ! ticket_audit_output="$(
    TIMING_ENV_FILE=/etc/timing/prod-secrets.env \
      TIMING_TICKET_KEY_PREFIX="$EXPECTED_TICKET_KEY_PREFIX" \
      bash "$ticket_audit_helper" "$captured_old_day"
  )"; then
    printf '%s\n' "$ticket_audit_output"
    write_marker "$maintenance_state_file" preserve-day-ticket-audit-failed
    echo "The authoritative Redis ticket audit rejected preserve-day activation." >&2
    exit 65
  fi
  printf '%s\n' "$ticket_audit_output"
  write_marker "$maintenance_state_file" preserve-day-ticket-audit-passed
  if ! verify_preserve_day_window; then
    write_marker "$maintenance_state_file" preserve-day-window-after-audit
    echo "The preserve-day window changed after the authoritative ticket audit." >&2
    exit 65
  fi
fi

if [ "$policy_activation" = initial ] ||
   [ "$policy_activation" = initial-preserve-day ]; then
  install -m 0644 /dev/null /etc/timing/.prod-ticket-policy.env.new
  printf 'PlayTickets__DailyBaseTickets="%s"\n' \
    "$EXPECTED_DAILY_BASE_TICKETS" > /etc/timing/.prod-ticket-policy.env.new
  printf 'PlayTickets__MaximumAdBonusTickets="%s"\n' \
    "$EXPECTED_MAXIMUM_AD_BONUS_TICKETS" >> /etc/timing/.prod-ticket-policy.env.new
  printf 'WebSocket__MaximumConnectionsPerUser="%s"\n' \
    "$EXPECTED_MAXIMUM_CONNECTIONS_PER_USER" >> /etc/timing/.prod-ticket-policy.env.new
  chown root:root /etc/timing/.prod-ticket-policy.env.new
  chmod 0644 /etc/timing/.prod-ticket-policy.env.new
  test "$(wc -l < /etc/timing/.prod-ticket-policy.env.new)" -eq 3
  mv -Tf /etc/timing/.prod-ticket-policy.env.new "$policy_file"
fi
test -f "$policy_file"
test ! -L "$policy_file"
test "$(stat -c '%U:%G:%a' "$policy_file")" = "root:root:644"
grep -Fqx "PlayTickets__DailyBaseTickets=\"$EXPECTED_DAILY_BASE_TICKETS\"" "$policy_file"
grep -Fqx "PlayTickets__MaximumAdBonusTickets=\"$EXPECTED_MAXIMUM_AD_BONUS_TICKETS\"" "$policy_file"
grep -Fqx "WebSocket__MaximumConnectionsPerUser=\"$EXPECTED_MAXIMUM_CONNECTIONS_PER_USER\"" "$policy_file"
write_marker "$maintenance_state_file" policy-committed

if [ "$policy_activation" = initial ]; then
  boundary_crossed=false
  for _ in $(seq 1 $((BOUNDARY_WAIT_SECONDS * 4))); do
    if [ "$(TZ=Asia/Seoul date +%Y%m%d)" != "$captured_old_day" ]; then
      boundary_crossed=true
      break
    fi
    sleep 0.25
  done
  if [ "$boundary_crossed" != true ]; then
    write_marker "$maintenance_state_file" boundary-wait-timeout
    echo "KST day boundary was not observed within the bounded wait; 503 and stopped backend retained." >&2
    exit 1
  fi
  write_marker "$maintenance_state_file" boundary-crossed
fi
rm -f /opt/timing/.previous-prod.update
ln -s "$old_target" /opt/timing/.previous-prod.update
mv -Tf /opt/timing/.previous-prod.update /opt/timing/previous-prod
rm -f /opt/timing/.current-prod.update
ln -s "$new_target" /opt/timing/.current-prod.update
mv -Tf /opt/timing/.current-prod.update /opt/timing/current-prod
write_marker "$maintenance_state_file" new-target-selected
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
if ! printf '%s' "$ready_body" | grep -Eq \
  "\"storyInterstitialAdEnabled\"[[:space:]]*:[[:space:]]*$EXPECTED_STORY_INTERSTITIAL_AD_ENABLED[[:space:]]*[,}]"; then
  echo "Cutover storyInterstitialAdEnabled did not match the deployment expectation." >&2
  exit 65
fi
if ! printf '%s' "$ready_body" | grep -Eq \
  "\"dailyBaseTickets\"[[:space:]]*:[[:space:]]*$EXPECTED_DAILY_BASE_TICKETS[[:space:]]*[,}]" ||
   ! printf '%s' "$ready_body" | grep -Eq \
  "\"maximumAdBonusTickets\"[[:space:]]*:[[:space:]]*$EXPECTED_MAXIMUM_AD_BONUS_TICKETS[[:space:]]*[,}]" ||
   ! printf '%s' "$ready_body" | grep -Eq \
  "\"maximumConnectionsPerUser\"[[:space:]]*:[[:space:]]*$EXPECTED_MAXIMUM_CONNECTIONS_PER_USER[[:space:]]*[,}]"; then
  echo "Cutover ticket or per-user connection policy did not match the deployment expectation." >&2
  exit 65
fi

write_marker "$maintenance_state_file" new-backend-ready
if ! activate_caddy_template "$production_template" production; then
  echo "The new backend is ready, but production Caddy could not reopen." >&2
  exit 1
fi
write_marker "$maintenance_state_file" traffic-open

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
    "sudo -n env RELEASE_ID='$release_id' LOCK_TOKEN='$lock_token' EXPECTED_CUTOVER_POLICY_REQUEST='$cutover_policy_request' EXPECTED_SHARE_REWARD_ENABLED='$expected_share_reward_enabled' EXPECTED_AD_REWARD_ENABLED='$expected_ad_reward_enabled' EXPECTED_STORY_INTERSTITIAL_AD_ENABLED='$expected_story_interstitial_ad_enabled' EXPECTED_DAILY_BASE_TICKETS='$expected_daily_base_tickets' EXPECTED_MAXIMUM_AD_BONUS_TICKETS='$expected_maximum_ad_bonus_tickets' EXPECTED_MAXIMUM_CONNECTIONS_PER_USER='$expected_maximum_connections_per_user' bash -s" <<'REMOTE'
set -euo pipefail
lock_path=/run/lock/timing-prod-deploy.lock
mutation_lock_path=/run/lock/timing-prod-mutation.lock
command -v flock >/dev/null 2>&1 || {
  echo "The production mutation lock command is unavailable." >&2
  exit 69
}
exec 9>"$mutation_lock_path"
if ! flock -n 9; then
  echo "Another production process owns the mutation lock." >&2
  exit 75
fi
test -f "$lock_path/owner"
test "$(cat "$lock_path/owner")" = "$LOCK_TOKEN"
test "$(cat /etc/timing/prod-update-release)" = "$RELEASE_ID"
test "$(readlink /opt/timing/current-prod)" = "releases/$RELEASE_ID"
test "$(systemctl is-active timing-server-prod.service)" = active
test "$(systemctl is-enabled timing-server-prod.service)" = enabled
test "$(cat /etc/timing/prod-update-maintenance-state)" = traffic-open
policy_mode="$(cat /etc/timing/prod-update-policy-mode)"
if [ "$EXPECTED_CUTOVER_POLICY_REQUEST" = preserve-day ]; then
  test "$policy_mode" = initial-preserve-day
else
  [ "$policy_mode" = initial ] || [ "$policy_mode" = binary-only ]
fi
caddy_state_root=/etc/timing/caddy
active_site="$(cat "$caddy_state_root/active-site-path")"
[[ "$active_site" =~ ^/etc/caddy/conf\.d/[A-Za-z0-9._-]+\.caddy$ ]]
cmp -s "$active_site" "$caddy_state_root/production.caddy"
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
if ! printf '%s' "$ready_body" | grep -Eq \
  "\"storyInterstitialAdEnabled\"[[:space:]]*:[[:space:]]*$EXPECTED_STORY_INTERSTITIAL_AD_ENABLED[[:space:]]*[,}]"; then
  echo "Final storyInterstitialAdEnabled did not match the deployment expectation." >&2
  exit 65
fi
if ! printf '%s' "$ready_body" | grep -Eq \
  "\"dailyBaseTickets\"[[:space:]]*:[[:space:]]*$EXPECTED_DAILY_BASE_TICKETS[[:space:]]*[,}]" ||
   ! printf '%s' "$ready_body" | grep -Eq \
  "\"maximumAdBonusTickets\"[[:space:]]*:[[:space:]]*$EXPECTED_MAXIMUM_AD_BONUS_TICKETS[[:space:]]*[,}]" ||
   ! printf '%s' "$ready_body" | grep -Eq \
  "\"maximumConnectionsPerUser\"[[:space:]]*:[[:space:]]*$EXPECTED_MAXIMUM_CONNECTIONS_PER_USER[[:space:]]*[,}]"; then
  echo "Final ticket or per-user connection policy did not match the deployment expectation." >&2
  exit 65
fi
policy_file=/etc/timing/prod-ticket-policy.env
test -f "$policy_file"
test ! -L "$policy_file"
test "$(wc -l < "$policy_file")" -eq 3
grep -Fqx "PlayTickets__DailyBaseTickets=\"$EXPECTED_DAILY_BASE_TICKETS\"" "$policy_file"
grep -Fqx "PlayTickets__MaximumAdBonusTickets=\"$EXPECTED_MAXIMUM_AD_BONUS_TICKETS\"" "$policy_file"
grep -Fqx "WebSocket__MaximumConnectionsPerUser=\"$EXPECTED_MAXIMUM_CONNECTIONS_PER_USER\"" "$policy_file"
rollback_unit="$(cat /etc/timing/prod-update-rollback-unit)"
[[ "$rollback_unit" =~ ^timing-prod-update-rollback-[0-9a-f]{16}$ ]]
printf '%s\n' "$RELEASE_ID" > /etc/timing/.active-prod-release.new
chmod 0644 /etc/timing/.active-prod-release.new
mv -Tf /etc/timing/.active-prod-release.new /etc/timing/active-prod-release
systemctl stop "$rollback_unit.timer"
systemctl stop "$rollback_unit.service" >/dev/null 2>&1 || true
if systemctl is-active --quiet "$rollback_unit.timer" ||
   systemctl is-active --quiet "$rollback_unit.service"; then
  echo "The production update rollback timer could not be disarmed." >&2
  exit 70
fi
rm -f /etc/timing/staged-prod-update /etc/timing/prod-update-release \
  /etc/timing/prod-update-rollback-target /etc/timing/prod-update-rollback-unit \
  /etc/timing/prod-update-maintenance-state /etc/timing/prod-update-old-day \
  /etc/timing/prod-update-policy-mode
rm -f "$lock_path/owner"
rmdir "$lock_path"
REMOTE
  remote_lock_acquired=false
  cutover_open=false
  printf 'Production update complete.\nrelease_id=%s\nshare_reward_expected=%s\nad_reward_expected=%s\nstory_interstitial_ad_expected=%s\ndaily_base_tickets_expected=%s\nmaximum_ad_bonus_tickets_expected=%s\nmaximum_connections_per_user_expected=%s\n' \
    "$release_id" "$expected_share_reward_enabled" "$expected_ad_reward_enabled" \
    "$expected_story_interstitial_ad_enabled" "$expected_daily_base_tickets" \
    "$expected_maximum_ad_bonus_tickets" \
    "$expected_maximum_connections_per_user"
}

run_rollback() {
  remote_update_rollback "$release_id"
  cutover_open=false
  printf 'Production binary rollback requested and completed.\nrelease_id=%s\n' "$release_id"
}

case "$action" in
  prepare) run_prepare ;;
  cutover | cutover-preserve-day) run_cutover ;;
  discard) run_discard ;;
  rollback) run_rollback ;;
esac
