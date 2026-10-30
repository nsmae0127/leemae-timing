# Timing production on the shared OCI ARM host

**Timing production was migrated to OCI on 2026-09-17.** One Timing application,
its Redis and its PostgreSQL run in a separate Compose project/network on the ARM
host shared with BitSage and Sonamu. There is no permanent QA service. Both an
isolated restore rehearsal and a final frozen-source restore were completed.
The Compose files manage Timing only; host Nginx, AWS forwarding and cloud
resources are managed separately.

## Executed migration and remaining rollout

- Final export ID: `20260917T033200Z`; source writes frozen at
  `2026-09-17T03:32:26.728235Z` (12:32:26 Korea time).
  All 13 files in the transfer checksum list match the protected local copy.
- PostgreSQL 18.3: all 18 inventory records matched after restore — 14 tables'
  row counts/canonical data hashes, two schema/constraint hashes and two logical
  sequence-state hashes. All application tables and sequence values were retained.
- Redis 8.0.5: all 16 logical databases and 4,736 retained keys matched, including
  canonical values/types and absolute expiration times. The comparison also passed
  after AOF conversion and normal restart. Two keys from the earlier 4,738-key
  preflight had naturally expired; namespaces and TTLs were not reset.
- The effective production configuration, unchanged mTLS certificate/key, complete
  Redis ACL (one default user), report configuration/state and timer stamp were
  captured in the protected export. Production runs the same verified source release
  `20260917T012725Z-c95c1162895e-clean`.
- Active data root: `/srv/timing/production-20260917T033200Z`.
  The OCI app is ready with Redis, PostgreSQL and mTLS checks passing.
  Both `prod.168.107.10.139.sslip.io` and the old
  `prod.3.39.21.210.sslip.io` passed valid TLS and WebSocket `101`/hello checks.
  AWS Caddy forwards old clients to OCI; the old QA hostname returns `410`.
- AWS application writers, the report timer and Redis are stopped/disabled.
  Application/job systemd guards use `/etc/timing/oci-migrated` to prevent restart.
  Do not remove these guards or start an app against stale AWS data.
  At 2026-09-17 **05:48:44 UTC**, the coordinator's read-only AWS observation
  showed Caddy active, production/QA apps, Redis and the report timer inactive,
  and zero established connections on port443. This is an instantaneous count,
  not proof that every old client has stopped using the compatibility bridge.
- The OCI daily report timer is installed and enabled on the original AWS schedule.
  All 61 state files and the exact last-trigger timer stamp were preserved; no
  manual report was sent. Configuration is under `/etc/timing/oci-report`, execution
  files under `/opt/timing/report`, and state under `/var/lib/timing-daily-report`.
- The first real systemd production backup execution passed with `Result=success`
  and `ExecMainStatus=0`. The active `timing-production-backup.timer` runs daily
  at 18:00 UTC with up to five minutes of jitter, exporting online PostgreSQL/Redis
  backups under `/srv/timing/backups/online` and retaining three complete sets.
  The daily report timer is active too. The managed boot-backup policy and first
  AVAILABLE off-host backup are verified below. Real Toss login/game/settlement verification remains
  outstanding; readiness and WebSocket hello do not prove those flows.
- The first OCI online backup `20260917T033917Z` was copied off-host and restored
  successfully using private local PostgreSQL 18.3 and Redis 8.0.5 Unix sockets.
  All 14 PostgreSQL tables restored with two valid sequences, zero unvalidated
  constraints and a non-superuser app role. Table/schema digests matched the frozen
  source; one sequence had advanced in this later online backup. All 4,736 retained
  Redis keys matched in values/types/absolute expiration before and after AOF
  conversion/restart. Temporary databases were removed and source files unchanged.
  This validates each backup's contents, not atomicity between online store exports.
  Evidence: `/Users/leemae/timing-backups/oci-online-backups/first-oci-backup-20260917/restore-check-20260917T040330Z/restore-summary.json`.
- The released endpoint-only **1.2.5** AIT artifact and byte-comparison proof are at
  `/Users/leemae/timing-backups/oci-migration-client-candidate/from-1.2.5-endpoint-only/`.
  It was uploaded as **`20260917-26`**, console creation 2026-09-17 13:07 KST,
  SDK3.4.0, deployment ID `01a0ad5b-7dc0-7f14-a3a6-544875cb94c2`.
  The coordinator's latest Safari observation confirmed **`20260917-26` is the
  current public release**, released **2026-09-17 14:46 KST**, SDK3.4.0, with a
  release memo describing the server's AWS-to-Oracle migration. The deployment ID
  above is from the previously verified registration for this same bundle version.
  The previous public release was **`20260917-25`**, deployment ID
  `01a0ad05-ac73-74ff-b0de-2ad4f448fa5c`.
  The release actor is not established by this record; the user's individual
  real-device login/game results have not yet been confirmed.
  `console-baseline-verified.json` beside the candidate records these console facts.
  The older 1.2.3 candidate is superseded.
  See [endpoint rollout](endpoint-cutover.md) before selecting an artifact.
- The coordinator inspected the Toss Login edit form read-only: the unlink callback
  setting is **off/unconfigured** and its URL field is blank. No setting was changed;
  there is no configured AWS unlink URL to migrate in that form. This observation
  does not establish that real-user login/gameplay has been tested successfully.
- **The user owns AWS resource cleanup and account closure.** No AWS resource
  deletion/change was executed in this post-release retirement phase; the earlier
  application/QA writer shutdown remains part of the completed migration history.
  The 06:10 UTC inventory still has the running EC2 bridge, available RDS, a manual
  RDS snapshot and CloudWatch logs. The AWS baseline remains **$46.236/month** before
  credits/tax, with backup/log extras possible. See the
  [current AWS inventory and cleanup notes](../../../../docs/guides/operations/aws-cost-review-2026-09-17.md).
- OCI uses 1 OCPU/6GB and 94GB of boot volumes within the observed free allowances.
  The subscribed region is home-region Chuncheon (`ap-chuncheon-1`), with only the
  root compartment and no block volumes. The earlier console billing observation
  was SGD0.00. The daily 19:00 UTC / 04:00 KST, two-day incremental policy is now
  assigned to the active A1 boot volume; the combined five-backup quota is ACTIVE.
  The manual baseline `timing-shared-a1-oci-baseline-20260917`, created at
  **06:14:25 UTC**, is **AVAILABLE**. The 06:15:28 UTC all-compartment recount is
  one boot backup and zero block backups. See [managed backup details](cloud-backup-policy.md).
  Daily execution, retention counts and transfer usage still need routine checks;
  the entire boot volume has not been test-restored. Zero OCI cost is conditional
  on staying within free allowances, and AWS cost is not yet zero.
- At **06:15:01 UTC**, all six containers were running: app/PostgreSQL/Redis,
  BitSage web and Sonamu were healthy, and the single BitSage bot had been up three
  hours. Backup/report/certificate/`sonamu-docker-watchdog.timer` timers were active.
  Public TLS/readiness and WebSocket `101`/hello checks passed again at 06:06–06:08 UTC.

Protected final export locations:
`/Users/leemae/timing-backups/oci-final-cutover/20260917T033200Z` (local) and
`/var/backups/timing/oci-final-cutover/20260917T033200Z` (remote).
The preflight export `20260917T022550Z` is historical rehearsal evidence and must
not replace this frozen export. See the
[three-service execution record](../../../../docs/guides/operations/oci-three-service-cutover-2026-09-17.md).

The procedures below remain a recovery/runbook reference. They are **not instructions
to repeat the import into the active data directory**. A future restore requires a
new empty data root and a separate project, with application writers stopped until
verification completes.

For later application-image releases, follow [Timing OCI application updates](application-update.md).

## Verified source and target assumptions (2026-09-17)

- AWS Redis **8.0.5**, logical DB **0**, AOF enabled, `noeviction`, maxmemory 512MiB.
  The backup is the **complete instance RDB**, including all namespaces/databases.
- RDS PostgreSQL **18.3**, database `timing`, 14 public tables and `plpgsql` only.
  Restore **all tables/sequences/schema**. User data is not confined to the point ledger.
- Deployed production release: `20260917T012725Z-c95c1162895e-clean`. Use its
  verified source snapshot to build the migration image; do not accidentally ship
  unrelated uncommitted Desktop work with an infrastructure migration.
- OCI Ubuntu 24.04 ARM64, 1 OCPU/6GB; BitSage and Sonamu already use the host.
  The default new network `172.30.91.0/24` must be checked against host routes,
  Docker/Podman networks and the VCN before use. The initial read-only route check
  found `10.0.0.0/24` and `169.254.0.0/16`, with no observed conflict.

The database image tags/digests were read from the official registry and both image
indexes contain Linux ARM64. The pinned images and the exact production source
snapshot were built/restored and run on OCI. Retain the verified application image
identity in the external deployment file; future image changes require their own
compatibility and restore checks.

## Storage, ports and resource budget

| Service | Memory limit | Persistent host path | Host listener |
| --- | ---: | --- | --- |
| app | 768MiB | none; mTLS mounted read-only | `127.0.0.1:5091` |
| redis | 1280MiB | `/srv/timing/production-20260917T033200Z/redis` | none |
| postgres | 640MiB | `/srv/timing/production-20260917T033200Z/postgres` | none |

The 2688MiB total is a ceiling, not measured consumption or a throughput guarantee.
The separate scheduled report container adds up to 192MiB only while running;
host and backup processes also need memory outside these limits.
Redis retains 512MiB `maxmemory` with extra headroom for RDB/AOF fork overhead; it
must never evict persistent player data. The app uses relative CPU shares, without
a tight CFS quota that could introduce timer handling stalls. PostgreSQL has a
30-connection cap and the app connection pool is capped at 20. Logs are limited
to roughly 30MiB/service. Memory, disk, Redis write errors, OOM, WebSocket latency,
and backup overlap must be monitored during shared-host operation.

Redis/PostgreSQL have no published port and no network shared with the other apps.
The Docker network permits outbound traffic required by Toss login. Host Nginx
continues to own 80/443 and proxies only Timing to loopback 5091. For a temporary
restore rehearsal, use a separate project/data directory/network and port 5093.
Neither Docker networks nor cgroups turn one host into independent fault domains.

## Prepare external configuration

Prerequisites: Linux Docker Engine **28.0.0+** with current security patches (older
engines do not fully isolate localhost-published ports from same-L2 hosts) and
Compose **2.30+** (`env_file.format: raw`),
Python 3.11+, valid ARM64 images, sufficient free disk for originals/restores/backups,
working NTP and externally retained backups. Do not build images while a live
trading bot shares the single CPU; prepare the image elsewhere and transfer it.
The Dockerfile-specific ignore file permits only build source/data inputs and
excludes key/env/certificate files even inside those source paths. Keep that file
alongside the OCI Dockerfile when overlaying deployment files on the source snapshot.

Copy `deployment.env.example` to `/etc/timing/oci-prod/deployment.env`, mode 0600.
Set a release-specific application image and verified database image digests. Keep
**all secrets and persistent directories outside this repository/build context**.

The effective source systemd environment must be copied in the same precedence:

1. `/etc/timing/prod-secrets.env`
2. `/opt/timing/current-prod/prod.env`
3. `/etc/timing/prod-ticket-policy.env`, if present

After securely copying those files to a private staging location, the offline helper
merges their settings without evaluating shell text or displaying credentials:

```sh
python3 prepare-environment.py merge --output /etc/timing/oci-prod/runtime.env \
  /private-staging/prod-secrets.env /private-staging/prod.env \
  /private-staging/prod-ticket-policy.env
```

Omit an absent optional policy file. The helper fails on complex escapes/quoting so
the operator can convert them explicitly. Output is raw dotenv: no enclosing
quotes and no `$` substitution. Retain **every identity, namespace, ticket, ads,
viral-reward, analytics, feature and emergency-kill-switch setting** from production.
Do not substitute the repository example env for the effective deployed env.

Create these protected files (never echo their contents into a terminal transcript):

| File under `/etc/timing/oci-prod` | Content / access |
| --- | --- |
| `runtime.env` | merged effective source environment, root:root 0600 |
| `connections.env` | raw format from example; Redis DB0/password preserved; new local PG connection, root:root 0600 |
| `redis-password` | exactly the source password; root:root 0600 |
| `redis-users.acl` | preserve the inspected source ACL; readable by the image's Redis UID |
| `postgres-admin-password` | new strong single-line password; readable by image's Postgres UID |
| `postgres-app-password` | separate new password; matches connections.env; readable by image's Postgres UID |
| `mtls/client-cert.pem`, `mtls/client-key.pem` | the actual source certificate/key, readable by app UID/GID1654 only |

The final source had only the default Redis ACL user. The helper below can generate
that matching single-user configuration. For any future source with additional
ACL users/rules, preserve and validate its complete authenticated `ACL LIST` export;
an RDB contains data but does not contain ACL configuration.

```sh
python3 prepare-environment.py redis-acl \
  --password-file /etc/timing/oci-prod/redis-password \
  --output /etc/timing/oci-prod/redis-users.acl
```

Local Compose file secrets are bind mounts: its `uid`/`gid`/`mode` fields do **not**
fix source ownership. Inspect the pulled image's `redis`/`postgres` user IDs before
setting ownership; do not assume all images use 999. Set their mounted files mode
0400 and the appropriate owner. For mTLS use a 0750 root:1654 directory and 0440
root:1654 files. The top-level secret directory should remain root-only. Verify
that real container users can read required files before enabling the application.

The app's fixed Compose environment overrides only container addresses, trusted
proxy and production storage/auth certificate paths. Inspect effective settings
privately, including any additional `ReverseProxy__KnownProxies__N` from the source.
Never publish `docker compose config` output: it expands secret env values. Use
`docker compose ... config --quiet` for validation.

## Export and verify a full backup pair

The existing AWS `deploy/aws/backup-data.sh`, with `TIMING_ENV_FILE` explicitly set
to production, produces a full PostgreSQL custom dump plus one complete RDB tar.
Its default environment is QA: **do not omit that production override**.
That backup is not an atomic Redis+Postgres snapshot while writers are running.

For the final export, first drain game sessions and stop **all source writers**:
production, QA, candidate processes, scheduled settlement/jobs and any other writer.
Keep the source available for rollback, with writes disabled. Freeze timestamps,
release identity, effective settings and source aggregate inventory must be recorded
before the final pair is captured. A live backup is for rehearsal only.

On the private copy of the exported backup directory:

```sh
python3 migration-bundle.py create --directory /private-backup \
  --backup-id YYYYMMDDTHHMMSSZ --source-redis-version 8.0.5 \
  --source-postgres-version 18.3 \
  --source-release 20260917T012725Z-c95c1162895e-clean
python3 migration-bundle.py verify /private-backup/manifest-YYYYMMDDTHHMMSSZ.json
```

For an actual frozen final export, also give `--writes-frozen-at` with its recorded
UTC timestamp. This is an operator attestation, not proof that writers stopped.
The tool adds SHA256/length checks, checks archive headers and rejects unsafe tar
members. It does not validate every DB record, replace `pg_restore`/`redis-check-rdb`,
or authenticate a backup from an untrusted source. Transfer the pair and manifest
over the approved private channel, preserve original copies and verify again.

RDB retains absolute expiration times, data types and every logical database.
Naturally expired keys disappear on load; **do not reset TTLs**, filter namespaces,
`FLUSHDB`, or remove QA rows during migration. Retiring QA runtime does not require
deleting its historical data from a store shared with production.

## Restore into new, empty storage; keep the app stopped

The following procedure was exercised during migration and remains a reference for
future recovery. Use new empty directories; **never** overwrite an existing target
or reuse the active production data root above. Configure the external deployment
file for that new target. Set `oci_dir` to this directory in the verified release bundle:

```sh
oci_dir=/opt/timing/release/src/server/deploy/oci
dc() {
  docker compose --env-file /etc/timing/oci-prod/deployment.env \
    -f "$oci_dir/compose.yaml" "$@"
}
dr() {
  docker compose --env-file /etc/timing/oci-prod/deployment.env \
    -f "$oci_dir/compose.yaml" -f "$oci_dir/compose.restore-redis.yaml" "$@"
}
dc config --quiet
```

Check `dc ps --all` and the target paths: no prior application container or database
may be reused. Create empty Redis/Postgres directories with mode0700 and explicitly
assign each **bind-mount parent directory** to the respective UID/GID inspected in
the pinned image before startup. In particular, PostgreSQL 18's entrypoint owns
its nested `PGDATA=/var/lib/postgresql/18/docker`; it does not make a root-owned
0700 `/var/lib/postgresql` bind parent traversable by the Postgres user. Do not rely
on entrypoint ownership changes to fix that parent. An operator must inspect containers in
other Compose projects too. There is no automated deployment/overwrite command.

1. Run `migration-bundle.py verify` on the received pair. Run
   `migration-bundle.py stage-rdb MANIFEST --empty-directory /srv/timing/production/redis`.
   This refuses a nonempty directory and writes only `dump.rdb`. Validate it with
   the pinned image's `redis-check-rdb` against a read-only mount before startup.
2. Start **only Redis in import mode**: `dr up -d --wait redis`. The override disables
   AOF at startup so an AOF cannot supersede the imported RDB. No app is running.
3. Compare source/target full Redis inventory, adjusting only for naturally elapsed
   expirations. Use the password file with `REDISCLI_AUTH`, not `redis-cli -a`.
   Check logical DBs, namespaces, types, TTL/no-TTL status, stage progress, tickets,
   achievements, rankings, analytics and leases. Avoid printing user IDs/values.
4. Enable AOF on the running imported Redis:

   ```sh
   dr exec -T redis sh -c 'REDISCLI_AUTH="$(cat /run/secrets/redis_password)" redis-cli --no-auth-warning CONFIG SET appendonly yes'
   dr exec -T redis sh -c 'REDISCLI_AUTH="$(cat /run/secrets/redis_password)" redis-cli --no-auth-warning INFO persistence'
   ```

   Wait until `aof_enabled:1`, `aof_rewrite_in_progress:0`,
   `aof_last_bgrewrite_status:ok`, `aof_last_write_status:ok`,
   `aof_rewrite_scheduled:0` and `aof_current_size` is nonzero. Then
   `dr stop redis` and `dc up -d --force-recreate --wait redis` to boot with the
   normal persistent AOF setting. Repeat the inventory comparison after restart.
   **Do not copy an old AOF over the new one or just enable AOF in a config before
   importing the RDB.** Keep the source backup unchanged.
5. Start only PostgreSQL: `dc up -d --wait postgres`. Check the target `timing`
   database has **zero public user tables**; initialization creates the application
   role and assigns its ownership of the built-in trusted `plpgsql` extension so
   restoring extension metadata does not require a superuser application account.
   `pg_restore --list` must succeed on the source custom dump using PG18 tools.
   Restore the full archive into the fresh DB:

   ```sh
   dc exec -T postgres sh -c 'exec pg_restore --username=timing_admin --dbname="$POSTGRES_DB" --role=timing_app --no-owner --no-privileges --exit-on-error --single-transaction' \
     < /private-backup/postgres-YYYYMMDDTHHMMSSZ.dump
   ```

   No `--clean`, `DROP` or namespace/table filters are used. Local role ownership is
   intentionally remapped; all application data/schema/sequence values are retained.
6. Compare **all 14 table counts, schema migrations, primary/foreign-key validity,
   sequence positions and canonical row digests**, plus ledger namespaces/point
   totals with the frozen source inventory. A counts-only check is insufficient.
   Compare Redis persistent data and expected expiration intervals separately.
   Record evidence without exposing user records. Do not start the app on failure.

   `inventory-postgres.sql` runs a read-only, repeatable-read transaction and emits
   only table counts/canonical SHA256 values, schema/constraint hashes and sequence
   state hashes. Run via `psql -X -qAt --set=ON_ERROR_STOP=1 --file=...` with protected
   connection configuration, redirecting to a private inventory file. Each SQL
   statement has a 30s timeout. The source data is small; reassess for large tables.
   `inventory-redis.py` uses only read commands and a password file. Supply the
   same future `--compare-at-ms` to source and target while all writers are frozen.
   It compares canonical values and original absolute expiration timestamps across
   every logical database; expiring keys before that common cutoff are reported
   separately. Optional `--namespace-prefix` values add aggregate groups. It never
   prints keys/values, bounds scans, and refuses unsupported types. For container
   Redis, run it on the Timing Docker network or via a temporary Python container
   with only this script/password mounted; do not publish the Redis port to use it.

`docker compose up` without profiles starts only the two data services. The
application starts only with `dc --profile serve up -d --wait app` (or if explicitly
targeted), after data validation and the cutover gate. Its `/health/ready` checks
Redis, Postgres and mTLS. Starting the app can run migrations/content seeding and
settlement, so finish raw-data comparisons before that step.

## Cutover gate and rollback

Before routing users, confirm mTLS/login, existing-user identity and progress,
ticket balances/idempotency, WebSocket start/stop and reconnect, settlement,
leaderboards, ads/reward settings, correct client endpoint and latency under the
existing apps' workload. Test through the real TLS proxy and Apps in Toss sandbox.
Nginx must send one matching pair of `X-Forwarded-For`/`X-Forwarded-Proto`; confirm
the app sees the real client IP and trusts only the chosen bridge gateway.

Only one writable production backend may be active. Old IP-based sslip.io URLs
will not move themselves to OCI. Published clients need a supported endpoint
transition; temporary AWS forwarding may be required for old clients. Preserve
AWS until endpoint rollout and rollback conditions are satisfied.

After OCI accepts new writes, restarting AWS against its old DB would lose those
writes. Rollback then requires another write freeze and **reverse transfer of both
stores** (or retaining the OCI stores while reverting only application/proxy).
Do not present starting the stale AWS process as a safe rollback.

Run automated, encrypted off-host backups with tested restore and a bounded
retention/storage budget before retiring RDS. Same-host bind volumes survive
container replacement but not host/boot-volume loss. OCI account-wide free compute,
storage, backup and transfer allowances must be checked independently. These files
allocate no paid OCI resource and do not guarantee an always-zero bill.

## References

- [Compose env_file raw format and runtime controls](https://docs.docker.com/reference/compose-file/services/)
- [Docker localhost port publishing and the Engine 28 fix](https://docs.docker.com/engine/network/port-publishing/)
- [PostgreSQL official image, including the PG18 data path](https://hub.docker.com/_/postgres)
- [Redis persistence and switching from RDB to AOF](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/)
- [PostgreSQL logical restore](https://www.postgresql.org/docs/18/app-pgrestore.html)
