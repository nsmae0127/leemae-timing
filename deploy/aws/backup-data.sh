#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "backup-data.sh must run as root." >&2
  exit 77
fi

environment_file="${TIMING_ENV_FILE:-/etc/timing/qa-secrets.env}"
backup_directory="${TIMING_BACKUP_DIR:-/var/backups/timing}"
backup_id="${TIMING_BACKUP_ID:-$(date -u +%Y%m%dT%H%M%SZ)}"
backup_retention="${TIMING_BACKUP_RETENTION:-10}"

if [[ ! "$backup_id" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]; then
  echo "TIMING_BACKUP_ID must use UTC YYYYMMDDTHHMMSSZ format." >&2
  exit 64
fi
if [[ ! "$backup_retention" =~ ^[0-9]+$ ]] ||
   [ "$backup_retention" -lt 2 ] ||
   [ "$backup_retention" -gt 100 ]; then
  echo "TIMING_BACKUP_RETENTION must be between 2 and 100." >&2
  exit 64
fi

install -d -m 0755 /run/lock
exec 9>/run/lock/timing-backup.lock
if ! flock -n 9; then
  echo "Another Timing backup is already running." >&2
  exit 75
fi

if [ ! -r "$environment_file" ]; then
  echo "Timing secret environment file is not readable: $environment_file" >&2
  exit 66
fi

install -d -m 0700 -o root -g root "$backup_directory"

trim_whitespace() {
  trimmed_value="$1"
  trimmed_value="${trimmed_value#"${trimmed_value%%[![:space:]]*}"}"
  trimmed_value="${trimmed_value%"${trimmed_value##*[![:space:]]}"}"
}

# Read an exact, single-line systemd EnvironmentFile assignment as data. In
# particular, never source or eval this file: credentials can legally contain
# shell metacharacters such as $, backticks, or command-substitution syntax.
read_environment_value() {
  local requested_key="$1"
  local line value first_character last_character
  local found=false

  environment_value=''
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    trim_whitespace "$line"
    line="$trimmed_value"
    if [ -z "$line" ] || [[ "$line" == \#* ]]; then
      continue
    fi
    if [[ "$line" != "$requested_key="* ]]; then
      continue
    fi

    value="${line#*=}"
    trim_whitespace "$value"
    value="$trimmed_value"
    if [ "${#value}" -ge 2 ]; then
      first_character="${value:0:1}"
      last_character="${value: -1}"
      if { [ "$first_character" = '"' ] && [ "$last_character" = '"' ]; } ||
         { [ "$first_character" = "'" ] && [ "$last_character" = "'" ]; }; then
        value="${value:1:${#value}-2}"
      elif [ "$first_character" = '"' ] || [ "$first_character" = "'" ]; then
        echo "Malformed quoted value for $requested_key in $environment_file" >&2
        return 65
      fi
    fi

    environment_value="$value"
    found=true
  done < "$environment_file"

  [ "$found" = true ]
}

if ! read_environment_value ConnectionStrings__Postgres ||
   [ -z "$environment_value" ]; then
  echo "Postgres connection string is required in $environment_file" >&2
  exit 65
fi
postgres_connection="$environment_value"

if ! read_environment_value ConnectionStrings__Redis ||
   [ -z "$environment_value" ]; then
  echo "Redis connection string is required in $environment_file" >&2
  exit 65
fi
redis_connection="$environment_value"
unset environment_value trimmed_value

IFS=';' read -r -a postgres_parts <<< "$postgres_connection"
unset postgres_connection

for part in "${postgres_parts[@]}"; do
  key="${part%%=*}"
  value="${part#*=}"
  trim_whitespace "$key"
  key="$trimmed_value"
  trim_whitespace "$value"
  value="$trimmed_value"
  case "${key,,}" in
    host) export PGHOST="$value" ;;
    port) export PGPORT="$value" ;;
    database) export PGDATABASE="$value" ;;
    username | user\ id) export PGUSER="$value" ;;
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

for required_variable in PGHOST PGDATABASE PGUSER PGPASSWORD; do
  if [ -z "${!required_variable:-}" ]; then
    echo "Postgres connection string is missing $required_variable." >&2
    exit 65
  fi
done
if [ -n "${PGPORT:-}" ] &&
   { ! [[ "$PGPORT" =~ ^[0-9]+$ ]] || [ "$PGPORT" -lt 1 ] || [ "$PGPORT" -gt 65535 ]; }; then
  echo "Postgres port is invalid." >&2
  exit 65
fi

postgres_temporary="$backup_directory/postgres-$backup_id.dump.tmp"
postgres_backup="$backup_directory/postgres-$backup_id.dump"
redis_temporary="$backup_directory/redis-$backup_id.tar.gz.tmp"
redis_backup="$backup_directory/redis-$backup_id.tar.gz"
if [ -e "$postgres_temporary" ] || [ -e "$postgres_backup" ] ||
   [ -e "$redis_temporary" ] || [ -e "$redis_backup" ]; then
  echo "Backup ID already exists: $backup_id" >&2
  exit 65
fi
cleanup() {
  rm -f "$postgres_temporary" "$redis_temporary"
  if [ "${published_pair:-false}" != true ]; then
    rm -f "$postgres_backup" "$redis_backup"
  fi
}
trap cleanup EXIT

pg_dump --format=custom --no-owner --no-privileges --file="$postgres_temporary"
pg_restore --list "$postgres_temporary" >/dev/null
chmod 0600 "$postgres_temporary"

unset PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGSSLMODE PGSSLROOTCERT postgres_parts

redis_endpoint=''
redis_password=''
redis_database=0
redis_ssl=false
IFS=',' read -r -a redis_parts <<< "$redis_connection"
unset redis_connection

for part in "${redis_parts[@]}"; do
  trim_whitespace "$part"
  part="$trimmed_value"
  if [[ "$part" != *=* ]]; then
    if [ -n "$redis_endpoint" ]; then
      echo "Multiple Redis endpoints are not supported by this local backup script." >&2
      exit 65
    fi
    redis_endpoint="$part"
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

if [ -z "$redis_endpoint" ]; then
  echo "Redis endpoint is missing from the connection string." >&2
  exit 65
fi
if [ -z "$redis_password" ]; then
  echo "Redis password is missing from the connection string." >&2
  exit 65
fi
if ! [[ "$redis_database" =~ ^[0-9]+$ ]]; then
  echo "Redis defaultDatabase must be a non-negative integer." >&2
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
    echo "Redis IPv6 endpoints must use [address]:port notation." >&2
    exit 65
  fi
else
  redis_host="$redis_endpoint"
fi
if [ -z "$redis_host" ] || ! [[ "$redis_port" =~ ^[0-9]+$ ]] ||
   [ "$redis_port" -lt 1 ] || [ "$redis_port" -gt 65535 ]; then
  echo "Redis endpoint or port is invalid: $redis_endpoint" >&2
  exit 65
fi

export REDISCLI_AUTH="$redis_password"
unset redis_password redis_endpoint
redis_cli=(redis-cli --no-auth-warning -h "$redis_host" -p "$redis_port" -n "$redis_database")
if [ "$redis_ssl" = true ]; then
  redis_cli+=(--tls)
fi

redis_saves_before="$("${redis_cli[@]}" INFO persistence | sed -n 's/^rdb_saves:\([0-9][0-9]*\).*/\1/p')"
"${redis_cli[@]}" BGSAVE SCHEDULE >/dev/null
redis_snapshot_complete=false
for _ in $(seq 1 300); do
  redis_persistence="$("${redis_cli[@]}" INFO persistence)"
  redis_saves_after="$(printf '%s\n' "$redis_persistence" | sed -n 's/^rdb_saves:\([0-9][0-9]*\).*/\1/p')"
  if [ "${redis_saves_after:-0}" -gt "${redis_saves_before:-0}" ] &&
     printf '%s\n' "$redis_persistence" | grep -q '^rdb_bgsave_in_progress:0' &&
     printf '%s\n' "$redis_persistence" | grep -q '^rdb_last_bgsave_status:ok'; then
    redis_snapshot_complete=true
    break
  fi
  sleep 0.1
done
if [ "$redis_snapshot_complete" != true ]; then
  echo "Redis did not complete a new background snapshot within 30 seconds." >&2
  exit 70
fi

redis_directory="$("${redis_cli[@]}" --raw CONFIG GET dir | tail -n 1)"
redis_dbfilename="$("${redis_cli[@]}" --raw CONFIG GET dbfilename | tail -n 1)"
test -s "$redis_directory/$redis_dbfilename"
if command -v redis-check-rdb >/dev/null 2>&1; then
  redis-check-rdb "$redis_directory/$redis_dbfilename" >/dev/null
fi
tar -C "$redis_directory" -czf "$redis_temporary" "$redis_dbfilename"
tar -tzf "$redis_temporary" >/dev/null
chmod 0600 "$redis_temporary"
unset REDISCLI_AUTH redis_cli redis_host redis_port redis_database redis_ssl

# Publish the pair only after both database snapshots have been validated. The
# PostgreSQL file is moved last because retention enumerates completed pairs by
# that filename.
published_pair=false
mv "$redis_temporary" "$redis_backup"
mv "$postgres_temporary" "$postgres_backup"
published_pair=true

mapfile -t retained_backup_ids < <(
  find "$backup_directory" -maxdepth 1 -type f -name 'postgres-*.dump' -printf '%f\n' \
    | sed -n 's/^postgres-\([0-9]\{8\}T[0-9]\{6\}Z\)\.dump$/\1/p' \
    | sort -r
)
for old_backup_id in "${retained_backup_ids[@]:$backup_retention}"; do
  rm -f \
    "$backup_directory/postgres-$old_backup_id.dump" \
    "$backup_directory/redis-$old_backup_id.tar.gz"
done

trap - EXIT
printf 'backup_id=%s\npostgres_backup=%s\nredis_backup=%s\n' \
  "$backup_id" "$postgres_backup" "$redis_backup"
