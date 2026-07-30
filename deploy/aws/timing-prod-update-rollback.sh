#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "timing-prod-update-rollback.sh must run as root." >&2
  exit 77
fi

release_id="${1:-}"
if [[ ! "$release_id" =~ ^[A-Za-z0-9._-]{1,128}$ ]]; then
  echo "A valid production update release ID is required." >&2
  exit 64
fi

lock_path=/run/lock/timing-prod-deploy.lock
mutation_lock_path=/run/lock/timing-prod-mutation.lock
lock_token="${TIMING_LOCK_TOKEN:-update-rollback-$release_id-$$}"
watchdog_mode="${TIMING_WATCHDOG:-false}"
inherited_mutation_lock="${TIMING_MUTATION_LOCK_INHERITED:-false}"
transition_marker=/etc/timing/prod-update-release
rollback_target_file=/etc/timing/prod-update-rollback-target
timer_unit_file=/etc/timing/prod-update-rollback-unit
maintenance_state_file=/etc/timing/prod-update-maintenance-state
old_day_file=/etc/timing/prod-update-old-day
policy_mode_file=/etc/timing/prod-update-policy-mode
policy_file=/etc/timing/prod-ticket-policy.env
public_ready_url="${TIMING_PROD_READY_URL:-https://prod.13.124.169.109.sslip.io/health/ready}"
boundary_wait_seconds="${TIMING_PROD_POLICY_BOUNDARY_WAIT_SECONDS:-90}"
caddy_state_root=/etc/timing/caddy
active_site_path_file="$caddy_state_root/active-site-path"
maintenance_template="$caddy_state_root/update-maintenance.caddy"
production_template="$caddy_state_root/production.caddy"

for command_name in caddy cat chmod cmp curl flock grep id install ln mkdir mktemp mv readlink rm rmdir seq sleep stat systemctl tr wc; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "A required production rollback command is unavailable: $command_name" >&2
    exit 69
  }
done

if [ "$watchdog_mode" != true ] && [ "$watchdog_mode" != false ]; then
  echo "TIMING_WATCHDOG must be true or false." >&2
  exit 64
fi
if [ "$inherited_mutation_lock" != true ] &&
   [ "$inherited_mutation_lock" != false ]; then
  echo "TIMING_MUTATION_LOCK_INHERITED must be true or false." >&2
  exit 64
fi
if [ "$watchdog_mode" = true ] &&
   [[ ! "$lock_token" =~ ^prod-watchdog\.[0-9a-f]{16}$ ]]; then
  echo "The watchdog lock token is invalid." >&2
  exit 64
fi
if [ "$watchdog_mode" = true ] &&
   [ "$inherited_mutation_lock" = true ]; then
  echo "A watchdog cannot inherit the forward mutation lock." >&2
  exit 64
fi
if [[ ! "$boundary_wait_seconds" =~ ^[0-9]+$ ]] ||
   [ "$boundary_wait_seconds" -lt 60 ] ||
   [ "$boundary_wait_seconds" -gt 180 ] ||
   [[ ! "$public_ready_url" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/[A-Za-z0-9._~/-]*$ ]]; then
  echo "Rollback boundary wait or public readiness configuration is invalid." >&2
  exit 64
fi
public_ready_authority="${public_ready_url#https://}"
public_ready_authority="${public_ready_authority%%/*}"
public_ready_host="${public_ready_authority%%:*}"
public_ready_port=443
if [ "$public_ready_authority" != "$public_ready_host" ]; then
  public_ready_port="${public_ready_authority##*:}"
fi
if [[ ! "$public_ready_host" =~ ^[A-Za-z0-9.-]+$ ]] ||
   [[ ! "$public_ready_port" =~ ^[0-9]+$ ]] ||
   [ "$public_ready_port" -lt 1 ] ||
   [ "$public_ready_port" -gt 65535 ]; then
  echo "Rollback public readiness authority is invalid." >&2
  exit 64
fi

if [ "$inherited_mutation_lock" = true ]; then
  if [ ! -e /proc/$$/fd/9 ] ||
     [ "$(readlink /proc/$$/fd/9)" != "$mutation_lock_path" ] ||
     ! flock -n 9; then
    echo "The inherited production mutation lock could not be proven." >&2
    exit 75
  fi
else
  exec 9>"$mutation_lock_path"
  if ! flock -n 9; then
    echo "Another production process owns the mutation lock." >&2
    exit 75
  fi
fi

if [ ! -r "$transition_marker" ] ||
   [ "$(cat "$transition_marker")" != "$release_id" ]; then
  echo "The requested release is not the in-flight production update." >&2
  exit 65
fi

install -d -m 0755 /run/lock
if [ "$watchdog_mode" = true ]; then
  if [ -L "$lock_path" ]; then
    echo "The deployment lock path is unsafe." >&2
    exit 75
  fi
  if [ ! -d "$lock_path" ]; then
    mkdir "$lock_path"
  fi
  watchdog_owner="$lock_path/.owner.watchdog.$$"
  printf '%s\n' "$lock_token" > "$watchdog_owner"
  chmod 0644 "$watchdog_owner"
  mv -Tf "$watchdog_owner" "$lock_path/owner"
elif [ -d "$lock_path" ]; then
  if [ ! -f "$lock_path/owner" ] ||
     [ "$(cat "$lock_path/owner")" != "$lock_token" ]; then
    echo "Another production operation holds the deployment lock." >&2
    exit 75
  fi
else
  if ! mkdir "$lock_path" 2>/dev/null; then
    echo "Another production operation acquired the deployment lock." >&2
    exit 75
  fi
  printf '%s\n' "$lock_token" > "$lock_path/owner"
fi

cleanup_lock() {
  local cleanup_exit_code=$?
  trap - EXIT
  if [ -f "$lock_path/owner" ] &&
     [ "$(cat "$lock_path/owner")" = "$lock_token" ]; then
    rm -f "$lock_path/owner" || true
    rmdir "$lock_path" || true
  fi
  exit "$cleanup_exit_code"
}
trap cleanup_lock EXIT

if [ ! -r "$active_site_path_file" ] ||
   [ ! -r "$maintenance_template" ] ||
   [ ! -r "$production_template" ]; then
  systemctl stop timing-server-prod.service >/dev/null 2>&1 || true
  echo "The production Caddy maintenance state is incomplete; backend stopped." >&2
  exit 65
fi

active_site="$(cat "$active_site_path_file")"
if [[ ! "$active_site" =~ ^/etc/caddy/conf\.d/[A-Za-z0-9._-]+\.caddy$ ]]; then
  systemctl stop timing-server-prod.service >/dev/null 2>&1 || true
  echo "The recorded production Caddy site path is unsafe; backend stopped." >&2
  exit 65
fi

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
  probe_maintenance_url "$public_ready_url" \
    --resolve "$public_ready_host:$public_ready_port:127.0.0.1" &&
    probe_maintenance_url "$public_ready_url"
}

write_maintenance_state() {
  local state="$1"
  printf '%s\n' "$state" > /etc/timing/.prod-update-maintenance-state.new
  chmod 0644 /etc/timing/.prod-update-maintenance-state.new
  mv -Tf /etc/timing/.prod-update-maintenance-state.new "$maintenance_state_file"
}

load_rollback_unit() {
  if [ ! -f "$timer_unit_file" ] ||
     [ -L "$timer_unit_file" ] ||
     [ ! -r "$timer_unit_file" ]; then
    return 1
  fi
  if ! rollback_unit="$(cat "$timer_unit_file")"; then
    return 1
  fi
  [[ "$rollback_unit" =~ ^timing-prod-update-rollback-[0-9a-f]{16}$ ]]
}

cleanup_transition_markers() {
  rm -f /etc/timing/staged-prod-update "$transition_marker" \
    "$rollback_target_file" "$timer_unit_file" "$maintenance_state_file" \
    "$old_day_file" "$policy_mode_file"
}

# Rollback always closes public traffic first, whether cutover left Caddy in
# production or maintenance state. If this cannot be proven, stop the backend
# so an unconfirmed service cannot remain reachable through a stale proxy.
if ! activate_caddy_template "$maintenance_template" maintenance ||
   ! verify_maintenance_gate; then
  systemctl stop timing-server-prod.service >/dev/null 2>&1 || true
  write_maintenance_state rollback-gate-unproven >/dev/null 2>&1 || true
  echo "Rollback could not prove the reviewed production 503 gate locally and through the production URL; backend stopped and markers retained." >&2
  exit 1
fi
write_maintenance_state rollback-gated

systemctl stop timing-server-prod.service >/dev/null 2>&1 || true
if [ "$(systemctl is-active timing-server-prod.service 2>/dev/null || true)" != inactive ]; then
  write_maintenance_state rollback-stop-failed >/dev/null 2>&1 || true
  echo "Rollback could not prove the production backend stopped; 503, watchdog, and markers were retained." >&2
  exit 1
fi
write_maintenance_state rollback-backend-stopped

if ! load_rollback_unit; then
  write_maintenance_state rollback-timer-untracked >/dev/null 2>&1 || true
  echo "The rollback timer marker is missing or unreadable; an untracked watchdog may remain, so 503, stopped backend, and markers were retained." >&2
  exit 1
fi

if [ ! -r "$rollback_target_file" ]; then
  systemctl stop timing-server-prod.service >/dev/null 2>&1 || true
  echo "The production update rollback target is missing; 503 remains active." >&2
  exit 65
fi
previous_target="$(cat "$rollback_target_file")"
if [[ ! "$previous_target" =~ ^releases/[A-Za-z0-9._-]{1,128}$ ]] ||
   [ ! -d "/opt/timing/$previous_target" ]; then
  systemctl stop timing-server-prod.service >/dev/null 2>&1 || true
  echo "The production update rollback target is unsafe or missing; 503 remains active." >&2
  exit 65
fi
previous_release_id="${previous_target#releases/}"
current_target="$(readlink /opt/timing/current-prod 2>/dev/null || true)"
if [ "$current_target" != "releases/$release_id" ] &&
   [ "$current_target" != "$previous_target" ]; then
  systemctl stop timing-server-prod.service >/dev/null 2>&1 || true
  echo "The current production target is outside the in-flight transition; 503 remains active." >&2
  exit 65
fi

if ! grep -Fqx 'EnvironmentFile=-/etc/timing/prod-ticket-policy.env' \
  /etc/systemd/system/timing-server-prod.service; then
  systemctl stop timing-server-prod.service >/dev/null 2>&1 || true
  echo "The production service does not load the persistent policy; 503 remains active." >&2
  exit 65
fi

rollback_failed=false

if [ ! -r "$policy_mode_file" ]; then
  echo "The production policy transition mode is missing; 503 remains active." >&2
  exit 65
fi
policy_mode="$(cat "$policy_mode_file")"
if [ "$policy_mode" != initial ] &&
   [ "$policy_mode" != initial-preserve-day ] &&
   [ "$policy_mode" != binary-only ]; then
  echo "The production policy transition mode is invalid; 503 remains active." >&2
  exit 65
fi

policy_committed=false
if [ -e "$policy_file" ]; then
  if [ ! -f "$policy_file" ] ||
     [ -L "$policy_file" ] ||
     [ "$(stat -c '%U:%G:%a' "$policy_file")" != "root:root:644" ] ||
     [ "$(wc -l < "$policy_file")" -ne 3 ] ||
     ! grep -Fqx 'PlayTickets__DailyBaseTickets="3"' "$policy_file" ||
     ! grep -Fqx 'PlayTickets__MaximumAdBonusTickets="2"' "$policy_file" ||
     ! grep -Fqx 'WebSocket__MaximumConnectionsPerUser="1"' "$policy_file"; then
    echo "The persistent 3+2 policy is malformed; 503 remains active." >&2
    exit 65
  fi
  policy_committed=true
fi

if [ "$policy_mode" = binary-only ] &&
   [ "$policy_committed" != true ]; then
  echo "A binary-only rollback lost its persistent policy; 503 remains active." >&2
  exit 65
fi

if [ "$policy_mode" = initial ] ||
   [ "$policy_mode" = initial-preserve-day ]; then
  if [ ! -r "$old_day_file" ]; then
    echo "The first-activation KST day marker is missing; 503 remains active." >&2
    exit 65
  fi
  old_day="$(cat "$old_day_file")"
  if [[ ! "$old_day" =~ ^[0-9]{8}$ ]]; then
    echo "The first-activation KST day marker is invalid; 503 remains active." >&2
    exit 65
  fi
fi

if [ "$policy_mode" = initial ]; then
  current_day="$(TZ=Asia/Seoul date +%Y%m%d)"
  if [ "$policy_committed" = true ] &&
     [ "$current_day" = "$old_day" ]; then
    write_maintenance_state rollback-boundary-wait
    boundary_crossed=false
    for _ in $(seq 1 $((boundary_wait_seconds * 4))); do
      if [ "$(TZ=Asia/Seoul date +%Y%m%d)" != "$old_day" ]; then
        boundary_crossed=true
        break
      fi
      sleep 0.25
    done
    if [ "$boundary_crossed" != true ]; then
      echo "Rollback did not observe the KST boundary; 503 and stopped backend retained." >&2
      exit 1
    fi
  elif [ "$policy_committed" != true ] &&
       [ "$current_day" != "$old_day" ]; then
    echo "KST day crossed before policy commit; automatic recovery is unsafe and 503 remains active." >&2
    exit 1
  fi
elif [ "$policy_mode" = initial-preserve-day ] &&
     [ "$policy_committed" != true ] &&
     [ "$(TZ=Asia/Seoul date +%Y%m%d)" != "$old_day" ]; then
  echo "The preserve-day KST day crossed before policy commit; 503 remains active." >&2
  exit 1
fi

# With a committed policy this is a binary-only rollback: 3/2/1 deliberately
# survives. Before commit, restoring the old binary without the optional policy
# file is safe. The planned `initial` path additionally enforces its KST boundary
# invariant above. The explicitly accepted `initial-preserve-day` path restores
# immediately because its forward transition deliberately preserves that day's
# existing Redis balances instead of waiting for a fresh day.
rm -f /opt/timing/.current-prod.update-rollback
ln -s "$previous_target" /opt/timing/.current-prod.update-rollback
mv -Tf /opt/timing/.current-prod.update-rollback /opt/timing/current-prod
systemctl reset-failed timing-server-prod.service >/dev/null 2>&1 || true
systemctl start timing-server-prod.service >/dev/null 2>&1 || rollback_failed=true

ready_body=""
for _ in $(seq 1 120); do
  ready_body="$(curl -fsS --max-time 2 http://127.0.0.1:5091/health/ready 2>/dev/null || true)"
  if printf '%s' "$ready_body" | grep -Fq "\"releaseId\":\"$previous_release_id\""; then
    break
  fi
  sleep 0.25
done
main_pid="$(systemctl show --property=MainPID --value timing-server-prod.service 2>/dev/null || true)"
process_environment=""
if [[ "$main_pid" =~ ^[1-9][0-9]*$ ]] &&
   [ -r "/proc/$main_pid/environ" ]; then
  process_environment="$(tr '\0' '\n' < "/proc/$main_pid/environ" || true)"
fi
if [ "$policy_committed" = true ]; then
  if ! printf '%s\n' "$process_environment" |
       grep -Fqx 'PlayTickets__DailyBaseTickets=3' ||
     ! printf '%s\n' "$process_environment" |
       grep -Fqx 'PlayTickets__MaximumAdBonusTickets=2' ||
     ! printf '%s\n' "$process_environment" |
       grep -Fqx 'WebSocket__MaximumConnectionsPerUser=1'; then
    echo "The rollback process did not inherit the persistent 3+2 policy." >&2
    rollback_failed=true
  fi
fi
if ! printf '%s' "$ready_body" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"ready"' ||
   ! printf '%s' "$ready_body" | grep -Fq "\"releaseId\":\"$previous_release_id\"" ||
   ! printf '%s' "$ready_body" | grep -Eq '"dependency"[[:space:]]*:[[:space:]]*"redis\+postgres\+mtls"'; then
  rollback_failed=true
fi

# The initial 1.1.6 rollback target predates these readiness properties.
# Missing all three is accepted only because /proc already proved the effective
# environment. Partial exposure or a mismatch is always a rollback failure.
if [ "$policy_committed" = true ]; then
  readiness_policy_field_count=0
  for field_name in dailyBaseTickets maximumAdBonusTickets maximumConnectionsPerUser; do
    if printf '%s' "$ready_body" |
       grep -Eq "\"$field_name\"[[:space:]]*:"; then
      readiness_policy_field_count=$((readiness_policy_field_count + 1))
    fi
  done
  if [ "$readiness_policy_field_count" -eq 3 ]; then
    if ! printf '%s' "$ready_body" | grep -Eq \
         '"dailyBaseTickets"[[:space:]]*:[[:space:]]*3[[:space:]]*[,}]' ||
       ! printf '%s' "$ready_body" | grep -Eq \
         '"maximumAdBonusTickets"[[:space:]]*:[[:space:]]*2[[:space:]]*[,}]' ||
       ! printf '%s' "$ready_body" | grep -Eq \
         '"maximumConnectionsPerUser"[[:space:]]*:[[:space:]]*1[[:space:]]*[,}]'; then
      rollback_failed=true
    fi
  elif [ "$readiness_policy_field_count" -ne 0 ]; then
    rollback_failed=true
  fi
fi

if [ "$rollback_failed" = true ]; then
  systemctl stop timing-server-prod.service >/dev/null 2>&1 || true
  activate_caddy_template "$maintenance_template" maintenance-retry >/dev/null 2>&1 || true
  write_maintenance_state rollback-failed >/dev/null 2>&1 || true
  echo "Previous binary did not become ready with 3/2/1; service stopped and 503 retained." >&2
  exit 1
fi

printf '%s\n' "$previous_release_id" > /etc/timing/.active-prod-release.rollback
chmod 0644 /etc/timing/.active-prod-release.rollback
mv -Tf /etc/timing/.active-prod-release.rollback /etc/timing/active-prod-release
write_maintenance_state rollback-ready

if ! activate_caddy_template "$production_template" production; then
  systemctl stop timing-server-prod.service >/dev/null 2>&1 || true
  activate_caddy_template "$maintenance_template" maintenance-retry >/dev/null 2>&1 || true
  write_maintenance_state rollback-reopen-failed >/dev/null 2>&1 || true
  echo "Rollback backend is ready, but production Caddy could not reopen; 503 retained." >&2
  exit 1
fi

public_body=""
for _ in $(seq 1 20); do
  public_body="$(curl -fsS --max-time 2 "$public_ready_url" 2>/dev/null || true)"
  if printf '%s' "$public_body" |
     grep -Fq "\"releaseId\":\"$previous_release_id\""; then
    break
  fi
  sleep 0.25
done
if ! printf '%s' "$public_body" | grep -Eq \
     '"status"[[:space:]]*:[[:space:]]*"ready"' ||
   ! printf '%s' "$public_body" |
     grep -Fq "\"releaseId\":\"$previous_release_id\"" ||
   ! printf '%s' "$public_body" | grep -Eq \
     '"dependency"[[:space:]]*:[[:space:]]*"redis\+postgres\+mtls"'; then
  systemctl stop timing-server-prod.service >/dev/null 2>&1 || true
  activate_caddy_template "$maintenance_template" maintenance-retry >/dev/null 2>&1 || true
  write_maintenance_state rollback-public-failed >/dev/null 2>&1 || true
  echo "Rollback public readiness failed; 503 and stopped backend retained." >&2
  exit 1
fi

systemctl stop "$rollback_unit.timer" >/dev/null 2>&1 || true
if [ "$watchdog_mode" != true ]; then
  # A watchdog invocation that lost the mutation-lock race may be queued for
  # Restart=on-failure. Cancel that service before deleting the transition
  # marker. The watchdog itself must exit normally instead of self-stopping.
  systemctl stop "$rollback_unit.service" >/dev/null 2>&1 || true
fi
rollback_timer_state="$(
  systemctl is-active "$rollback_unit.timer" 2>/dev/null || true
)"
rollback_service_state=inactive
if [ "$watchdog_mode" != true ]; then
  rollback_service_state="$(
    systemctl is-active "$rollback_unit.service" 2>/dev/null || true
  )"
fi
if [ "$rollback_timer_state" != inactive ] ||
   [ "$rollback_service_state" != inactive ]; then
  systemctl stop timing-server-prod.service >/dev/null 2>&1 || true
  activate_caddy_template "$maintenance_template" maintenance-retry >/dev/null 2>&1 || true
  write_maintenance_state rollback-watchdog-disarm-failed >/dev/null 2>&1 || true
  echo "Rollback watchdog could not be disarmed; 503 and markers retained." >&2
  exit 1
fi

cleanup_transition_markers
if [ "$policy_committed" = true ]; then
  echo "Production rollback completed on $previous_release_id with persistent 3/2/1."
elif [ "$policy_mode" = initial-preserve-day ]; then
  echo "Preserve-day production state restored on $previous_release_id before policy commit."
else
  echo "Pre-boundary production state restored on $previous_release_id before policy commit."
fi
