#!/usr/bin/env bash
set -euo pipefail

# Historical AWS activation must not recreate a writer after the OCI migration.
printf '%s\n' \
  'ERROR: AWS production activation is retired after the 2026-09-17 OCI migration.' \
  'Use src/server/deploy/oci/application-update.md; AWS is only a legacy-client proxy.' \
  'No build or remote action was run. There is no environment-variable bypass.' >&2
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
sandbox_timeout="${TIMING_PROD_SANDBOX_TIMEOUT_SECONDS:-900}"

usage() {
  cat <<'USAGE'
Usage:
  deploy-aws-prod.sh deploy
  deploy-aws-prod.sh activate <release-id>
  deploy-aws-prod.sh rollback <release-id>

`deploy` requires a completely clean tracked worktree, runs the Release tests,
creates a hashed linux-x64 artifact, backs up Redis/Postgres, installs a
versioned release, and proves loopback readiness. Caddy remains on the explicit
503 prelaunch configuration and the production service remains disabled.

`activate` starts that staged release, atomically opens Caddy for a short Toss
Sandbox test window, and requires the operator to type the exact release ID
after the real appLogin -> generate-token -> login-me -> WebSocket flow passes.
Timeout, interruption, or a failed check restores Caddy 503, stops/disables the
service, and reverts the current-prod symlink. A remote rollback timer protects
the host if the local terminal disconnects.

`rollback` explicitly performs the same safe rollback.

Connection overrides:
  TIMING_AWS_HOST, TIMING_AWS_USER, TIMING_AWS_KEY

Operational overrides:
  TIMING_PROD_READY_URL, TIMING_PROD_WS_URL,
  TIMING_PROD_PUBLIC_ORIGIN, TIMING_PROD_PRIVATE_ORIGIN,
  TIMING_LOCAL_BACKUP_ROOT, TIMING_BACKUP_RETENTION,
  TIMING_PROD_SANDBOX_TIMEOUT_SECONDS
USAGE
}

if [ "$#" -eq 0 ]; then
  usage >&2
  exit 64
fi
action="$1"
case "$action" in
  deploy)
    [ "$#" -eq 1 ] || { usage >&2; exit 64; }
    release_id=""
    ;;
  activate | rollback)
    [ "$#" -eq 2 ] || { usage >&2; exit 64; }
    release_id="$2"
    if [[ ! "$release_id" =~ ^[A-Za-z0-9._-]{1,128}$ ]]; then
      echo "The production release ID is invalid." >&2
      exit 64
    fi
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

if [[ ! "$backup_retention" =~ ^[0-9]+$ ]] ||
   [ "$backup_retention" -lt 2 ] ||
   [ "$backup_retention" -gt 100 ]; then
  echo "TIMING_BACKUP_RETENTION must be between 2 and 100." >&2
  exit 64
fi
if [[ ! "$sandbox_timeout" =~ ^[0-9]+$ ]] ||
   [ "$sandbox_timeout" -lt 60 ] ||
   [ "$sandbox_timeout" -gt 3600 ]; then
  echo "TIMING_PROD_SANDBOX_TIMEOUT_SECONDS must be between 60 and 3600." >&2
  exit 64
fi
if [[ ! "$prod_ready_url" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/[^[:space:]]*$ ]] ||
   [[ ! "$prod_ws_url" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/[^[:space:]]*$ ]]; then
  echo "Production readiness and WebSocket probe URLs must use HTTPS." >&2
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
if [[ "$local_backup_root" != /* ]] ||
   [[ "$local_backup_root/" == "$repo_root/"* ]]; then
  echo "TIMING_LOCAL_BACKUP_ROOT must be an absolute path outside the repository." >&2
  exit 64
fi

prod_host="${prod_ready_url#https://}"
prod_host="${prod_host%%/*}"
prod_host="${prod_host%%:*}"
if [[ ! "$prod_host" =~ ^[A-Za-z0-9.-]+$ ]]; then
  echo "The production host could not be derived safely." >&2
  exit 64
fi

if [ ! -r "$key_file" ]; then
  echo "The AWS SSH key is not readable." >&2
  exit 66
fi
for command_name in curl grep install ssh tar; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Required command is missing: $command_name" >&2
    exit 69
  fi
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
activation_window_open=false

release_remote_lock() {
  if [ "$remote_lock_acquired" != true ]; then
    return
  fi
  if ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n env LOCK_TOKEN='$lock_token' bash -s" >/dev/null 2>&1 <<'REMOTE'
set -euo pipefail
lock_path=/run/lock/timing-prod-deploy.lock
if [ -f "$lock_path/owner" ] && [ "$(cat "$lock_path/owner")" = "$LOCK_TOKEN" ]; then
  rm -f "$lock_path/owner"
  rmdir "$lock_path"
fi
REMOTE
  then
    remote_lock_acquired=false
    return 0
  fi
  echo "The remote production lock could not be released." >&2
  return 1
}

remote_safe_rollback() {
  local target_release_id="$1"
  if [ "$remote_lock_acquired" = true ]; then
    if ssh "${ssh_options[@]}" "$ssh_target" \
      "sudo -n env TIMING_LOCK_TOKEN='$lock_token' /usr/local/sbin/timing-prod-safe-rollback '$target_release_id'"; then
      remote_lock_acquired=false
      return 0
    fi
    return 1
  else
    ssh "${ssh_options[@]}" "$ssh_target" \
      "sudo -n /usr/local/sbin/timing-prod-safe-rollback '$target_release_id'"
  fi
}

cleanup() {
  local exit_code=$?
  trap - EXIT INT TERM
  if [ "$activation_window_open" = true ] && [ -n "$release_id" ]; then
    echo "Activation did not complete; requesting the safe AWS rollback." >&2
    if remote_safe_rollback "$release_id" >/dev/null 2>&1; then
      activation_window_open=false
    else
      echo "WARNING: automatic rollback could not be confirmed; the remote timer remains armed." >&2
    fi
  fi
  release_remote_lock || true
  if [ -n "$remote_upload" ]; then
    ssh "${ssh_options[@]}" "$ssh_target" \
      "rm -rf -- '$remote_upload'" >/dev/null 2>&1 || true
  fi
  if [ -n "$release_root" ]; then
    rm -rf "$release_root"
  fi
  if [ -n "$artifact_archive" ]; then
    rm -f "$artifact_archive"
  fi
  exit "$exit_code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

acquire_remote_lock() {
  lock_token="prod.$$.${RANDOM}.${RANDOM}"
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

verify_production_closed() {
  local ready_status websocket_status
  ready_status="$(curl --silent --output /dev/null --write-out '%{http_code}' \
    --max-time 10 "$prod_ready_url" 2>/dev/null || true)"
  websocket_status="$(websocket_http_status "$public_origin")"
  if [ "$ready_status" != 503 ] || [ "$websocket_status" != 503 ]; then
    echo "Production must be closed before this operation (HTTP=$ready_status, WebSocket=$websocket_status)." >&2
    return 1
  fi
}

verify_public_release() {
  local expected_release_id="$1"
  local ready_body public_status private_status rejected_status
  ready_body="$(curl --fail --silent --show-error --max-time 10 "$prod_ready_url")" || return 1
  if ! printf '%s' "$ready_body" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"ready"' ||
     ! printf '%s' "$ready_body" | grep -Fq "\"releaseId\":\"$expected_release_id\"" ||
     ! printf '%s' "$ready_body" | grep -Eq '"dependency"[[:space:]]*:[[:space:]]*"redis\+postgres\+mtls"' ||
     ! printf '%s' "$ready_body" | grep -Eq '"dailyBaseTickets"[[:space:]]*:[[:space:]]*3[[:space:]]*[,}]' ||
     ! printf '%s' "$ready_body" | grep -Eq '"maximumAdBonusTickets"[[:space:]]*:[[:space:]]*2[[:space:]]*[,}]' ||
     ! printf '%s' "$ready_body" | grep -Eq '"maximumConnectionsPerUser"[[:space:]]*:[[:space:]]*1[[:space:]]*[,}]'; then
    echo "Public readiness did not identify the expected mTLS release and 3+2 admission policy." >&2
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

run_deploy() {
  local command_name source_commit source_dirty release_suffix
  local server_sha dll_sha stages_sha titles_sha prod_env_sha source_snapshot_sha
  local prelaunch_sha production_caddy_sha rollback_helper_sha artifact_sha
  local backup_output backup_id local_backup_directory
  local remote_backup_hashes local_backup_hashes

  for command_name in awk dotnet git sed shasum sort; do
    if ! command -v "$command_name" >/dev/null 2>&1; then
      echo "Required deployment command is missing: $command_name" >&2
      exit 69
    fi
  done

  git -C "$repo_root" diff --check
  if [ -n "$(git -C "$repo_root" status --porcelain --untracked-files=all)" ]; then
    echo "Production deployment requires a completely clean worktree." >&2
    exit 65
  fi
  git -C "$repo_root" ls-files --error-unmatch \
    scripts/deploy-aws-prod.sh \
    deploy/aws/prod.env.example \
    deploy/aws/backup-data.sh \
    deploy/aws/timing-server-prod.service \
    deploy/aws/timing-prelaunch.caddy \
    deploy/aws/timing-production.caddy \
    deploy/aws/timing-prod-safe-rollback.sh >/dev/null
  if ! grep -Fq "$prod_host {" "$repo_root/deploy/aws/timing-prelaunch.caddy" ||
     ! grep -Fq "$prod_host {" "$repo_root/deploy/aws/timing-production.caddy"; then
    echo "The selected production host does not match the checked Caddy templates." >&2
    exit 65
  fi
  verify_production_closed

  source_commit="$(git -C "$repo_root" rev-parse HEAD)"
  source_dirty=false
  release_suffix=clean
  release_id="${TIMING_RELEASE_ID:-$(date -u +%Y%m%dT%H%M%SZ)-${source_commit:0:12}-$release_suffix}"
  if [[ ! "$release_id" =~ ^[A-Za-z0-9._-]{1,128}$ ]]; then
    echo "TIMING_RELEASE_ID contains unsupported characters." >&2
    exit 64
  fi

  release_root="$(mktemp -d "${TMPDIR:-/tmp}/timing-prod-release.XXXXXX")"
  artifact_archive="$(mktemp "${TMPDIR:-/tmp}/timing-prod-artifact.XXXXXX")"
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
  install -m 0644 "$repo_root/deploy/aws/backup-data.sh" "$release_root/ops/backup-data.sh"
  install -m 0644 "$repo_root/deploy/aws/timing-server-prod.service" "$release_root/ops/timing-server-prod.service"
  install -m 0644 "$repo_root/deploy/aws/timing-prelaunch.caddy" "$release_root/ops/timing-prelaunch.caddy"
  install -m 0644 "$repo_root/deploy/aws/timing-production.caddy" "$release_root/ops/timing-production.caddy"
  install -m 0644 "$repo_root/deploy/aws/timing-prod-safe-rollback.sh" "$release_root/ops/timing-prod-safe-rollback.sh"

  git -C "$repo_root" archive \
    --format=tar.gz \
    --output="$release_root/source-snapshot.tar.gz" \
    HEAD -- \
    Timing.sln Directory.Build.props global.json \
    src/server \
    src/client/public/data/stages.json \
    src/client/public/data/titles.json
  if find "$release_root/app" -type f \
    \( -name '.env' -o -name '.env.*' -o -name '*.pem' -o -name '*.key' \
       -o -name '*.p12' -o -name '*.pfx' \) -print -quit | grep -q .; then
    echo "The production publish unexpectedly contains secret material." >&2
    exit 65
  fi

  server_sha="$(shasum -a 256 "$release_root/app/Timing.Server" | awk '{print $1}')"
  dll_sha="$(shasum -a 256 "$release_root/app/Timing.Server.dll" | awk '{print $1}')"
  stages_sha="$(shasum -a 256 "$release_root/app/data/stages.json" | awk '{print $1}')"
  titles_sha="$(shasum -a 256 "$release_root/app/data/titles.json" | awk '{print $1}')"
  prod_env_sha="$(shasum -a 256 "$release_root/prod.env" | awk '{print $1}')"
  source_snapshot_sha="$(shasum -a 256 "$release_root/source-snapshot.tar.gz" | awk '{print $1}')"
  prelaunch_sha="$(shasum -a 256 "$release_root/ops/timing-prelaunch.caddy" | awk '{print $1}')"
  production_caddy_sha="$(shasum -a 256 "$release_root/ops/timing-production.caddy" | awk '{print $1}')"
  rollback_helper_sha="$(shasum -a 256 "$release_root/ops/timing-prod-safe-rollback.sh" | awk '{print $1}')"

  printf '{\n  "releaseId": "%s",\n  "builtAtUtc": "%s",\n  "sourceCommit": "%s",\n  "sourceDirty": %s,\n  "runtime": "linux-x64",\n  "protocolVersion": 2,\n  "sha256": {\n    "Timing.Server": "%s",\n    "Timing.Server.dll": "%s",\n    "data/stages.json": "%s",\n    "data/titles.json": "%s",\n    "prod.env": "%s",\n    "source-snapshot.tar.gz": "%s",\n    "ops/timing-prelaunch.caddy": "%s",\n    "ops/timing-production.caddy": "%s",\n    "ops/timing-prod-safe-rollback.sh": "%s"\n  }\n}\n' \
    "$release_id" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$source_commit" "$source_dirty" \
    "$server_sha" "$dll_sha" "$stages_sha" "$titles_sha" "$prod_env_sha" \
    "$source_snapshot_sha" "$prelaunch_sha" "$production_caddy_sha" "$rollback_helper_sha" \
    > "$release_root/manifest.json"

  tar -C "$release_root" -czf "$artifact_archive" .
  artifact_sha="$(shasum -a 256 "$artifact_archive" | awk '{print $1}')"
  local_release_directory="$local_backup_root/releases/$release_id"
  if [ -e "$local_release_directory" ]; then
    echo "The local release archive already exists." >&2
    exit 65
  fi
  install -d -m 0700 "$local_release_directory"
  install -m 0600 "$artifact_archive" "$local_release_directory/release.tar.gz"
  install -m 0600 "$release_root/manifest.json" "$local_release_directory/manifest.json"
  printf '%s  %s\n' "$artifact_sha" release.tar.gz > "$local_release_directory/SHA256SUMS"
  chmod 0600 "$local_release_directory/SHA256SUMS"

  acquire_remote_lock
  remote_upload="/tmp/timing-prod-upload-$release_id"
  ssh "${ssh_options[@]}" "$ssh_target" \
    "umask 077; test ! -e '$remote_upload'; mkdir '$remote_upload'"
  tar -C "$release_root" -cf - . | \
    ssh "${ssh_options[@]}" "$ssh_target" "tar -C '$remote_upload' -xf -"

  backup_output="$(ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n env TIMING_ENV_FILE=/etc/timing/prod-secrets.env TIMING_BACKUP_RETENTION='$backup_retention' bash '$remote_upload/ops/backup-data.sh'")"
  backup_id="$(printf '%s\n' "$backup_output" | awk -F= '$1 == "backup_id" { print $2 }')"
  unset backup_output
  if [[ ! "$backup_id" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]; then
    echo "The production backup did not return a valid ID." >&2
    exit 65
  fi

  local_backup_directory="$local_backup_root/$backup_id"
  if [ -e "$local_backup_directory" ]; then
    echo "The local backup directory already exists." >&2
    exit 65
  fi
  install -d -m 0700 "$local_backup_directory"
  ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n tar -C /var/backups/timing -cf - postgres-$backup_id.dump redis-$backup_id.tar.gz" |
    tar -C "$local_backup_directory" -xf -
  chmod 0600 "$local_backup_directory"/*
  remote_backup_hashes="$(ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n sha256sum /var/backups/timing/postgres-$backup_id.dump /var/backups/timing/redis-$backup_id.tar.gz" \
    | awk '{print $1}' | sort)"
  local_backup_hashes="$(shasum -a 256 "$local_backup_directory"/* | awk '{print $1}' | sort)"
  if [ "$remote_backup_hashes" != "$local_backup_hashes" ]; then
    echo "The off-host production backup hash verification failed." >&2
    exit 74
  fi

  ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n env RELEASE_ID='$release_id' EXPECTED_DLL_SHA='$dll_sha' EXPECTED_PROD_ENV_SHA='$prod_env_sha' PROD_HOST='$prod_host' LOCK_TOKEN='$lock_token' UPLOAD_ROOT='$remote_upload' bash -s" <<'REMOTE'
set -euo pipefail

release_root="/opt/timing/releases/$RELEASE_ID"
lock_path=/run/lock/timing-prod-deploy.lock
caddy_state_root=/etc/timing/caddy

for command_name in caddy chmod cmp cp curl find grep id install ln mktemp mv readlink rm \
  seq sha256sum sleep sudo systemctl; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "A required production host command is unavailable: $command_name" >&2
    exit 69
  }
done
test -f "$lock_path/owner"
test "$(cat "$lock_path/owner")" = "$LOCK_TOKEN"
test -s /etc/timing/prod-secrets.env
id timing-prod >/dev/null 2>&1
sudo -n -u timing-prod test -r /etc/timing/secrets/apps-in-toss/current/client-cert.pem
sudo -n -u timing-prod test -r /etc/timing/secrets/apps-in-toss/current/client-key.pem

systemctl reset-failed timing-server-prod.service >/dev/null 2>&1 || true
active_state="$(systemctl is-active timing-server-prod.service 2>/dev/null || true)"
enabled_state="$(systemctl is-enabled timing-server-prod.service 2>/dev/null || true)"
if [ "$active_state" != inactive ] || [ "$enabled_state" != disabled ]; then
  echo "Production must be inactive and disabled before staging." >&2
  exit 70
fi
if [ -e "$release_root" ]; then
  echo "The production release ID already exists." >&2
  exit 65
fi

install -d -m 0755 -o root -g root "$release_root"
cp -a "$UPLOAD_ROOT/." "$release_root/"
chown -R root:root "$release_root"
find "$release_root" -type d -exec chmod 0755 {} +
find "$release_root" -type f -exec chmod 0644 {} +
chmod 0755 "$release_root/app/Timing.Server"
test "$(sha256sum "$release_root/app/Timing.Server.dll" | awk '{print $1}')" = "$EXPECTED_DLL_SHA"
test "$(sha256sum "$release_root/prod.env" | awk '{print $1}')" = "$EXPECTED_PROD_ENV_SHA"

install -m 0644 "$release_root/ops/timing-server-prod.service" \
  /etc/systemd/system/timing-server-prod.service
install -m 0755 "$release_root/ops/timing-prod-safe-rollback.sh" \
  /usr/local/sbin/timing-prod-safe-rollback
systemctl daemon-reload

install -d -o root -g root -m 0755 "$caddy_state_root"
install -o root -g root -m 0644 "$release_root/ops/timing-prelaunch.caddy" \
  "$caddy_state_root/prelaunch.caddy"
install -o root -g root -m 0644 "$release_root/ops/timing-production.caddy" \
  "$caddy_state_root/production.caddy"

site_matches=()
shopt -s nullglob
for site_file in /etc/caddy/conf.d/*.caddy; do
  if grep -Fq "$PROD_HOST {" "$site_file"; then
    site_matches+=("$site_file")
  fi
done
if [ "${#site_matches[@]}" -ne 1 ]; then
  echo "Exactly one active Timing Caddy site must be present." >&2
  exit 70
fi
active_site="${site_matches[0]}"
if [[ ! "$active_site" =~ ^/etc/caddy/conf\.d/[A-Za-z0-9._-]+\.caddy$ ]]; then
  echo "The active Caddy path is unsafe." >&2
  exit 70
fi
printf '%s\n' "$active_site" > "$caddy_state_root/.active-site-path.new"
chmod 0644 "$caddy_state_root/.active-site-path.new"
mv -Tf "$caddy_state_root/.active-site-path.new" "$caddy_state_root/active-site-path"

original_site="$(mktemp "$caddy_state_root/original-site.XXXXXX")"
install -o root -g root -m 0644 "$active_site" "$original_site"
install -o root -g root -m 0644 "$caddy_state_root/prelaunch.caddy" "${active_site}.next"
mv -Tf "${active_site}.next" "$active_site"
if ! caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null ||
   ! systemctl reload caddy.service; then
  install -o root -g root -m 0644 "$original_site" "$active_site"
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null || true
  systemctl reload caddy.service >/dev/null 2>&1 || true
  rm -f "$original_site"
  echo "The checked prelaunch Caddy configuration could not be installed." >&2
  exit 70
fi
rm -f "$original_site"

old_target="$(readlink /opt/timing/current-prod 2>/dev/null || true)"
if [ -n "$old_target" ] && [[ ! "$old_target" =~ ^releases/[A-Za-z0-9._-]{1,128}$ ]]; then
  echo "The existing current-prod target is unsafe." >&2
  exit 70
fi
if [ -n "$old_target" ] && [ ! -d "/opt/timing/$old_target" ]; then
  echo "The existing current-prod target does not exist." >&2
  exit 70
fi
printf '%s\n' "$old_target" > /etc/timing/.prod-rollback-target.new
chmod 0644 /etc/timing/.prod-rollback-target.new
mv -Tf /etc/timing/.prod-rollback-target.new /etc/timing/prod-rollback-target

stage_committed=false
rollback_stage() {
  exit_code=$?
  if [ "$stage_committed" != true ]; then
    systemctl disable --now timing-server-prod.service >/dev/null 2>&1 || true
    if [ -n "$old_target" ] && [ -d "/opt/timing/$old_target" ]; then
      rm -f /opt/timing/.current-prod.rollback
      ln -s "$old_target" /opt/timing/.current-prod.rollback
      mv -Tf /opt/timing/.current-prod.rollback /opt/timing/current-prod
    else
      rm -f /opt/timing/current-prod
    fi
    install -o root -g root -m 0644 "$caddy_state_root/prelaunch.caddy" "${active_site}.rollback"
    mv -Tf "${active_site}.rollback" "$active_site"
    caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || true
    systemctl reload caddy.service >/dev/null 2>&1 || true
    rm -f /etc/timing/staged-prod-release /etc/timing/sandbox-prod-release
    rm -f /etc/timing/prod-rollback-target
    current_release="$(readlink -f /opt/timing/current-prod 2>/dev/null || true)"
    previous_release="$(readlink -f /opt/timing/previous-prod 2>/dev/null || true)"
    if [ "$release_root" != "$current_release" ] && [ "$release_root" != "$previous_release" ]; then
      rm -rf -- "$release_root"
    fi
  fi
  trap - EXIT
  exit "$exit_code"
}
trap rollback_stage EXIT

if [ -n "$old_target" ]; then
  rm -f /opt/timing/.previous-prod.new
  ln -s "$old_target" /opt/timing/.previous-prod.new
  mv -Tf /opt/timing/.previous-prod.new /opt/timing/previous-prod
fi
rm -f /opt/timing/.current-prod.new
ln -s "releases/$RELEASE_ID" /opt/timing/.current-prod.new
mv -Tf /opt/timing/.current-prod.new /opt/timing/current-prod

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
if ! printf '%s' "$ready_body" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"ready"' ||
   ! printf '%s' "$ready_body" | grep -Fq "\"releaseId\":\"$RELEASE_ID\"" ||
   ! printf '%s' "$ready_body" | grep -Eq '"dependency"[[:space:]]*:[[:space:]]*"redis\+postgres\+mtls"' ||
   ! printf '%s' "$ready_body" | grep -Eq '"dailyBaseTickets"[[:space:]]*:[[:space:]]*3[[:space:]]*[,}]' ||
   ! printf '%s' "$ready_body" | grep -Eq '"maximumAdBonusTickets"[[:space:]]*:[[:space:]]*2[[:space:]]*[,}]' ||
   ! printf '%s' "$ready_body" | grep -Eq '"maximumConnectionsPerUser"[[:space:]]*:[[:space:]]*1[[:space:]]*[,}]'; then
  echo "The staged production release did not pass loopback readiness." >&2
  exit 1
fi

systemctl stop timing-server-prod.service
systemctl disable timing-server-prod.service >/dev/null 2>&1 || true
test "$(systemctl is-active timing-server-prod.service 2>/dev/null || true)" = inactive
test "$(systemctl is-enabled timing-server-prod.service 2>/dev/null || true)" = disabled
printf '%s\n' "$RELEASE_ID" > /etc/timing/.staged-prod-release.new
chmod 0644 /etc/timing/.staged-prod-release.new
mv -Tf /etc/timing/.staged-prod-release.new /etc/timing/staged-prod-release
rm -f /etc/timing/sandbox-prod-release /etc/timing/active-prod-release

stage_committed=true
trap - EXIT
REMOTE

  verify_production_closed
  release_remote_lock
  ssh "${ssh_options[@]}" "$ssh_target" "rm -rf -- '$remote_upload'"
  remote_upload=""

  printf 'Production release staged safely.\nrelease_id=%s\nbackup_id=%s\nartifact_sha256=%s\n' \
    "$release_id" "$backup_id" "$artifact_sha"
  printf 'Next: run %s activate %s and complete the real Toss Sandbox login inside the confirmation window.\n' \
    "$0" "$release_id"
}

run_activate() {
  local rollback_after_seconds confirmation

  verify_production_closed
  rollback_after_seconds="$((sandbox_timeout + 60))"
  acquire_remote_lock

  ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n env RELEASE_ID='$release_id' LOCK_TOKEN='$lock_token' ROLLBACK_AFTER_SECONDS='$rollback_after_seconds' bash -s" <<'REMOTE'
set -euo pipefail

lock_path=/run/lock/timing-prod-deploy.lock
caddy_state_root=/etc/timing/caddy
rollback_helper=/usr/local/sbin/timing-prod-safe-rollback
for command_name in caddy cmp curl grep install mv sha256sum systemctl systemd-run; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "A required activation command is unavailable: $command_name" >&2
    exit 69
  }
done
test -f "$lock_path/owner"
test "$(cat "$lock_path/owner")" = "$LOCK_TOKEN"
test -x "$rollback_helper"
test "$(cat /etc/timing/staged-prod-release)" = "$RELEASE_ID"
test "$(readlink /opt/timing/current-prod)" = "releases/$RELEASE_ID"
test "$(systemctl is-enabled timing-server-prod.service 2>/dev/null || true)" = disabled

active_site="$(cat "$caddy_state_root/active-site-path")"
if [[ ! "$active_site" =~ ^/etc/caddy/conf\.d/[A-Za-z0-9._-]+\.caddy$ ]] ||
   ! cmp -s "$active_site" "$caddy_state_root/prelaunch.caddy"; then
  echo "Caddy is not in the expected prelaunch state." >&2
  exit 70
fi

open_complete=false
rollback_open() {
  exit_code=$?
  if [ "$open_complete" != true ]; then
    TIMING_LOCK_TOKEN="$LOCK_TOKEN" "$rollback_helper" "$RELEASE_ID" >/dev/null 2>&1 || true
  fi
  trap - EXIT
  exit "$exit_code"
}
trap rollback_open EXIT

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
if ! printf '%s' "$ready_body" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"ready"' ||
   ! printf '%s' "$ready_body" | grep -Fq "\"releaseId\":\"$RELEASE_ID\"" ||
   ! printf '%s' "$ready_body" | grep -Eq '"dependency"[[:space:]]*:[[:space:]]*"redis\+postgres\+mtls"' ||
   ! printf '%s' "$ready_body" | grep -Eq '"dailyBaseTickets"[[:space:]]*:[[:space:]]*3[[:space:]]*[,}]' ||
   ! printf '%s' "$ready_body" | grep -Eq '"maximumAdBonusTickets"[[:space:]]*:[[:space:]]*2[[:space:]]*[,}]' ||
   ! printf '%s' "$ready_body" | grep -Eq '"maximumConnectionsPerUser"[[:space:]]*:[[:space:]]*1[[:space:]]*[,}]'; then
  echo "Production failed loopback readiness before Caddy cutover." >&2
  exit 1
fi

install -o root -g root -m 0644 "$caddy_state_root/production.caddy" "${active_site}.next"
mv -Tf "${active_site}.next" "$active_site"
if ! caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null ||
   ! systemctl reload caddy.service; then
  echo "Production Caddy cutover failed validation or reload." >&2
  exit 1
fi

printf '%s\n' "$RELEASE_ID" > /etc/timing/.sandbox-prod-release.new
chmod 0644 /etc/timing/.sandbox-prod-release.new
mv -Tf /etc/timing/.sandbox-prod-release.new /etc/timing/sandbox-prod-release

rollback_hash="$(printf '%s' "$RELEASE_ID-$LOCK_TOKEN" | sha256sum | awk '{print substr($1, 1, 16)}')"
rollback_unit="timing-prod-sandbox-rollback-$rollback_hash"
printf '%s\n' "$rollback_unit" > "$caddy_state_root/.sandbox-rollback-unit.new"
chmod 0644 "$caddy_state_root/.sandbox-rollback-unit.new"
mv -Tf "$caddy_state_root/.sandbox-rollback-unit.new" "$caddy_state_root/sandbox-rollback-unit"
  systemd-run --quiet \
  --unit="$rollback_unit" \
  --on-active="${ROLLBACK_AFTER_SECONDS}s" \
  --timer-property=AccuracySec=1s \
  --property=Restart=on-failure \
  --property=RestartSec=5s \
  "$rollback_helper" "$RELEASE_ID"

rm -f "$lock_path/owner"
rmdir "$lock_path"
open_complete=true
trap - EXIT
REMOTE

  remote_lock_acquired=false
  activation_window_open=true

  if ! verify_public_release "$release_id"; then
    echo "Public production checks failed; rolling back." >&2
    if remote_safe_rollback "$release_id"; then
      activation_window_open=false
    fi
    exit 1
  fi

  printf '\nProduction is temporarily open for the Toss Sandbox test.\n' >&2
  printf 'Complete appLogin -> generate-token -> login-me -> authenticated WebSocket now.\n' >&2
  printf 'If and only if it succeeds, type this exact release ID within %s seconds:\n%s\n> ' \
    "$sandbox_timeout" "$release_id" >&2
  if ! IFS= read -r -t "$sandbox_timeout" confirmation ||
     [ "$confirmation" != "$release_id" ]; then
    echo "Sandbox confirmation was not received; rolling back." >&2
    if remote_safe_rollback "$release_id"; then
      activation_window_open=false
    fi
    exit 1
  fi

  acquire_remote_lock
  ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n env RELEASE_ID='$release_id' LOCK_TOKEN='$lock_token' bash -s" <<'REMOTE'
set -euo pipefail

lock_path=/run/lock/timing-prod-deploy.lock
caddy_state_root=/etc/timing/caddy
test -f "$lock_path/owner"
test "$(cat "$lock_path/owner")" = "$LOCK_TOKEN"
test "$(cat /etc/timing/sandbox-prod-release)" = "$RELEASE_ID"
test "$(readlink /opt/timing/current-prod)" = "releases/$RELEASE_ID"
test "$(systemctl is-active timing-server-prod.service)" = active

active_site="$(cat "$caddy_state_root/active-site-path")"
if [[ ! "$active_site" =~ ^/etc/caddy/conf\.d/[A-Za-z0-9._-]+\.caddy$ ]] ||
   ! cmp -s "$active_site" "$caddy_state_root/production.caddy"; then
  echo "Caddy changed during the Sandbox confirmation window." >&2
  exit 70
fi

rollback_unit="$(cat "$caddy_state_root/sandbox-rollback-unit")"
if [[ ! "$rollback_unit" =~ ^timing-prod-sandbox-rollback-[0-9a-f]{16}$ ]]; then
  echo "The Sandbox rollback timer state is invalid." >&2
  exit 70
fi
ready_body="$(curl -fsS --max-time 3 http://127.0.0.1:5091/health/ready)"
if ! printf '%s' "$ready_body" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"ready"' ||
   ! printf '%s' "$ready_body" | grep -Fq "\"releaseId\":\"$RELEASE_ID\"" ||
   ! printf '%s' "$ready_body" | grep -Eq '"dependency"[[:space:]]*:[[:space:]]*"redis\+postgres\+mtls"' ||
   ! printf '%s' "$ready_body" | grep -Eq '"dailyBaseTickets"[[:space:]]*:[[:space:]]*3[[:space:]]*[,}]' ||
   ! printf '%s' "$ready_body" | grep -Eq '"maximumAdBonusTickets"[[:space:]]*:[[:space:]]*2[[:space:]]*[,}]' ||
   ! printf '%s' "$ready_body" | grep -Eq '"maximumConnectionsPerUser"[[:space:]]*:[[:space:]]*1[[:space:]]*[,}]'; then
  echo "Production readiness changed before finalization." >&2
  exit 1
fi

systemctl enable timing-server-prod.service >/dev/null
test "$(systemctl is-enabled timing-server-prod.service)" = enabled
test "$(systemctl is-active timing-server-prod.service)" = active
printf '%s\n' "$RELEASE_ID" > /etc/timing/.active-prod-release.new
chmod 0644 /etc/timing/.active-prod-release.new
mv -Tf /etc/timing/.active-prod-release.new /etc/timing/active-prod-release
systemctl stop "$rollback_unit.timer"
systemctl stop "$rollback_unit.service" >/dev/null 2>&1 || true
if systemctl is-active --quiet "$rollback_unit.timer" ||
   systemctl is-active --quiet "$rollback_unit.service"; then
  echo "The automatic Sandbox rollback unit could not be disarmed." >&2
  exit 70
fi
rm -f /etc/timing/staged-prod-release /etc/timing/sandbox-prod-release \
  "$caddy_state_root/sandbox-rollback-unit"
rm -f "$lock_path/owner"
rmdir "$lock_path"
REMOTE

  remote_lock_acquired=false
  if ! verify_public_release "$release_id"; then
    echo "Final public verification failed; rolling back." >&2
    if remote_safe_rollback "$release_id"; then
      activation_window_open=false
    fi
    exit 1
  fi
  activation_window_open=false
  printf 'Production activation complete.\nrelease_id=%s\n' "$release_id"
}

run_rollback() {
  remote_safe_rollback "$release_id"
  verify_production_closed
  printf 'Production rollback verified.\nrelease_id=%s\n' "$release_id"
}

case "$action" in
  deploy) run_deploy ;;
  activate) run_activate ;;
  rollback) run_rollback ;;
esac
