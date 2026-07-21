#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
remote_host="${TIMING_AWS_HOST:-13.124.169.109}"
remote_user="${TIMING_AWS_USER:-ubuntu}"
key_file="${TIMING_AWS_KEY:-$repo_root/secrets/infrastructure/aws/timing-aws-ssh.pem}"

usage() {
  cat <<'USAGE'
Usage:
  report-aws-game-metrics.sh [--day YYYYMMDD] [--environment prod|qa]

Print a read-only, aggregate game-metrics report from the Timing AWS host.

Options:
  --day YYYYMMDD            Korean calendar day to report.
                            Defaults to the current Asia/Seoul day.
  --environment prod|qa     Environment to inspect. Defaults to prod.
  -h, --help                Show this help.

Connection overrides:
  TIMING_AWS_HOST, TIMING_AWS_USER, TIMING_AWS_KEY

The report never sources or evaluates the remote EnvironmentFile, and it does
not print connection credentials, leaderboard members, or user identifiers.
USAGE
}

environment="prod"
day_id=""
environment_was_set=false
day_was_set=false

while [ "$#" -gt 0 ]; do
  case "$1" in
    --day)
      if [ "$day_was_set" = true ] || [ "$#" -lt 2 ]; then
        echo "--day must be provided exactly once with YYYYMMDD." >&2
        exit 64
      fi
      day_id="$2"
      day_was_set=true
      shift 2
      ;;
    --environment)
      if [ "$environment_was_set" = true ] || [ "$#" -lt 2 ]; then
        echo "--environment must be provided exactly once with prod or qa." >&2
        exit 64
      fi
      environment="$2"
      environment_was_set=true
      shift 2
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 64
      ;;
  esac
done

if [ -z "$day_id" ]; then
  day_id="$(TZ=Asia/Seoul date +%Y%m%d)"
fi

is_valid_day_id() {
  local candidate="$1"
  local year month day maximum_day

  [[ "$candidate" =~ ^[0-9]{8}$ ]] || return 1
  year=$((10#${candidate:0:4}))
  month=$((10#${candidate:4:2}))
  day=$((10#${candidate:6:2}))
  [ "$year" -ge 1 ] && [ "$month" -ge 1 ] && [ "$month" -le 12 ] || return 1

  case "$month" in
    1 | 3 | 5 | 7 | 8 | 10 | 12)
      maximum_day=31
      ;;
    4 | 6 | 9 | 11)
      maximum_day=30
      ;;
    2)
      maximum_day=28
      if { [ $((year % 4)) -eq 0 ] && [ $((year % 100)) -ne 0 ]; } ||
         [ $((year % 400)) -eq 0 ]; then
        maximum_day=29
      fi
      ;;
  esac

  [ "$day" -ge 1 ] && [ "$day" -le "$maximum_day" ]
}

if ! is_valid_day_id "$day_id"; then
  echo "--day must be a valid calendar date in YYYYMMDD format." >&2
  exit 64
fi

case "$environment" in
  prod | qa)
    ;;
  *)
    echo "--environment must be either prod or qa." >&2
    exit 64
    ;;
esac

if [ ! -r "$key_file" ]; then
  echo "The AWS SSH key is not readable." >&2
  exit 66
fi
if ! [[ "$remote_user" =~ ^[A-Za-z_][A-Za-z0-9._-]{0,63}$ ]] ||
   ! [[ "$remote_host" =~ ^[A-Za-z0-9.-]{1,253}$ ]]; then
  echo "The AWS SSH user or host override is invalid." >&2
  exit 64
fi
for command_name in date ssh; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "Required local command is missing: $command_name" >&2
    exit 69
  }
done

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

# Both arguments are constrained above to fixed words or eight ASCII digits.
# The remote shell starts with an empty environment, then root reads only the
# selected secret file as plain text inside the script below.
ssh "${ssh_options[@]}" "$ssh_target" \
  "sudo -n /usr/bin/env -i PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C TZ=Asia/Seoul /bin/bash -s -- '$environment' '$day_id'" <<'REMOTE_SCRIPT'
set -euo pipefail

environment="$1"
day_id="$2"

if [ "$(id -u)" -ne 0 ]; then
  echo "The remote metrics report must run as root." >&2
  exit 77
fi
if ! [[ "$day_id" =~ ^[0-9]{8}$ ]]; then
  echo "The remote day argument is invalid." >&2
  exit 64
fi

case "$environment" in
  prod)
    environment_file="/etc/timing/prod-secrets.env"
    configuration_file="/opt/timing/current-prod/prod.env"
    readiness_url="http://127.0.0.1:5091/health/ready"
    ;;
  qa)
    environment_file="/etc/timing/qa-secrets.env"
    configuration_file="/opt/timing/current-qa/qa.env"
    readiness_url="http://127.0.0.1:5092/health/ready"
    ;;
  *)
    echo "The remote environment argument is invalid." >&2
    exit 64
    ;;
esac

if [ ! -r "$environment_file" ]; then
  echo "The selected Timing secret environment file is not readable." >&2
  exit 66
fi
if [ ! -r "$configuration_file" ]; then
  echo "The selected active Timing configuration file is not readable." >&2
  exit 66
fi
for command_name in awk curl psql python3 redis-cli sed sort; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "Required remote command is missing: $command_name" >&2
    exit 69
  }
done

printf 'report=timing_game_metrics\n'
printf 'environment=%s\n' "$environment"
printf 'day_id=%s\n' "$day_id"

readiness_capture="$(
  curl --silent --show-error --max-time 5 \
    --write-out $'\n%{http_code}' \
    "$readiness_url" 2>/dev/null || true
)"
readiness_http_status="unavailable"
readiness_body=""
if [ -n "$readiness_capture" ] && [[ "$readiness_capture" == *$'\n'* ]]; then
  readiness_http_status="${readiness_capture##*$'\n'}"
  readiness_body="${readiness_capture%$'\n'*}"
fi
unset readiness_capture

readiness_fields="$(
  READINESS_JSON="$readiness_body" python3 - <<'PYTHON' || true
import json
import os
import re

def safe_text(value, pattern, fallback):
    if not isinstance(value, str) or re.fullmatch(pattern, value) is None:
        return fallback
    return value

try:
    payload = json.loads(os.environ.get("READINESS_JSON", ""))
except (TypeError, ValueError):
    payload = {}

status = safe_text(payload.get("status"), r"[A-Za-z]+", "unavailable")
release_id = safe_text(
    payload.get("releaseId"),
    r"[A-Za-z0-9._-]{1,128}",
    "unavailable",
)
dependency = safe_text(
    payload.get("dependency"),
    r"[a-z+]{1,64}",
    "unavailable",
)
share_reward = payload.get("shareRewardEnabled")
if isinstance(share_reward, bool):
    share_reward_text = str(share_reward).lower()
else:
    share_reward_text = "unavailable"

ad_reward = payload.get("adRewardEnabled")
if isinstance(ad_reward, bool):
    ad_reward_text = str(ad_reward).lower()
else:
    ad_reward_text = "unavailable"

print(status, release_id, dependency, share_reward_text, ad_reward_text, sep="\t")
PYTHON
)"
IFS=$'\t' read -r readiness_status release_id readiness_dependency share_reward_enabled ad_reward_enabled \
  <<< "${readiness_fields:-unavailable	unavailable	unavailable	unavailable	unavailable}"
unset readiness_body readiness_fields

printf 'readiness_http_status=%s\n' "$readiness_http_status"
printf 'readiness_status=%s\n' "${readiness_status:-unavailable}"
printf 'release_id=%s\n' "${release_id:-unavailable}"
printf 'readiness_dependency=%s\n' "${readiness_dependency:-unavailable}"
printf 'share_reward_enabled=%s\n' "${share_reward_enabled:-unavailable}"
printf 'ad_reward_enabled=%s\n' "${ad_reward_enabled:-unavailable}"

trim_whitespace() {
  trimmed_value="$1"
  trimmed_value="${trimmed_value#"${trimmed_value%%[![:space:]]*}"}"
  trimmed_value="${trimmed_value%"${trimmed_value##*[![:space:]]}"}"
}

# Parse an exact, single-line systemd EnvironmentFile assignment as data.
# Never source or eval it: secret values may contain shell metacharacters.
read_environment_value() {
  local requested_key="$1"
  local selected_file="${2:-$environment_file}"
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
      echo "The selected environment file contains a duplicate $requested_key." >&2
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
          echo "A quoted $requested_key value is malformed." >&2
          return 65
        fi
        value="${value:1:${#value}-2}"
      fi
    fi

    environment_value="$value"
  done < "$selected_file"

  [ "$matches" -eq 1 ]
}

if ! read_environment_value ConnectionStrings__Redis ||
   [ -z "$environment_value" ]; then
  echo "The Redis connection string is missing from the selected secret file." >&2
  exit 65
fi
redis_connection="$environment_value"

if ! read_environment_value ConnectionStrings__Postgres ||
   [ -z "$environment_value" ]; then
  echo "The Postgres connection string is missing from the selected secret file." >&2
  exit 65
fi
postgres_connection="$environment_value"

# Resolve key prefixes from the selected service EnvironmentFile so the report
# follows the active deployment configuration. A fixed environment-specific
# fallback is used only when an older EnvironmentFile omits the setting.
resolve_key_prefix() {
  local requested_key="$1"
  local fallback="$2"
  local read_status

  configured_prefix=''
  if read_environment_value "$requested_key" "$configuration_file"; then
    configured_prefix="$environment_value"
  else
    read_status=$?
    if [ "$read_status" -ne 1 ]; then
      return "$read_status"
    fi
    configured_prefix="$fallback"
  fi

  if ! [[ "$configured_prefix" =~ ^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$ ]]; then
    echo "The $requested_key value contains unsupported characters." >&2
    return 65
  fi
}

if resolve_key_prefix GameAnalytics__KeyPrefix \
  "timing:${environment}:analytics:v1"; then
  analytics_prefix="$configured_prefix"
else
  prefix_status=$?
  exit "$prefix_status"
fi

if resolve_key_prefix Leaderboard__KeyPrefix \
  "timing:${environment}:leaderboard:v2"; then
  leaderboard_prefix="$configured_prefix"
else
  prefix_status=$?
  exit "$prefix_status"
fi

if resolve_key_prefix PointLedger__KeyPrefix \
  "timing:${environment}:point-ledger:v1"; then
  ledger_namespace="$configured_prefix"
else
  prefix_status=$?
  exit "$prefix_status"
fi

unset configured_prefix prefix_status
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
      # StackExchange.Redis accepts multiple seed endpoints. redis-cli only
      # needs one seed when cluster redirect following is enabled below.
      redis_endpoint="$part"
    fi
    continue
  fi

  key="${part%%=*}"
  value="${part#*=}"
  trim_whitespace "$key"
  key="${trimmed_value,,}"
  trim_whitespace "$value"
  value="$trimmed_value"
  case "$key" in
    password) redis_password="$value" ;;
    user | username) redis_user="$value" ;;
    defaultdatabase | database) redis_database="$value" ;;
    ssl)
      case "${value,,}" in
        true | yes | 1) redis_ssl=true ;;
        false | no | 0) redis_ssl=false ;;
        *)
          echo "The Redis ssl option is invalid." >&2
          exit 65
          ;;
      esac
      ;;
  esac
done
unset redis_parts part key value trimmed_value redis_endpoint_count

if [ -z "$redis_endpoint" ] || [ -z "$redis_password" ] ||
   ! [[ "$redis_database" =~ ^[0-9]+$ ]]; then
  echo "The Redis connection string is incomplete." >&2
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
    echo "A Redis IPv6 endpoint must use bracket notation." >&2
    exit 65
  fi
else
  redis_host="$redis_endpoint"
fi
unset redis_endpoint

if [ -z "$redis_host" ] || ! [[ "$redis_port" =~ ^[0-9]+$ ]] ||
   [ "$redis_port" -lt 1 ] || [ "$redis_port" -gt 65535 ]; then
  echo "The Redis endpoint is invalid." >&2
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

redis_status="unavailable"
if redis_ping="$("${redis_cli[@]}" PING 2>/dev/null)" &&
   [ "$redis_ping" = "PONG" ]; then
  redis_status="available"
fi
unset redis_ping
printf 'redis_status=%s\n' "$redis_status"

counter_key="${analytics_prefix}:{${day_id}}:counters"
active_users_key="${analytics_prefix}:{${day_id}}:active-users"
round_users_key="${analytics_prefix}:{${day_id}}:round-users"
leaderboard_key="${leaderboard_prefix}:{daily:${day_id}}:scores"

redis_command_failed=false

redis_exists() {
  local result
  if ! result="$("${redis_cli[@]}" EXISTS "$1" 2>/dev/null)"; then
    redis_command_failed=true
    return 1
  fi
  case "$result" in
    1) return 0 ;;
    0) return 1 ;;
    *)
      redis_command_failed=true
      return 1
      ;;
  esac
}

redis_has_type() {
  local result
  if ! result="$("${redis_cli[@]}" TYPE "$1" 2>/dev/null)"; then
    redis_command_failed=true
    return 1
  fi
  [ "$result" = "$2" ]
}

counter_exists=false
active_users_exists=false
round_users_exists=false
if [ "$redis_status" = "available" ]; then
  redis_exists "$counter_key" && counter_exists=true
  redis_exists "$active_users_key" && active_users_exists=true
  redis_exists "$round_users_key" && round_users_exists=true
fi

counter_type_valid=false
active_users_type_valid=false
round_users_type_valid=false
analytics_schema_version=''
if [ "$counter_exists" = true ] &&
   redis_has_type "$counter_key" hash; then
  counter_type_valid=true
  if ! analytics_schema_version="$(
    "${redis_cli[@]}" HGET "$counter_key" analytics.schema_version 2>/dev/null
  )"; then
    redis_command_failed=true
    analytics_schema_version=''
  fi
fi
if [ "$active_users_exists" = true ] &&
   redis_has_type "$active_users_key" string; then
  active_users_type_valid=true
fi
if [ "$round_users_exists" = true ] &&
   redis_has_type "$round_users_key" string; then
  round_users_type_valid=true
fi

if [ "$redis_status" != "available" ]; then
  analytics_status="unavailable"
elif [ "$analytics_schema_version" = "1" ] ||
     [ "$analytics_schema_version" = "2" ]; then
  # A schema marker makes the counters hash the authoritative presence
  # record. HyperLogLogs are created lazily, so a missing daily HLL is zero.
  if { [ "$active_users_exists" = true ] &&
       [ "$active_users_type_valid" = false ]; } ||
     { [ "$round_users_exists" = true ] &&
       [ "$round_users_type_valid" = false ]; }; then
    analytics_status="partial"
  else
    analytics_status="available"
  fi
elif [ "$counter_exists" = false ] &&
     [ "$active_users_exists" = false ] &&
     [ "$round_users_exists" = false ]; then
  analytics_status="analytics_not_available"
else
  analytics_status="partial"
fi
daily_active_users="analytics_not_available"
if [ "$active_users_exists" = true ] &&
   [ "$active_users_type_valid" = true ]; then
  if candidate="$("${redis_cli[@]}" PFCOUNT "$active_users_key" 2>/dev/null)" &&
     [[ "$candidate" =~ ^[0-9]+$ ]]; then
    daily_active_users="$candidate"
  else
    redis_command_failed=true
  fi
elif { [ "$analytics_schema_version" = "1" ] ||
       [ "$analytics_schema_version" = "2" ]; } &&
     [ "$active_users_exists" = false ]; then
  daily_active_users=0
fi

daily_round_users="analytics_not_available"
if [ "$round_users_exists" = true ] &&
   [ "$round_users_type_valid" = true ]; then
  if candidate="$("${redis_cli[@]}" PFCOUNT "$round_users_key" 2>/dev/null)" &&
     [[ "$candidate" =~ ^[0-9]+$ ]]; then
    daily_round_users="$candidate"
  else
    redis_command_failed=true
  fi
elif { [ "$analytics_schema_version" = "1" ] ||
       [ "$analytics_schema_version" = "2" ]; } &&
     [ "$round_users_exists" = false ]; then
  daily_round_users=0
fi

unset candidate

declare -A counter_values=()
counter_output=()
ignored_counter_fields=0
if [ "$counter_exists" = true ] &&
   [ "$counter_type_valid" = true ]; then
  if raw_counter_output="$(
    "${redis_cli[@]}" HGETALL "$counter_key" 2>/dev/null
  )"; then
    mapfile -t raw_counter_entries <<< "$raw_counter_output"
    if [ $(( ${#raw_counter_entries[@]} % 2 )) -ne 0 ]; then
      ignored_counter_fields=$((ignored_counter_fields + 1))
    else
      for ((index = 0; index < ${#raw_counter_entries[@]}; index += 2)); do
        field="${raw_counter_entries[index]}"
        value="${raw_counter_entries[index + 1]}"
        if [[ "$field" =~ ^[a-z0-9._-]{1,96}$ ]] &&
           [[ "$value" =~ ^-?[0-9]+([.][0-9]+)?$ ]]; then
          counter_values["$field"]="$value"
          counter_output+=("analytics_counter.${field}=${value}")
        else
          ignored_counter_fields=$((ignored_counter_fields + 1))
        fi
      done
    fi
    unset raw_counter_entries raw_counter_output field value index
  else
    redis_command_failed=true
  fi
fi

if [ "$analytics_status" = "unavailable" ] ||
   [ "$redis_command_failed" = true ]; then
  analytics_status="unavailable"
  daily_active_users="unavailable"
  daily_round_users="unavailable"
  counter_values=()
  counter_output=()
fi
printf 'analytics_status=%s\n' "$analytics_status"
printf 'analytics_daily_active_users=%s\n' "$daily_active_users"
printf 'analytics_daily_round_users=%s\n' "$daily_round_users"

if [ "${#counter_output[@]}" -gt 0 ]; then
  printf '%s\n' "${counter_output[@]}" | LC_ALL=C sort
fi
printf 'analytics_counter_fields_ignored=%s\n' "$ignored_counter_fields"

starts="${counter_values[round.started.total]:-}"
completed="${counter_values[round.completed.total]:-}"
starts_minus_completed="analytics_not_available"
if [[ "$starts" =~ ^[0-9]+$ ]] && [[ "$completed" =~ ^[0-9]+$ ]]; then
  starts_minus_completed="$(
    awk -v starts="$starts" -v completed="$completed" \
      'BEGIN { printf "%.0f", starts - completed }'
  )"
fi
printf 'analytics_starts_minus_completed=%s\n' "$starts_minus_completed"

score_sum="${counter_values[round.score.sum_ms]:-}"
score_count="${counter_values[round.score.count]:-}"
score_average="analytics_not_available"
if [[ "$score_sum" =~ ^[0-9]+([.][0-9]+)?$ ]] &&
   [[ "$score_count" =~ ^[0-9]+$ ]] &&
   [ "$score_count" -gt 0 ]; then
  score_average="$(
    awk -v sum="$score_sum" -v count="$score_count" \
      'BEGIN { printf "%.3f", sum / count }'
  )"
fi
printf 'analytics_round_score_average_ms=%s\n' "$score_average"

rtt_sum="${counter_values[round.rtt.sum_ms]:-}"
rtt_count="${counter_values[round.rtt.count]:-}"
rtt_average="analytics_not_available"
if [[ "$rtt_sum" =~ ^[0-9]+([.][0-9]+)?$ ]] &&
   [[ "$rtt_count" =~ ^[0-9]+$ ]] &&
   [ "$rtt_count" -gt 0 ]; then
  rtt_average="$(
    awk -v sum="$rtt_sum" -v count="$rtt_count" \
      'BEGIN { printf "%.3f", sum / count }'
  )"
fi
printf 'analytics_round_rtt_average_ms=%s\n' "$rtt_average"
unset counter_values counter_output starts completed starts_minus_completed
unset score_sum score_count score_average rtt_sum rtt_count rtt_average

leaderboard_status="unavailable"
leaderboard_participants="unavailable"
leaderboard_best_score="unavailable"
redis_command_failed=false
if [ "$redis_status" = "available" ]; then
  if redis_exists "$leaderboard_key"; then
    if redis_has_type "$leaderboard_key" zset; then
      if leaderboard_participants="$(
        "${redis_cli[@]}" ZCARD "$leaderboard_key" 2>/dev/null
      )" && [[ "$leaderboard_participants" =~ ^[0-9]+$ ]]; then
        leaderboard_status="available"
        if [ "$leaderboard_participants" -eq 0 ]; then
          leaderboard_best_score="not_available"
        else
          # The first line is the private leaderboard member. Keep it internal
          # and select only the score on the second line for report output.
          if leaderboard_first="$(
            "${redis_cli[@]}" ZRANGE "$leaderboard_key" 0 0 WITHSCORES 2>/dev/null
          )"; then
            leaderboard_best_score="$(printf '%s\n' "$leaderboard_first" | sed -n '2p')"
          else
            redis_command_failed=true
          fi
          unset leaderboard_first
          if ! [[ "$leaderboard_best_score" =~ ^[0-9]+([.][0-9]+)?$ ]]; then
            leaderboard_best_score="unavailable"
          fi
        fi
      else
        redis_command_failed=true
      fi
    elif [ "$redis_command_failed" = false ]; then
      leaderboard_status="invalid_type"
    fi
  elif [ "$redis_command_failed" = false ]; then
    leaderboard_status="empty"
    leaderboard_participants=0
    leaderboard_best_score="not_available"
  fi
fi
if [ "$redis_command_failed" = true ]; then
  leaderboard_status="unavailable"
  leaderboard_participants="unavailable"
  leaderboard_best_score="unavailable"
fi
printf 'daily_leaderboard_status=%s\n' "$leaderboard_status"
printf 'daily_leaderboard_participants=%s\n' "$leaderboard_participants"
printf 'daily_leaderboard_best_score_ms=%s\n' "$leaderboard_best_score"

unset REDISCLI_AUTH redis_cli
unset analytics_prefix counter_key active_users_key round_users_key
unset leaderboard_key leaderboard_prefix

IFS=';' read -r -a postgres_parts <<< "$postgres_connection"
unset postgres_connection

for part in "${postgres_parts[@]}"; do
  key="${part%%=*}"
  value="${part#*=}"
  trim_whitespace "$key"
  key="${trimmed_value,,}"
  trim_whitespace "$value"
  value="$trimmed_value"
  case "$key" in
    host) export PGHOST="$value" ;;
    port) export PGPORT="$value" ;;
    database) export PGDATABASE="$value" ;;
    username | user | user\ id | userid) export PGUSER="$value" ;;
    password) export PGPASSWORD="$value" ;;
    ssl\ mode)
      case "${value,,}" in
        verifyfull) export PGSSLMODE=verify-full ;;
        verifyca) export PGSSLMODE=verify-ca ;;
        *) export PGSSLMODE="${value,,}" ;;
      esac
      ;;
    root\ certificate) export PGSSLROOTCERT="$value" ;;
  esac
done
unset postgres_parts part key value trimmed_value

for required_variable in PGHOST PGDATABASE PGUSER PGPASSWORD; do
  if [ -z "${!required_variable:-}" ]; then
    echo "The Postgres connection string is incomplete." >&2
    exit 65
  fi
done
if [ -n "${PGPORT:-}" ] &&
   { ! [[ "$PGPORT" =~ ^[0-9]+$ ]] ||
     [ "$PGPORT" -lt 1 ] || [ "$PGPORT" -gt 65535 ]; }; then
  echo "The Postgres port is invalid." >&2
  exit 65
fi

export PGCONNECT_TIMEOUT=5
export PGAPPNAME=timing-game-metrics-report
export PGOPTIONS="-c default_transaction_read_only=on -c statement_timeout=5000"

postgres_status="unavailable"
point_award_entries="unavailable"
point_award_users="unavailable"
point_award_total_points="unavailable"
point_award_best_rank="unavailable"
point_award_worst_rank="unavailable"

if point_aggregate="$(
  psql \
    --no-psqlrc \
    --set ON_ERROR_STOP=1 \
    --set "day_id=$day_id" \
    --set "ledger_namespace=$ledger_namespace" \
    --tuples-only \
    --no-align \
    --field-separator='|' \
    2>/dev/null <<'SQL'
SELECT
    COUNT(*)::bigint,
    COUNT(DISTINCT user_id)::bigint,
    COALESCE(SUM(points), 0)::bigint,
    COALESCE(MIN(rank), 0)::integer,
    COALESCE(MAX(rank), 0)::integer
FROM point_ledger_entries
WHERE ledger_namespace = :'ledger_namespace'
  AND day_id = :'day_id';
SQL
)"; then
  point_aggregate="${point_aggregate//$'\r'/}"
  if [[ "$point_aggregate" =~ ^([0-9]+)\|([0-9]+)\|([0-9]+)\|([0-9]+)\|([0-9]+)$ ]]; then
    postgres_status="available"
    point_award_entries="${BASH_REMATCH[1]}"
    point_award_users="${BASH_REMATCH[2]}"
    point_award_total_points="${BASH_REMATCH[3]}"
    point_award_best_rank="${BASH_REMATCH[4]}"
    point_award_worst_rank="${BASH_REMATCH[5]}"
  fi
fi
unset point_aggregate

printf 'postgres_status=%s\n' "$postgres_status"
printf 'point_award_entries=%s\n' "$point_award_entries"
printf 'point_award_users=%s\n' "$point_award_users"
printf 'point_award_total_points=%s\n' "$point_award_total_points"
printf 'point_award_best_rank=%s\n' "$point_award_best_rank"
printf 'point_award_worst_rank=%s\n' "$point_award_worst_rank"

unset PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD
unset PGSSLMODE PGSSLROOTCERT PGCONNECT_TIMEOUT PGAPPNAME PGOPTIONS
unset ledger_namespace
printf 'report_completed=true\n'
REMOTE_SCRIPT
