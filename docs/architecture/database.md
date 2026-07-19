# Database and persistence

This document describes the current soft-launch persistence layout for Timing.

## Runtime roles

| Store | Current role |
| --- | --- |
| Redis | WebSocket session coordination, active-round leases, daily score leaderboards, point leaderboards, ranked ticket quotas, server-authoritative stage progress, star milestone grants, achievement unlock state, aggregate daily game analytics |
| Postgres | Optional durable point-award ledger, versioned stage/title content mirror, prepared tables for future persistent player state and audit history |
| Client localStorage | Stage-selection display cache and offline/development fallback state; never the authority for unlocks |

Redis is still required for gameplay. Postgres does not replace Redis in the current server because timing sessions, leaderboard ranking, ticket consumption, and active-round locks are optimized around Redis atomic operations.

## Server configuration

Keep Redis as the primary runtime store and enable Postgres only for the durable parts that are ready:

```bash
export Storage__Mode=Redis
export Storage__PointLedgerMode=Postgres
export Storage__ContentMode=Postgres
export PointLedger__KeyPrefix="timing:point-ledger:prod:v1"
export GameAnalytics__Enabled=true
export GameAnalytics__KeyPrefix="timing:prod:analytics:v1"
export GameAnalytics__DailyRetentionDays=400
export ConnectionStrings__Redis="localhost:6379"
export ConnectionStrings__Postgres="Host=<rds-endpoint>;Port=5432;Database=<db-name>;Username=<user>;Password=<password>;SSL Mode=VerifyFull;Root Certificate=/path/to/global-bundle.pem"
```

`PointLedger__KeyPrefix` is also the Postgres ledger namespace. Environments that
share one database must use different values, for example
`timing:point-ledger:qa:v1` and `timing:point-ledger:prod:v1`.

For AWS RDS, keep the database private whenever possible and connect from the EC2 instance in the same VPC. Do not commit RDS usernames, passwords, certificates, or `.env` files.

## Migrations

`PostgresSchemaMigrator` runs automatically at server startup when Postgres is used by point ledger or content storage. It creates `schema_migrations` and records each applied migration ID.

Current migration IDs:

- `20260630_001_point_ledger_entries`
- `20260630_002_content_and_player_state`
- `20260711_003_point_ledger_namespace`

The namespace migration keeps existing rows under the former default
`timing:point-ledger:v1` namespace and changes award uniqueness to
namespace/day/user/reason. It does not delete or rewrite award values.

`PostgresContentSeeder` also runs at startup when Postgres is used. It reads the bundled `stages.json` and `titles.json`, hashes them, creates a `bundled-<stageHash>-<titleHash>` content version, marks it active, and inserts matching stage/title rows.

The authoritative runtime stage validation still reads the bundled JSON through `StageCatalog`. The Postgres content tables are a durable mirror for inspection, audit, and later admin tooling.

## Tables

| Table | Writes today | Purpose |
| --- | --- | --- |
| `schema_migrations` | Yes | Tracks applied Postgres migrations |
| `point_ledger_entries` | Yes, when `Storage__PointLedgerMode=Postgres` | Idempotent daily ranking point awards by namespace/day/user/reason |
| `content_versions` | Yes, when Postgres is enabled | Active content version metadata and JSON content hashes |
| `stage_world_definitions` | Yes, seeded | Versioned stage world names and order |
| `stage_definitions` | Yes, seeded | Versioned stage timing, star thresholds, gimmick type, guide text |
| `achievement_definitions` | Yes, seeded | Versioned server achievement metadata and rules |
| `title_definitions` | Yes, seeded | Versioned title display metadata and unlock labels |
| `user_profiles` | Provisioned | Future durable user profile/equipped-title storage |
| `user_stage_progress` | Provisioned | Future durable stage star progress storage |
| `user_achievement_unlocks` | Provisioned | Future durable achievement unlock storage |
| `user_achievement_metrics` | Provisioned | Future durable cumulative/streak metric storage |
| `round_results` | Provisioned | Future durable round-result audit history |
| `ticket_ledger_entries` | Provisioned | Future durable ticket grant/consume audit history |
| `leaderboard_point_totals` | Provisioned | Future durable point leaderboard totals |

## Aggregate game analytics

When `GameAnalytics:Enabled` is true, the server records low-cardinality daily
aggregates in Redis. Request handlers only enqueue an event; a bounded background
worker batches the Redis writes. Analytics failure never changes a game response.

The day uses the same `Asia/Seoul` calendar snapshot as the accepted round, so a
round completed shortly after midnight remains paired with its start day.

```text
<prefix>:{YYYYMMDD}:counters
<prefix>:{YYYYMMDD}:active-users
<prefix>:{YYYYMMDD}:round-users
<prefix>:{YYYYMMDD}:stage-reached:<stageId>
```

Daily keys expire after the configured retention period. The counters hash
contains `analytics.schema_version=2`. Schema v2 adds the per-stage daily
active-reach HLL; schema v1 remains readable but has no stage-reach metric.
A missing lazily-created core HLL on a present day means zero rather than a
partial write. Each day's counter/HLL
mutations and expiry are issued by one same-slot Lua script, preventing a
successful daily mutation from being left without its retention TTL.

No user, session, round, or receipt identifier is stored in the counters.
Before entering the queue, the internal user ID is reduced to a day-scoped
digest and then added only to non-enumerable HyperLogLog registers. This
supports daily uniques without creating a cross-day analytics identifier.
After a successful playerState bootstrap and after a story clear, the same
day-scoped digest is added to every currently unlocked stage HLL. Repeated
bootstrap requests therefore do not overcount a user.

The aggregates cover authentication, round starts/completions, mode, stage,
gimmick, tier, score buckets, story clear/star distributions, ranked
leaderboard recording, and share/ad/star ticket grants. Core round completion is
recorded immediately after the server accepts a valid stop; leaderboard and
progression dimensions arrive as a separate enrichment event. The aggregates
do not replace a raw round or ticket ledger and cannot produce exact user
cohorts.

See [Game metrics](../guides/operations/game-metrics.md) for definitions and the
read-only AWS report.

## Point settlement

Daily ranking settlement processes the previous three Korean calendar days. For each daily leaderboard entry up to rank 100, the server grants points once through the point ledger:

| Daily rank | Points |
| ---: | ---: |
| 1 | 100 |
| 2 | 80 |
| 3 | 60 |
| 4-10 | 40 |
| 11-50 | 20 |
| 51-100 | 10 |

After the ledger entry exists, Redis point leaderboards are incremented with a destination-scoped idempotency operation ID:

- `weekly_points:<weekStartYyyyMMdd>`
- `monthly_points:<yyyyMM>`
- `alltime_points`

Weekly and monthly point leaderboards follow normal Redis retention. `alltime_points` is persistent and intentionally has no Redis expiry.

The server sends the same reward bands in bootstrap `dailyRankingPointPolicy`, so the client guide cannot drift from settlement behavior. Equal daily errors prefer the earlier verified result. Equal point totals prefer the user whose first point award in that weekly, monthly, or all-time period was earlier; Redis keeps the existing timestamp-prefixed member format so mixed-version rollback remains readable.

Settlement uses a bounded work lease with a 30-minute crash timeout and releases it after every run. Re-running an existing ledger award is intentional: the atomic `point-operations` marker and score increment happen in one Redis Lua script, so a crash between weekly, monthly, and all-time delivery fills only the missing destinations without double-paying completed ones.

## Inspection commands

From the EC2 instance, after installing `psql` and placing the RDS CA bundle on disk:

```bash
psql "host=<rds-endpoint> port=5432 dbname=<db-name> user=<user> sslmode=verify-full sslrootcert=/path/to/global-bundle.pem"
```

Useful checks:

```sql
\dt
SELECT migration_id, applied_at FROM schema_migrations ORDER BY applied_at;
SELECT content_version, is_active, source, published_at FROM content_versions ORDER BY created_at DESC;
SELECT COUNT(*) FROM stage_definitions;
SELECT COUNT(*) FROM title_definitions;
SELECT ledger_namespace, day_id, user_id, rank, points FROM point_ledger_entries ORDER BY created_at DESC LIMIT 20;
```
