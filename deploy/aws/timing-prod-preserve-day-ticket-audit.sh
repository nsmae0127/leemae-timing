#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "timing-prod-preserve-day-ticket-audit.sh must run as root." >&2
  exit 77
fi

day_id="${1:-}"
environment_file="${TIMING_ENV_FILE:-/etc/timing/prod-secrets.env}"
ticket_key_prefix="${TIMING_TICKET_KEY_PREFIX:-timing:prod:tickets:v2}"

if [[ ! "$day_id" =~ ^[0-9]{8}$ ]] ||
   [ "$(TZ=Asia/Seoul date +%Y%m%d)" != "$day_id" ]; then
  echo "The preserve-day ticket audit requires the exact current KST day." >&2
  exit 64
fi
if [ "$ticket_key_prefix" != timing:prod:tickets:v2 ]; then
  echo "The production ticket key prefix is not the reviewed v2 namespace." >&2
  exit 64
fi
if [ ! -r "$environment_file" ]; then
  echo "The production secret environment file is not readable." >&2
  exit 66
fi
for command_name in awk cat date grep id redis-cli sort systemctl tr; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "A required preserve-day ticket audit command is unavailable: $command_name" >&2
    exit 69
  }
done

trim_whitespace() {
  trimmed_value="$1"
  trimmed_value="${trimmed_value#"${trimmed_value%%[![:space:]]*}"}"
  trimmed_value="${trimmed_value%"${trimmed_value##*[![:space:]]}"}"
}

# Read an EnvironmentFile assignment as data. Never source or eval production
# credentials because legal values may contain shell metacharacters.
read_environment_value() {
  local requested_key="$1"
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
      echo "The production secret file contains a duplicate Redis connection." >&2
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
          echo "The Redis connection assignment has malformed quotes." >&2
          return 65
        fi
        value="${value:1:${#value}-2}"
      fi
    fi

    environment_value="$value"
  done < "$environment_file"

  [ "$matches" -eq 1 ]
}

if ! read_environment_value ConnectionStrings__Redis ||
   [ -z "$environment_value" ]; then
  echo "The production Redis connection is missing." >&2
  exit 65
fi
redis_connection="$environment_value"
unset environment_value trimmed_value

redis_endpoint=''
redis_endpoint_count=0
redis_password=''
redis_user=''
redis_database=0
redis_ssl=false
IFS=',' read -r -a redis_parts <<< "$redis_connection"
unset redis_connection

for part in "${redis_parts[@]}"; do
  trim_whitespace "$part"
  part="$trimmed_value"
  if [[ "$part" != *=* ]]; then
    if [ -z "$part" ]; then
      continue
    fi
    redis_endpoint_count=$((redis_endpoint_count + 1))
    if [ "$redis_endpoint_count" -eq 1 ]; then
      # redis-cli follows cluster redirections, so one configured seed is
      # sufficient even when StackExchange.Redis lists several.
      redis_endpoint="$part"
    fi
    continue
  fi

  key="${part%%=*}"
  value="${part#*=}"
  trim_whitespace "$key"
  key="$trimmed_value"
  trim_whitespace "$value"
  value="$trimmed_value"
  case "${key,,}" in
    password) redis_password="$value" ;;
    user | username) redis_user="$value" ;;
    defaultdatabase | database) redis_database="$value" ;;
    ssl)
      case "${value,,}" in
        true | yes | 1) redis_ssl=true ;;
        false | no | 0) redis_ssl=false ;;
        *)
          echo "Redis ssl must be true or false." >&2
          exit 65
          ;;
      esac
      ;;
  esac
done
unset redis_parts part key value trimmed_value

if [ "$redis_endpoint_count" -ne 1 ]; then
  echo "The ticket audit requires the production single-endpoint Redis topology." >&2
  exit 65
fi
unset redis_endpoint_count
if [ -z "$redis_endpoint" ] || [ -z "$redis_password" ]; then
  echo "The Redis endpoint or password is missing." >&2
  exit 65
fi
if ! [[ "$redis_database" =~ ^[0-9]+$ ]]; then
  echo "The Redis database number is invalid." >&2
  exit 65
fi

redis_host=''
redis_port=6379
if [[ "$redis_endpoint" =~ ^\[([^]]+)\](:([0-9]+))?$ ]]; then
  redis_host="${BASH_REMATCH[1]}"
  if [ -n "${BASH_REMATCH[3]:-}" ]; then
    redis_port="${BASH_REMATCH[3]}"
  fi
elif [[ "$redis_endpoint" == *:* ]]; then
  redis_host="${redis_endpoint%:*}"
  redis_port="${redis_endpoint##*:}"
  if [[ "$redis_host" == *:* ]]; then
    echo "Redis IPv6 endpoints must use bracket notation." >&2
    exit 65
  fi
else
  redis_host="$redis_endpoint"
fi
unset redis_endpoint
if [ -z "$redis_host" ] || ! [[ "$redis_port" =~ ^[0-9]+$ ]] ||
   [ "$redis_port" -lt 1 ] || [ "$redis_port" -gt 65535 ]; then
  echo "The Redis endpoint or port is invalid." >&2
  exit 65
fi

export REDISCLI_AUTH="$redis_password"
unset redis_password
redis_cli=(
  redis-cli
  --no-auth-warning
  --raw
  -c
  -h "$redis_host"
  -p "$redis_port"
  -n "$redis_database"
  -t 3
)
if [ -n "$redis_user" ]; then
  redis_cli+=(--user "$redis_user")
fi
if [ "$redis_ssl" = true ]; then
  redis_cli+=(--tls)
fi
unset redis_host redis_port redis_database redis_user redis_ssl

cleanup() {
  local exit_code=$?
  unset REDISCLI_AUTH redis_cli
  exit "$exit_code"
}
trap cleanup EXIT

if [ "$(systemctl is-active timing-server-prod.service 2>/dev/null || true)" != inactive ] ||
   [ ! -r /etc/timing/prod-update-maintenance-state ] ||
   [ "$(cat /etc/timing/prod-update-maintenance-state)" != old-service-stopped ]; then
  echo "The production backend is not in the reviewed quiesced audit state." >&2
  exit 65
fi

if [ "$("${redis_cli[@]}" PING 2>/dev/null)" != PONG ]; then
  echo "The production Redis ticket audit could not prove connectivity." >&2
  exit 70
fi
cluster_info="$("${redis_cli[@]}" INFO cluster 2>/dev/null | tr -d '\r')" || {
  echo "The production Redis topology could not be verified." >&2
  exit 70
}
if ! printf '%s\n' "$cluster_info" | grep -Eq '^cluster_enabled:0$'; then
  echo "Preserve-day audit requires the reviewed standalone Redis topology." >&2
  exit 65
fi
redis_role="$(
  "${redis_cli[@]}" ROLE 2>/dev/null |
    tr -d '\r' |
    awk 'NR == 1 { print; exit }'
)" || {
  echo "The production Redis role could not be verified." >&2
  exit 70
}
if [ "$redis_role" != master ]; then
  echo "Preserve-day audit requires the authoritative Redis primary." >&2
  exit 65
fi
unset cluster_info redis_role

scan_result=()
scan_keys() {
  local pattern="$1"
  local output

  if ! output="$("${redis_cli[@]}" --scan --pattern "$pattern" 2>/dev/null)"; then
    echo "The production Redis key scan failed." >&2
    return 70
  fi
  scan_result=()
  if [ -n "$output" ]; then
    mapfile -t scan_result <<< "$output"
  fi
}

redis_get() {
  local key="$1"
  local value

  if ! value="$(printf '%s' "$key" | "${redis_cli[@]}" -x GET 2>/dev/null)"; then
    echo "The production Redis value read failed." >&2
    return 70
  fi
  printf '%s' "$value"
}

declare -A remaining_set=()
declare -A ranked_set=()
declare -A ad_count_set=()
declare -A ad_receipt_set=()
declare -A ticket_bases=()
declare -A balance_distribution=()

scan_keys "$ticket_key_prefix:*:$day_id:remaining"
for ticket_key in "${scan_result[@]}"; do
  [ -n "$ticket_key" ] || continue
  remaining_set["$ticket_key"]=1
  ticket_bases["${ticket_key%:remaining}"]=1
done

scan_keys "$ticket_key_prefix:*:$day_id:ranked-remaining"
for ticket_key in "${scan_result[@]}"; do
  [ -n "$ticket_key" ] || continue
  ranked_set["$ticket_key"]=1
  ticket_bases["${ticket_key%:ranked-remaining}"]=1
done

scan_keys "$ticket_key_prefix:*:$day_id:ad-count"
for ticket_key in "${scan_result[@]}"; do
  [ -n "$ticket_key" ] || continue
  ad_count_set["$ticket_key"]=1
done

scan_keys "$ticket_key_prefix:*:$day_id:ad-receipt:*"
for ticket_key in "${scan_result[@]}"; do
  [ -n "$ticket_key" ] || continue
  ad_receipt_set["$ticket_key"]=1
done
unset scan_result ticket_key

remaining_key_count="${#remaining_set[@]}"
ranked_key_count="${#ranked_set[@]}"
ad_count_key_count="${#ad_count_set[@]}"
ad_receipt_key_count="${#ad_receipt_set[@]}"
orphan_pair_count=0
mismatch_count=0
malformed_count=0

for ticket_base in "${!ticket_bases[@]}"; do
  remaining_key="$ticket_base:remaining"
  ranked_key="$ticket_base:ranked-remaining"
  if [ -z "${remaining_set[$remaining_key]+present}" ] ||
     [ -z "${ranked_set[$ranked_key]+present}" ]; then
    orphan_pair_count=$((orphan_pair_count + 1))
    continue
  fi
  remaining_value="$(redis_get "$remaining_key")"
  ranked_value="$(redis_get "$ranked_key")"
  if ! [[ "$remaining_value" =~ ^(0|[1-9][0-9]{0,9})$ ]] ||
     ! [[ "$ranked_value" =~ ^(0|[1-9][0-9]{0,9})$ ]] ||
     [ "$((10#$remaining_value))" -gt 2147483647 ] ||
     [ "$((10#$ranked_value))" -gt 2147483647 ]; then
    malformed_count=$((malformed_count + 1))
    continue
  fi
  if [ "$remaining_value" != "$ranked_value" ]; then
    mismatch_count=$((mismatch_count + 1))
    continue
  fi
  balance_distribution["$remaining_value"]=$((
    ${balance_distribution[$remaining_value]:-0} + 1
  ))
done

distribution="$(
  for balance in "${!balance_distribution[@]}"; do
    printf '%s:%s\n' "$balance" "${balance_distribution[$balance]}"
  done |
    LC_ALL=C sort -t: -k1,1n |
    awk '
      {
        if (output != "") output = output ","
        output = output $0
      }
      END { print output == "" ? "none" : output }
    '
)"

audit_status=pass
if [ "$remaining_key_count" -ne "$ranked_key_count" ] ||
   [ "$orphan_pair_count" -ne 0 ] ||
   [ "$mismatch_count" -ne 0 ] ||
   [ "$malformed_count" -ne 0 ] ||
   [ "$ad_count_key_count" -ne 0 ] ||
   [ "$ad_receipt_key_count" -ne 0 ] ||
   [ "$(TZ=Asia/Seoul date +%Y%m%d)" != "$day_id" ]; then
  audit_status=fail
fi

# These aggregates are intentionally the only audit output. Raw keys stay only
# in this root process's memory and are piped to redis-cli via stdin, never
# written to disk, printed, or exposed in a command-line argument.
printf 'preserve_day_ticket_audit=%s\n' "$audit_status"
printf 'day_id=%s\n' "$day_id"
printf 'remaining_key_count=%s\n' "$remaining_key_count"
printf 'ranked_remaining_key_count=%s\n' "$ranked_key_count"
printf 'orphan_pair_count=%s\n' "$orphan_pair_count"
printf 'remaining_ranked_mismatch_count=%s\n' "$mismatch_count"
printf 'malformed_value_count=%s\n' "$malformed_count"
printf 'remaining_distribution=%s\n' "$distribution"
printf 'ad_count_key_count=%s\n' "$ad_count_key_count"
printf 'ad_receipt_key_count=%s\n' "$ad_receipt_key_count"

if [ "$audit_status" != pass ]; then
  echo "The production ticket state is not eligible for preserve-day activation." >&2
  exit 65
fi
