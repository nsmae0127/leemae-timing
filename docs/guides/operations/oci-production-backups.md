# Timing OCI production backups

`src/server/deploy/oci/production-backup.py` exports the running `timing-prod`
PostgreSQL database and complete Redis instance without stopping the application.
The accompanying systemd timer runs daily at **18:00 UTC / 03:00 KST**, with up to
five minutes of jitter. The assigned OCI boot-volume backup follows at 19:00 UTC.
The production worker/timer has been installed; actual export and restore evidence
is recorded below. The managed boot-volume policy is assigned and its initial manual
baseline is AVAILABLE. Installation commands below remain an operator runbook;
local unit tests alone do not establish a working production backup.

## Executed verification on 2026-09-17

- The first production backup, `20260917T033917Z`, completed successfully and was
  copied off-host. Its full PostgreSQL 18.3 and Redis 8.0.5 restoration passed in an
  isolated local Unix-socket environment: 14 tables, 2 sequences, 0 unvalidated
  constraints, a non-superuser app role, and 4,736 retained Redis keys. Values/types/
  absolute expiry matched across Redis AOF conversion and restart. Temporary user
  data and processes were removed. Evidence:
  `/Users/leemae/timing-backups/oci-online-backups/first-oci-backup-20260917/restore-check-20260917T040330Z/restore-summary.json`.
- A fresh pre-retirement export, **`online-20260917T055053Z`**, completed at the
  recorded **2026-09-17 05:50:53 UTC** backup timestamp.
  `timing-production-backup.service` reported `Result=success`, `ExecMainStatus=0`.
  Both the extracted generation and `online-20260917T055053Z.tar.gz` are preserved
  under `/Users/leemae/timing-backups/oci-online-backups/pre-aws-retirement-20260917/`.
  The archive SHA256 is
  `001879be53fbbb682761f7f95a4a535c8b65a11f768112efde5673e851cdf93f`.
  `migration-bundle.py verify` returned `Verified both complete artifacts`.
  This establishes artifact integrity for the fresh pair; the full restore evidence
  above applies to the first backup, not a second full restore of this new pair.
- The coordinator queried `pg_stat_activity` read-only on the frozen AWS RDS
  `timing` source after verifying statistics visibility permissions. Excluding the
  inspection session, there were **0 client backends**, and the query exited with status 0.
  This records source application-connection state at the observation time.

- The active A1 boot volume now has the daily **19:00 UTC / 04:00 KST**, two-day
  incremental policy `timing-shared-a1-daily-19utc-retain2d`. The combined five-backup
  quota `timing-free-backups-chuncheon-5` is ACTIVE; both were checked after creation.
  Manual baseline `timing-shared-a1-oci-baseline-20260917`, created at
  **2026-09-17T06:14:25.062Z**, is **AVAILABLE**: 47GB source volume, 16GB unique
  backup size, MANUAL/INCREMENTAL, no expiration. The 06:15:28 UTC recount found
  one boot backup and zero block backups across all compartments. The fresh
  `online-20260917T055053Z` export was complete before this backup was created.
  Protected setup evidence is at `/Users/leemae/timing-backups/oci-cloud-backup-setup-20260917`.
  See [managed backup details](../../../src/server/deploy/oci/cloud-backup-policy.md).

The first logical PG/Redis backup was fully restored as recorded above; the entire
managed boot volume has **not** been test-restored. **AWS resource cleanup and account
closure are user-owned.** No AWS resource deletion/change was executed during the
post-release retirement phase. Keep the frozen migration export and restore evidence.

## Data and consistency

Each private `online-YYYYMMDDTHHMMSSZ` directory contains a PostgreSQL custom dump,
a gzip tar containing exactly one `dump.rdb`, a SHA256/size manifest, and an ownership
marker. The manifest records image identities, database versions and separate capture
intervals. PostgreSQL exports the entire configured database, including its schemas,
tables, sequences and large objects, without table or namespace filtering. Database
roles/passwords and server configuration remain in the protected host configuration;
the recovery procedure recreates roles and restores ownership as `timing_app`.

The PostgreSQL dump is one online database snapshot. The Redis export waits for a
new successful background save, copies the completed RDB into a private temporary
directory inside its data mount, runs `redis-check-rdb` against that copy, and archives
it. The temporary copy makes a later Redis background-save replacement harmless.
Redis expiration timestamps are preserved, so keys whose original TTL has elapsed
will correctly disappear during recovery. PostgreSQL archive listing is validated
from stdin without connecting to a target database; this validates the archive table
of contents, **not a full restore of every data block**.

The two snapshots happen at different times while writes continue. They are **not
an atomic PostgreSQL/Redis pair**, and their manifest explicitly says
`online-production-backup` with `writesFrozenAtUtc: null`. Recovering user operations
that span both stores can require reconciliation. A final migration/rollback snapshot
still needs an operator-controlled freeze of every Timing writer and the existing
frozen-pair inventory/restore procedure. This timer never stops or starts an app,
changes AOF configuration, starts a second bot, or modifies another Compose project.

## Installation and first execution

The verified production layout is:

- Compose and scripts: `/opt/timing/oci-migration/deploy/`
- Compose interpolation: `/etc/timing/oci-prod/deployment.env`
- Secret files: `/etc/timing/oci-prod/`
- Persistent stores: the `TIMING_DATA_DIR` selected in that deployment file.
- Online backup root: `/srv/timing/backups/online`, root:root and mode 0700.

The script deliberately reads the deployed Compose configuration rather than
hardcoding the data-directory suffix. Install `production-backup.py` and its sibling
`migration-bundle.py` in the Compose directory. The pinned Redis/Postgres images must
provide `timeout -k`; the Redis image also needs `mktemp`, `cp`, `tar` and
`redis-check-rdb`, and PostgreSQL needs `pg_dump`, `pg_restore` and `psql`.
The present setup uses container-local PostgreSQL socket authentication and the
existing Redis password secret. It introduces no provider credentials.

After placing the reviewed files on the host, run these commands as root:

```sh
install -d -o root -g root -m 0700 /srv/timing/backups/online
install -o root -g root -m 0644 /opt/timing/oci-migration/deploy/timing-production-backup.service /etc/systemd/system/timing-production-backup.service
install -o root -g root -m 0644 /opt/timing/oci-migration/deploy/timing-production-backup.timer /etc/systemd/system/timing-production-backup.timer
systemd-analyze verify /etc/systemd/system/timing-production-backup.service /etc/systemd/system/timing-production-backup.timer
systemctl daemon-reload
systemctl start timing-production-backup.service
systemctl show timing-production-backup.service -p Result -p ExecMainStatus
journalctl -u timing-production-backup.service -n 10 --no-pager
systemctl enable --now timing-production-backup.timer
systemctl list-timers timing-production-backup.timer --no-pager
```

Enable the timer only after the first execution succeeds and the exported pair has
been inspected and restored into isolated, empty test stores. The worker logs only
the backup ID, byte sizes, retention count or a redacted failure; inspect diagnostic
details privately. All subprocess stdin is closed except the explicitly opened dump
input for `pg_restore --list`. A direct invocation uses the same default paths and
lock; run it as root rather than changing its backup root to bypass serialization.

## Retention, failure and resource limits

The worker verifies old generations before export, locks the backup directory,
requires at least 4 GiB of free disk, and caps each exported file at 1 GiB. It finishes
and verifies both files in a private staging directory, fsyncs them, and atomically
publishes the complete generation before pruning to the latest **three complete
sets**. Export/validation failures leave every existing complete set intact. A
backwards clock, corrupt old set, unexpected file, wrong owner, broad permissions or
symlink in a recognized generation makes it fail without pruning.

Only explicitly owned `online-*` generations are eligible for retention. Pruning
renames an old generation to `.online-retired-*` before deleting its known files so
a power loss during deletion cannot poison future complete-generation scans. A
SIGKILL or power loss can leave `.online-staging-*`, `.online-retired-*` or a
`/data/.timing-online-backup.*` temporary RDB copy. Inspect these privately during a
quiet period; they are incomplete/retired work, not restore candidates. Do not use a
broad recursive cleanup command against live data or original migration backups.

Backups run sequentially. Redis waits up to five minutes for persistence activity
and the fresh save, and archive/dump processes have timeouts inside their containers
as well as host-side bounds. The systemd unit has a 30-minute overall timeout.
Its low CPU/I/O priority applies to the host coordinator; server-side dump queries
and Redis fork/copy-on-write still consume the data containers' existing budgets.
Observe latency, memory pressure, disk space and failed backup runs on the shared
one-core machine. Redis `maxmemory` is still 512 MiB with its 1280 MiB container limit.
Do not overlap a full restore or image build with the live workload.

## Off-host protection in OCI

These exports initially live on the same boot volume. Private file permissions and
checksums do not make them an off-host backup. The configured second layer is an OCI
managed boot-volume backup of the active 47 GB volume in home region
**`ap-chuncheon-1`**, which captures the completed export directories and protected
host configuration. OCI stores managed volume backups in encrypted Object Storage.
Keep public access, cross-region copy, retention locks and indefinite holds disabled
for this plan. No standalone public bucket or new API key is needed.

A custom daily incremental policy at 19:00 UTC with **two-day** retention normally
holds two or three scheduled backups; one manually retained migration baseline then
leaves room within the account's five combined boot/block-volume backups. Age-based
retention is not a hard count cap, and other volumes' backups consume the same free
allowance. The assignment and current total of one are verified above. The active
regional `backup-count` quota of five prevents a sixth counted backup, but can cause
scheduled backups to fail if old/manual backups occupy the slots. Continue checking
counts and failures; the retained manual baseline has no automatic expiration.

OCI can start a scheduled backup late. Check that a backup containing a completed
Timing generation reaches **AVAILABLE**; elapsed time or a configured policy is not
proof of protection. Daily scheduling also does not guarantee a 24-hour recovery
point when an export or managed backup fails. Review failed units and the age of the
latest complete export and AVAILABLE managed backup. The execution record above
confirms initial setup; a successful first backup does not prove future scheduled runs.

## Restore gate before RDS retirement

Verify the manifest with `migration-bundle.py verify`, then restore the PG custom
dump and the staged Redis RDB into separate empty test stores using the existing
OCI migration procedure. Re-enable AOF only after importing and checking the RDB,
then restart the isolated Redis and check again. Compare schema/data/sequence
invariants, persistent keys and expected TTL expiry; test login, existing-user
progress, ledger/idempotency and gameplay before accepting recovery. A checksum and
`pg_restore --list` alone do not prove this.

An OCI restore creates a new volume; first verify remaining free storage. The two
existing 47 GB volumes total 94 GB, so one additional 47 GB restore would total
141 GB if the tenancy has no other relevant allocation. Retrieve the backup as an
attached data volume for inspection. **Do not boot a cloned production host**:
the copied BitSage Docker restart policy can immediately launch a second real-money
trading bot. Off-host snapshots protect against the original volume's loss; a backup
in the same tenancy and region does not provide an independent tenancy/region
disaster-recovery copy.

Verified exports, an AVAILABLE managed backup and the first export's successful
isolated logical restore are now recorded. The user decides and performs AWS cleanup
and account closure; EC2/RDS still remain allocated. Keep the original migration
snapshot and approval record separately; online retention does not delete them.

## Official references

- [PostgreSQL custom dump and online snapshot behavior](https://www.postgresql.org/docs/18/app-pgdump.html)
- [PostgreSQL restore input and archive listing](https://www.postgresql.org/docs/18/app-pgrestore.html)
- [Redis background saves](https://redis.io/docs/latest/commands/bgsave/)
- [Redis persistence status fields](https://redis.io/docs/latest/commands/info/)
- [OCI volume backup storage, encryption and restore behavior](https://docs.oracle.com/en-us/iaas/Content/Block/Concepts/blockvolumebackups.htm)
- [OCI Always Free allocation and combined backup count](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
- [OCI custom backup-policy schedules](https://docs.oracle.com/en-us/iaas/Content/Block/Tasks/create-schedule-bv-volume-backup-policy.htm)
- [OCI Block Volume quotas](https://docs.oracle.com/en-us/iaas/Content/Quotas/Concepts/resourcequotas_topic-Block_Volume_Quotas.htm)
