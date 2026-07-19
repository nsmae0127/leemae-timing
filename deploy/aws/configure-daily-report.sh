#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: configure-daily-report.sh

Reads exactly eight lines from standard input: recipient, sender, SMTP
username, SMTP host, SMTP port, SMTP security, enabled, and SMTP password.
No configuration value is accepted as a command-line argument.
USAGE
}

if [ "$(id -u)" -ne 0 ]; then
  echo "Daily report configuration must run as root." >&2
  exit 77
fi

if [ "$#" -ne 0 ]; then
  usage >&2
  exit 64
fi

IFS= read -r recipient || true
IFS= read -r sender || true
IFS= read -r smtp_username || true
IFS= read -r smtp_host || true
IFS= read -r smtp_port || true
IFS= read -r smtp_security || true
IFS= read -r enabled || true
IFS= read -r smtp_password || true

email_pattern='^[A-Za-z0-9.!#$%&'\''*+/=?^_`{|}~-]+@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$'
host_pattern='^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$'
if ! [[ "$recipient" =~ $email_pattern ]] ||
   ! [[ "$sender" =~ $email_pattern ]] ||
   ! [[ "$smtp_username" =~ $email_pattern ]]; then
  echo "A daily report email address is invalid." >&2
  exit 64
fi
if ! [[ "$smtp_host" =~ $host_pattern ]] ||
   ! [[ "$smtp_port" =~ ^[0-9]+$ ]] ||
   [ "$smtp_port" -lt 1 ] ||
   [ "$smtp_port" -gt 65535 ]; then
  echo "The daily report SMTP endpoint is invalid." >&2
  exit 64
fi
case "$smtp_security" in
  starttls | tls) ;;
  *) echo "SMTP security must be starttls or tls." >&2; exit 64 ;;
esac
case "$enabled" in
  true | false) ;;
  *) echo "Enabled must be true or false." >&2; exit 64 ;;
esac

if [ "$enabled" = true ] && [ -z "$smtp_password" ]; then
  echo "An SMTP password is required when enabling the report." >&2
  exit 65
fi
if [[ "$smtp_password" == *$'\r'* ]] ||
   [[ "$smtp_password" == *$'\n'* ]] ||
   [ "${#smtp_password}" -gt 1024 ]; then
  echo "The SMTP password format is invalid." >&2
  exit 64
fi

escape_systemd_value() {
  local value="$1"
  value="${value//\\/\\\\}"
  value="${value//\"/\\\"}"
  printf '%s' "$value"
}

install -d -m 0755 -o root -g root /etc/timing
install -d -m 0700 -o root -g root /etc/timing/daily-report-credentials

trim_whitespace() {
  trimmed_value="$1"
  trimmed_value="${trimmed_value#"${trimmed_value%%[![:space:]]*}"}"
  trimmed_value="${trimmed_value%"${trimmed_value##*[![:space:]]}"}"
}

read_environment_value() {
  local requested_key="$1"
  local selected_file="$2"
  local line value first_character last_character
  local matches=0

  environment_value=''
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    trim_whitespace "$line"
    line="$trimmed_value"
    if [ -z "$line" ] || [[ "$line" == \#* ]] ||
       [[ "$line" != "$requested_key="* ]]; then
      continue
    fi
    matches=$((matches + 1))
    if [ "$matches" -gt 1 ]; then
      echo "The production secret file contains a duplicate data source." >&2
      return 65
    fi
    value="${line#*=}"
    trim_whitespace "$value"
    value="$trimmed_value"
    if [ -n "$value" ]; then
      first_character="${value:0:1}"
      last_character="${value: -1}"
      if [ "$first_character" = '"' ] || [ "$first_character" = "'" ] ||
         [ "$last_character" = '"' ] || [ "$last_character" = "'" ]; then
        if [ "${#value}" -lt 2 ] || [ "$first_character" != "$last_character" ]; then
          echo "A production data source value is malformed." >&2
          return 65
        fi
        value="${value:1:${#value}-2}"
      fi
    fi
    environment_value="$value"
  done < "$selected_file"
  [ "$matches" -eq 1 ]
}

production_secrets=/etc/timing/prod-secrets.env
if ! read_environment_value ConnectionStrings__Redis "$production_secrets" ||
   [ -z "$environment_value" ]; then
  echo "The production Redis connection is unavailable." >&2
  exit 65
fi
redis_connection="$environment_value"
if ! read_environment_value ConnectionStrings__Postgres "$production_secrets" ||
   [ -z "$environment_value" ]; then
  echo "The production Postgres connection is unavailable." >&2
  exit 65
fi
postgres_connection="$environment_value"
unset environment_value trimmed_value

write_credential() {
  local name="$1"
  local value="$2"
  local destination="/etc/timing/daily-report-credentials/$name"
  local temporary
  temporary="$(mktemp "/etc/timing/daily-report-credentials/.${name}.XXXXXX")"
  chmod 0600 "$temporary"
  printf '%s' "$value" > "$temporary"
  chown root:root "$temporary"
  chmod 0600 "$temporary"
  mv -f "$temporary" "$destination"
}

write_credential redis-connection "$redis_connection"
write_credential postgres-connection "$postgres_connection"
write_credential smtp-password "$smtp_password"
unset redis_connection postgres_connection smtp_password

temporary_file="$(mktemp /etc/timing/.daily-report.env.XXXXXX)"
trap 'rm -f "$temporary_file"' EXIT
chmod 0600 "$temporary_file"
{
  printf 'TIMING_REPORT_ENABLED="%s"\n' "$enabled"
  printf 'TIMING_REPORT_RECIPIENT="%s"\n' "$(escape_systemd_value "$recipient")"
  printf 'TIMING_REPORT_FROM="%s"\n' "$(escape_systemd_value "$sender")"
  printf 'TIMING_REPORT_SMTP_HOST="%s"\n' "$(escape_systemd_value "$smtp_host")"
  printf 'TIMING_REPORT_SMTP_PORT="%s"\n' "$smtp_port"
  printf 'TIMING_REPORT_SMTP_SECURITY="%s"\n' "$smtp_security"
  printf 'TIMING_REPORT_SMTP_USERNAME="%s"\n' "$(escape_systemd_value "$smtp_username")"
  printf 'TIMING_REPORT_STATE_DIR="/var/lib/timing-daily-report"\n'
  printf 'TIMING_REPORT_STAGE_DATA_PATH="/opt/timing/current-prod/app/data/stages.json"\n'
  printf 'TIMING_REPORT_READINESS_URL="http://127.0.0.1:5091/health/ready"\n'
} > "$temporary_file"
chown root:root "$temporary_file"
chmod 0600 "$temporary_file"
mv -f "$temporary_file" /etc/timing/daily-report.env
trap - EXIT
