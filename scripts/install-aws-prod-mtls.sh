#!/usr/bin/env bash
set -euo pipefail

# This installs AWS application client mTLS, not the compatibility proxy TLS.
printf '%s\n' \
  'ERROR: AWS application mTLS installation is retired after the 2026-09-17 OCI migration.' \
  'Use src/server/deploy/oci/application-update.md and the current OCI secret paths.' \
  'No build or remote action was run. There is no environment-variable bypass.' >&2
exit 78

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
certificate_path="${TIMING_TOSS_MTLS_CERTIFICATE:-}"
private_key_path="${TIMING_TOSS_MTLS_PRIVATE_KEY:-}"
remote_host="${TIMING_AWS_HOST:-3.39.21.210}"
remote_user="${TIMING_AWS_USER:-ubuntu}"
ssh_key_file="${TIMING_AWS_KEY:-$repo_root/secrets/infrastructure/aws/timing-aws-ssh.pem}"

usage() {
  cat <<'USAGE'
Usage:
  install-aws-prod-mtls.sh --cert <client-cert.pem> --key <client-key.pem>

This command validates the pair locally and from the AWS host, installs it in a
versioned root-owned directory, and atomically updates the `current` symlink.
It deliberately does not start production or change Caddy routing.

Connection overrides:
  TIMING_AWS_HOST, TIMING_AWS_USER, TIMING_AWS_KEY
USAGE
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --cert)
      [ "$#" -ge 2 ] || { echo "--cert requires a path." >&2; exit 64; }
      certificate_path="$2"
      shift 2
      ;;
    --key)
      [ "$#" -ge 2 ] || { echo "--key requires a path." >&2; exit 64; }
      private_key_path="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 64
      ;;
  esac
done

if [ -z "$certificate_path" ] || [ -z "$private_key_path" ]; then
  usage >&2
  exit 64
fi
if [ ! -r "$ssh_key_file" ]; then
  echo "The AWS SSH key is not readable." >&2
  exit 66
fi
for command_name in install ssh tar; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Required command is missing: $command_name" >&2
    exit 69
  fi
done

verify_script="$repo_root/scripts/verify-apps-in-toss-mtls.sh"
"$verify_script" --cert "$certificate_path" --key "$private_key_path" --local-only

ssh_options=(
  -F /dev/null
  -i "$ssh_key_file"
  -o BatchMode=yes
  -o ConnectTimeout=10
  -o StrictHostKeyChecking=yes
  -o UserKnownHostsFile="$HOME/.ssh/known_hosts"
  -o LogLevel=ERROR
)
ssh_target="$remote_user@$remote_host"
local_stage="$(mktemp -d "${TMPDIR:-/tmp}/timing-mtls-upload.XXXXXX")"
remote_stage=""

cleanup() {
  rm -rf "$local_stage"
  if [[ "$remote_stage" =~ ^/tmp/timing-mtls\.[A-Za-z0-9]+$ ]]; then
    ssh "${ssh_options[@]}" "$ssh_target" "rm -rf -- '$remote_stage'" \
      >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

install -m 0600 "$certificate_path" "$local_stage/client-cert.pem"
install -m 0600 "$private_key_path" "$local_stage/client-key.pem"
install -m 0555 "$verify_script" "$local_stage/verify-apps-in-toss-mtls.sh"

remote_stage="$(ssh "${ssh_options[@]}" "$ssh_target" \
  'umask 077; mktemp -d /tmp/timing-mtls.XXXXXX')"
if [[ ! "$remote_stage" =~ ^/tmp/timing-mtls\.[A-Za-z0-9]+$ ]]; then
  echo "The AWS host returned an unexpected staging path." >&2
  exit 70
fi

COPYFILE_DISABLE=1 tar --no-xattrs -C "$local_stage" -cf - . |
  ssh "${ssh_options[@]}" "$ssh_target" "tar -C '$remote_stage' -xf -"

ssh "${ssh_options[@]}" "$ssh_target" \
  "REMOTE_STAGE='$remote_stage' bash -s" <<'REMOTE'
set -euo pipefail

secret_root=/etc/timing/secrets/apps-in-toss
next_link=""
cleanup_remote_stage() {
  if [[ "$next_link" == "$secret_root"/.current.* ]]; then
    sudo -n rm -f -- "$next_link" >/dev/null 2>&1 || true
  fi
  rm -rf -- "$REMOTE_STAGE" >/dev/null 2>&1 || true
}
trap cleanup_remote_stage EXIT

for command_name in awk chmod curl id install ln mv openssl sha256sum sudo systemctl; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Required AWS command is missing: $command_name" >&2
    exit 69
  fi
done
if ! id timing-prod >/dev/null 2>&1; then
  echo "The timing-prod service account does not exist." >&2
  exit 70
fi
require_production_stopped() {
  local active_state enabled_state
  active_state="$(systemctl is-active timing-server-prod.service 2>/dev/null || true)"
  enabled_state="$(systemctl is-enabled timing-server-prod.service 2>/dev/null || true)"
  if [ "$active_state" != inactive ] || [ "$enabled_state" != disabled ]; then
    echo "Production must be exactly inactive and disabled for initial certificate installation." >&2
    echo "Observed service state: active=$active_state enabled=$enabled_state" >&2
    exit 70
  fi
  if systemctl list-jobs --no-legend --no-pager |
    awk '$2 == "timing-server-prod.service" { found = 1 } END { exit(found ? 0 : 1) }'; then
    echo "A pending production systemd job prevents certificate installation." >&2
    exit 70
  fi
}

require_production_stopped

sudo -n install -d -m 0755 /run/lock
lock_path=/run/lock/timing-mtls-install.lock
if ! sudo -n mkdir "$lock_path" 2>/dev/null; then
  echo "Another mTLS installation is already running." >&2
  exit 75
fi
release_lock() {
  sudo -n rmdir "$lock_path" >/dev/null 2>&1 || true
  cleanup_remote_stage
}
trap release_lock EXIT

chmod 0711 "$REMOTE_STAGE"
chmod 0555 "$REMOTE_STAGE/verify-apps-in-toss-mtls.sh"
"$REMOTE_STAGE/verify-apps-in-toss-mtls.sh" \
  --cert "$REMOTE_STAGE/client-cert.pem" \
  --key "$REMOTE_STAGE/client-key.pem"

fingerprint="$(openssl x509 \
  -in "$REMOTE_STAGE/client-cert.pem" \
  -outform DER |
  sha256sum |
  awk '{print $1}')"
if [[ ! "$fingerprint" =~ ^[0-9a-f]{64}$ ]]; then
  echo "The certificate fingerprint could not be calculated." >&2
  exit 65
fi

version_directory="$secret_root/$fingerprint"
sudo -n install -d -o root -g root -m 0755 /etc/timing/secrets
# The host keeps /etc/timing non-listable to unprivileged accounts. Grant only
# directory traversal so the timing-prod account can reach its group-protected
# certificate directory; the secret files and their parent remain inaccessible
# to every other service account.
sudo -n chmod o+x /etc/timing
sudo -n install -d -o root -g timing-prod -m 0750 "$secret_root"
sudo -n install -d -o root -g timing-prod -m 0750 "$version_directory"
sudo -n install -o root -g timing-prod -m 0440 \
  "$REMOTE_STAGE/client-cert.pem" "$version_directory/client-cert.pem"
sudo -n install -o root -g timing-prod -m 0440 \
  "$REMOTE_STAGE/client-key.pem" "$version_directory/client-key.pem"

sudo -n -u timing-prod "$REMOTE_STAGE/verify-apps-in-toss-mtls.sh" \
  --cert "$version_directory/client-cert.pem" \
  --key "$version_directory/client-key.pem" \
  --local-only

require_production_stopped
next_link="$secret_root/.current.$fingerprint.$$"
sudo -n ln -s "$fingerprint" "$next_link"
sudo -n mv -Tf "$next_link" "$secret_root/current"

echo "AWS mTLS material installed and selected (fingerprint: $fingerprint)."
echo "This script did not start production or modify Caddy."
REMOTE
