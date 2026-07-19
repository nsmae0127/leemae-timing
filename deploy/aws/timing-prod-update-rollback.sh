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
lock_token="${TIMING_LOCK_TOKEN:-update-rollback-$release_id-$$}"
for command_name in chmod curl grep install ln mv readlink rm seq sleep systemctl; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "A required production rollback command is unavailable: $command_name" >&2
    exit 69
  }
done
if [ -d "$lock_path" ]; then
  if [ ! -f "$lock_path/owner" ] ||
     [ "$(cat "$lock_path/owner")" != "$lock_token" ]; then
    echo "Another production operation holds the deployment lock." >&2
    exit 75
  fi
else
  install -d -m 0755 /run/lock
  if ! mkdir "$lock_path" 2>/dev/null; then
    echo "Another production operation acquired the deployment lock." >&2
    exit 75
  fi
  printf '%s\n' "$lock_token" > "$lock_path/owner"
fi

cleanup_lock() {
  if [ -f "$lock_path/owner" ] &&
     [ "$(cat "$lock_path/owner")" = "$lock_token" ]; then
    rm -f "$lock_path/owner"
    rmdir "$lock_path"
  fi
}
trap cleanup_lock EXIT

transition_marker=/etc/timing/prod-update-release
rollback_target_file=/etc/timing/prod-update-rollback-target
timer_unit_file=/etc/timing/prod-update-rollback-unit

if [ ! -r "$transition_marker" ] ||
   [ "$(cat "$transition_marker")" != "$release_id" ] ||
   [ "$(readlink /opt/timing/current-prod 2>/dev/null || true)" != "releases/$release_id" ]; then
  echo "The requested release is not the in-flight production update." >&2
  exit 65
fi
if [ ! -r "$rollback_target_file" ]; then
  echo "The production update rollback target is missing." >&2
  exit 65
fi

previous_target="$(cat "$rollback_target_file")"
if [[ ! "$previous_target" =~ ^releases/[A-Za-z0-9._-]{1,128}$ ]] ||
   [ ! -d "/opt/timing/$previous_target" ]; then
  echo "The production update rollback target is unsafe or missing." >&2
  exit 65
fi
previous_release_id="${previous_target#releases/}"

if [ -r "$timer_unit_file" ]; then
  rollback_unit="$(cat "$timer_unit_file")"
  if [[ "$rollback_unit" =~ ^timing-prod-update-rollback-[0-9a-f]{16}$ ]]; then
    systemctl stop "$rollback_unit.timer" >/dev/null 2>&1 || true
  fi
fi

# Rollback is deliberately binary-only. Forward database/Redis changes must be
# expand/contract compatible; restoring live data snapshots here would discard
# legitimate writes accepted during the update window.
rollback_failed=false
systemctl stop timing-server-prod.service >/dev/null 2>&1 || rollback_failed=true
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
if ! printf '%s' "$ready_body" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"ready"' ||
   ! printf '%s' "$ready_body" | grep -Fq "\"releaseId\":\"$previous_release_id\"" ||
   ! printf '%s' "$ready_body" | grep -Eq '"dependency"[[:space:]]*:[[:space:]]*"redis\+postgres\+mtls"'; then
  rollback_failed=true
fi

if [ "$rollback_failed" = false ]; then
  printf '%s\n' "$previous_release_id" > /etc/timing/.active-prod-release.rollback
  chmod 0644 /etc/timing/.active-prod-release.rollback
  mv -Tf /etc/timing/.active-prod-release.rollback /etc/timing/active-prod-release
  rm -f /etc/timing/staged-prod-update "$transition_marker" \
    "$rollback_target_file" "$timer_unit_file"
  echo "Production binary rollback completed: $previous_release_id"
  exit 0
fi

echo "Production binary rollback did not return the previous release to readiness; inspect the service immediately." >&2
exit 1
