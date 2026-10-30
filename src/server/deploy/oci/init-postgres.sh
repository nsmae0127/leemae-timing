#!/bin/sh
set -eu
# Only executes when the official image initializes an empty target PGDATA.
# Database credentials may change on migration; user IDs/data must not.
TIMING_APP_PASSWORD=$(cat /run/secrets/postgres_app_password)
test -n "$TIMING_APP_PASSWORD"
export TIMING_APP_PASSWORD
psql --set=ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv app_password TIMING_APP_PASSWORD
\getenv database_name POSTGRES_DB
CREATE ROLE timing_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD :'app_password';
ALTER DATABASE :"database_name" OWNER TO timing_app;
-- The freshly initialized DB has no application objects. Recreate the built-in
-- trusted language under the restore role, so pg_restore can restore its comment
-- without granting the application superuser. This script never runs on an
-- existing PGDATA directory, and DROP deliberately has no CASCADE.
DROP EXTENSION plpgsql;
SET ROLE timing_app;
CREATE EXTENSION plpgsql;
RESET ROLE;
SQL
unset TIMING_APP_PASSWORD
