#!/usr/bin/env bash
set -euo pipefail

# The scheduled report now belongs to OCI; an AWS copy could duplicate delivery.
printf '%s\n' \
  'ERROR: AWS daily-report deployment is retired after the 2026-09-17 OCI migration.' \
  'Use src/server/deploy/oci/report/README.md for the current isolated OCI report.' \
  'No build or remote action was run. There is no environment-variable bypass.' >&2
exit 78

script_directory="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repository_root="$(cd -- "$script_directory/.." && pwd)"
remote_host="${TIMING_AWS_HOST:-3.39.21.210}"
remote_user="${TIMING_AWS_USER:-ubuntu}"
key_file="${TIMING_AWS_KEY:-$repository_root/secrets/infrastructure/aws/timing-aws-ssh.pem}"
recipient="${TIMING_REPORT_RECIPIENT:-}"
sender="${TIMING_REPORT_FROM:-$recipient}"
smtp_username="${TIMING_REPORT_SMTP_USERNAME:-$sender}"
smtp_host="${TIMING_REPORT_SMTP_HOST:-smtp.gmail.com}"
smtp_port="${TIMING_REPORT_SMTP_PORT:-587}"
smtp_security="${TIMING_REPORT_SMTP_SECURITY:-starttls}"
smtp_password=''
enable=false

usage() {
  cat <<'USAGE'
Usage:
  deploy-aws-daily-report.sh --recipient EMAIL [--prepare-only]
  deploy-aws-daily-report.sh --recipient EMAIL --enable

Installs the privacy-safe report script and hardened systemd units. --enable
reads the SMTP password without echoing it from an interactive terminal (or
from one stdin line in a non-interactive job). It is transmitted over SSH stdin
and is never placed in a process argument or repository file.
USAGE
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --recipient) recipient="${2:-}"; shift 2 ;;
    --sender) sender="${2:-}"; shift 2 ;;
    --smtp-username) smtp_username="${2:-}"; shift 2 ;;
    --smtp-host) smtp_host="${2:-}"; shift 2 ;;
    --smtp-port) smtp_port="${2:-}"; shift 2 ;;
    --smtp-security) smtp_security="${2:-}"; shift 2 ;;
    --enable) enable=true; shift ;;
    --prepare-only) enable=false; shift ;;
    -h | --help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 64 ;;
  esac
done

if [ -z "$recipient" ]; then
  echo "--recipient is required." >&2
  exit 64
fi
if [ -z "$sender" ]; then
  sender="$recipient"
fi
if [ -z "$smtp_username" ]; then
  smtp_username="$sender"
fi
safe_email_pattern='^[A-Za-z0-9.!#$%&'\''*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+$'
safe_host_pattern='^[A-Za-z0-9][A-Za-z0-9.-]*[A-Za-z0-9]$'
if ! [[ "$recipient" =~ $safe_email_pattern ]] ||
   ! [[ "$sender" =~ $safe_email_pattern ]] ||
   ! [[ "$smtp_username" =~ $safe_email_pattern ]] ||
   ! [[ "$smtp_host" =~ $safe_host_pattern ]] ||
   ! [[ "$smtp_port" =~ ^[0-9]+$ ]]; then
  echo "A daily report deployment value is invalid." >&2
  exit 64
fi
case "$smtp_security" in
  starttls | tls) ;;
  *) echo "SMTP security must be starttls or tls." >&2; exit 64 ;;
esac
if [ "$enable" = true ]; then
  if [ -t 0 ]; then
    IFS= read -r -s -p "SMTP password: " smtp_password
    printf '\n' >&2
  else
    IFS= read -r smtp_password || true
  fi
  if [ -z "$smtp_password" ]; then
    echo "An SMTP password is required with --enable." >&2
    exit 65
  fi
fi
if [ ! -r "$key_file" ]; then
  echo "The AWS SSH key is not readable." >&2
  exit 66
fi
for command_name in scp ssh; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "Required command is missing: $command_name" >&2
    exit 69
  }
done

nonce="$(date -u +%Y%m%dT%H%M%SZ)-$$"
remote_root="/tmp/timing-daily-report-$nonce"

ssh_options=(
  -F /dev/null
  -i "$key_file"
  -o BatchMode=yes
  -o ConnectTimeout=10
  -o ServerAliveInterval=5
  -o ServerAliveCountMax=2
  -o StrictHostKeyChecking=yes
  -o UserKnownHostsFile="$HOME/.ssh/known_hosts"
  -o LogLevel=ERROR
)
ssh_target="$remote_user@$remote_host"

ssh "${ssh_options[@]}" "$ssh_target" "install -d -m 0700 '$remote_root'"
cleanup_remote() {
  ssh "${ssh_options[@]}" "$ssh_target" "rm -rf '$remote_root'" >/dev/null 2>&1 || true
}
trap cleanup_remote EXIT

scp "${ssh_options[@]}" \
  "$repository_root/scripts/timing_daily_report.py" \
  "$repository_root/deploy/aws/configure-daily-report.sh" \
  "$repository_root/deploy/aws/timing-daily-report.service" \
  "$repository_root/deploy/aws/timing-daily-report.timer" \
  "$ssh_target:$remote_root/"

ssh "${ssh_options[@]}" "$ssh_target" \
  "sudo -n /usr/bin/env -i PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin /bin/bash -s -- '$remote_root'" <<'REMOTE_INSTALL'
set -euo pipefail
remote_root="$1"
for file in \
  timing_daily_report.py \
  configure-daily-report.sh \
  timing-daily-report.service \
  timing-daily-report.timer; do
  test -f "$remote_root/$file"
done

if ! id timing-report >/dev/null 2>&1; then
  useradd \
    --system \
    --home-dir /var/lib/timing-daily-report \
    --shell /usr/sbin/nologin \
    --user-group \
    timing-report
fi
install -d -m 0755 -o root -g root /usr/local/lib/timing
install -d -m 0750 -o timing-report -g timing-report /var/lib/timing-daily-report
install -m 0755 -o root -g root \
  "$remote_root/timing_daily_report.py" \
  /usr/local/lib/timing/timing_daily_report.py
install -m 0755 -o root -g root \
  "$remote_root/configure-daily-report.sh" \
  /usr/local/sbin/timing-configure-daily-report
install -m 0644 -o root -g root \
  "$remote_root/timing-daily-report.service" \
  /etc/systemd/system/timing-daily-report.service
install -m 0644 -o root -g root \
  "$remote_root/timing-daily-report.timer" \
  /etc/systemd/system/timing-daily-report.timer
systemd-analyze verify \
  /etc/systemd/system/timing-daily-report.service \
  /etc/systemd/system/timing-daily-report.timer
systemctl daemon-reload
REMOTE_INSTALL

enabled_text=false
if [ "$enable" = true ]; then
  enabled_text=true
fi

configuration_exists=false
if ssh "${ssh_options[@]}" "$ssh_target" \
  "sudo -n test -f /etc/timing/daily-report.env &&
   sudo -n test -f /etc/timing/daily-report-credentials/redis-connection &&
   sudo -n test -f /etc/timing/daily-report-credentials/smtp-password"; then
  configuration_exists=true
fi

if [ "$enable" = true ] || [ "$configuration_exists" = false ]; then
  printf '%s\n' \
    "$recipient" \
    "$sender" \
    "$smtp_username" \
    "$smtp_host" \
    "$smtp_port" \
    "$smtp_security" \
    "$enabled_text" \
    "$smtp_password" |
    ssh "${ssh_options[@]}" "$ssh_target" \
      "sudo -n /usr/local/sbin/timing-configure-daily-report"
fi

if [ "$enable" = true ]; then
  ssh "${ssh_options[@]}" "$ssh_target" \
    "sudo -n systemctl enable --now timing-daily-report.timer"
  echo "Timing daily report timer is enabled."
elif [ "$configuration_exists" = false ]; then
  echo "Timing daily report is installed but disabled until SMTP credentials are configured."
else
  echo "Timing daily report code was updated; the existing configuration and timer state were preserved."
fi
