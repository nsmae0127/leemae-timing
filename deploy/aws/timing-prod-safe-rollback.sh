#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "timing-prod-safe-rollback.sh must run as root." >&2
  exit 77
fi

release_id="${1:-}"
if [[ ! "$release_id" =~ ^[A-Za-z0-9._-]{1,128}$ ]]; then
  echo "A valid production release ID is required." >&2
  exit 64
fi

lock_path=/run/lock/timing-prod-deploy.lock
lock_token="${TIMING_LOCK_TOKEN:-rollback-$release_id-$$}"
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

caddy_state_root=/etc/timing/caddy
active_site_path_file="$caddy_state_root/active-site-path"
prelaunch_template="$caddy_state_root/prelaunch.caddy"
rollback_failed=false

current_target="$(readlink /opt/timing/current-prod 2>/dev/null || true)"
state_matches=false
for marker in staged-prod-release sandbox-prod-release active-prod-release; do
  marker_path="/etc/timing/$marker"
  if [ -r "$marker_path" ] && [ "$(cat "$marker_path")" = "$release_id" ]; then
    state_matches=true
  fi
done
if [ "$current_target" != "releases/$release_id" ] || [ "$state_matches" != true ]; then
  echo "The requested release does not match the current production state; refusing rollback." >&2
  exit 65
fi

if [ -r "$caddy_state_root/sandbox-rollback-unit" ]; then
  rollback_unit="$(cat "$caddy_state_root/sandbox-rollback-unit")"
  if [[ "$rollback_unit" =~ ^timing-prod-sandbox-rollback-[0-9a-f]{16}$ ]]; then
    systemctl stop "$rollback_unit.timer" >/dev/null 2>&1 || true
  fi
fi

if [ ! -r "$active_site_path_file" ] || [ ! -r "$prelaunch_template" ]; then
  echo "The production Caddy rollback state is incomplete." >&2
  rollback_failed=true
else
  active_site="$(cat "$active_site_path_file")"
  if [[ ! "$active_site" =~ ^/etc/caddy/conf\.d/[A-Za-z0-9._-]+\.caddy$ ]]; then
    echo "The recorded Caddy site path is invalid." >&2
    rollback_failed=true
  else
    next_site="${active_site}.rollback.$$"
    install -o root -g root -m 0644 "$prelaunch_template" "$next_site"
    mv -Tf "$next_site" "$active_site"
    if ! caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null; then
      echo "The prelaunch Caddy configuration did not validate." >&2
      rollback_failed=true
    elif ! systemctl reload caddy.service; then
      echo "Caddy could not reload the prelaunch configuration." >&2
      rollback_failed=true
    fi
  fi
fi

# Stop the backend even if the Caddy restore failed. This fails closed with a
# gateway error instead of leaving an unconfirmed authentication service live.
systemctl disable --now timing-server-prod.service >/dev/null 2>&1 || rollback_failed=true

previous_target=""
if [ -r /etc/timing/prod-rollback-target ]; then
  previous_target="$(cat /etc/timing/prod-rollback-target)"
fi
if [[ "$previous_target" =~ ^releases/[A-Za-z0-9._-]{1,128}$ ]] &&
   [ -d "/opt/timing/$previous_target" ]; then
  rm -f /opt/timing/.current-prod.rollback
  ln -s "$previous_target" /opt/timing/.current-prod.rollback
  mv -Tf /opt/timing/.current-prod.rollback /opt/timing/current-prod
else
  rm -f /opt/timing/current-prod
fi

for marker in staged-prod-release sandbox-prod-release active-prod-release; do
  marker_path="/etc/timing/$marker"
  if [ -r "$marker_path" ] && [ "$(cat "$marker_path")" = "$release_id" ]; then
    rm -f "$marker_path"
  fi
done
rm -f "$caddy_state_root/sandbox-rollback-unit"
rm -f /etc/timing/prod-rollback-target

if [ "$rollback_failed" = true ]; then
  echo "Production rollback was only partially successful; inspect Caddy immediately." >&2
  exit 1
fi

echo "Production returned to the prelaunch 503 state."
