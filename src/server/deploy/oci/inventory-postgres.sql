-- Run with psql -X -qAt --set=ON_ERROR_STOP=1 --file=inventory-postgres.sql.
-- Only per-table aggregates and hashes leave PostgreSQL; no user rows are printed.
-- Compare with source writers frozen, before the restored application starts.
\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '3s';
SET LOCAL TIME ZONE 'UTC';
SET LOCAL DateStyle = 'ISO, YMD';
SET LOCAL extra_float_digits = 3;
SET LOCAL bytea_output = 'hex';

SELECT format(
  $query$SELECT json_build_object(
    'schema', %L, 'table', %L, 'rows', count(*),
    'rowsSha256', encode(sha256(convert_to(COALESCE(string_agg(
      encode(sha256(convert_to(row_to_json(t)::text, 'UTF8')), 'hex'), ''
      ORDER BY encode(sha256(convert_to(row_to_json(t)::text, 'UTF8')), 'hex') COLLATE "C"
    ), ''), 'UTF8')), 'hex')) FROM %I.%I AS t;$query$,
  n.nspname, c.relname, n.nspname, c.relname
)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
ORDER BY c.relname COLLATE "C"
\gexec

-- Structural metadata is also hashed, without exposing defaults or row contents.
SELECT json_build_object('columnSchemaSha256', encode(sha256(convert_to(
  COALESCE(string_agg(row_to_json(c)::text, '' ORDER BY c.table_name COLLATE "C", c.ordinal_position), ''), 'UTF8')), 'hex'))
FROM (SELECT table_name, ordinal_position, column_name, data_type, udt_name,
             is_nullable, column_default, is_identity, identity_generation
      FROM information_schema.columns WHERE table_schema = 'public') c;

SELECT json_build_object('constraintSchemaSha256', encode(sha256(convert_to(
  COALESCE(string_agg(row_to_json(c)::text, '' ORDER BY c.table_name COLLATE "C", c.constraint_name COLLATE "C"), ''), 'UTF8')), 'hex'))
FROM (SELECT r.relname AS table_name, c.conname AS constraint_name,
             pg_get_constraintdef(c.oid) AS definition, c.convalidated AS validated
      FROM pg_constraint c JOIN pg_class r ON r.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = r.relnamespace WHERE n.nspname = 'public') c;

SELECT format($query$SELECT json_build_object('sequence', %L, 'stateSha256',
  encode(sha256(convert_to(json_build_object('last_value', s.last_value,
    'is_called', s.is_called)::text, 'UTF8')), 'hex')) FROM %I.%I s;$query$,
  c.relname, n.nspname, c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'S' ORDER BY c.relname COLLATE "C"
\gexec
COMMIT;
