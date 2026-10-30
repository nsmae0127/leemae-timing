# OCI daily report migration

This preserves the existing AWS report and scheduler. It never schedules an extra
manual delivery. The captured 2026-09-17 AWS script uses Python standard library,
Redis8 `redis-cli`, TLS/CA certificates and Asia/Seoul zone data; it does **not**
read PostgreSQL. Its actual unit loads only `redis-connection` and `smtp-password`.
Do not mount an unused PostgreSQL credential or the game's complete secret env.

## Exact source and runtime

Build `Dockerfile` only in an allowlisted context containing the captured AWS
`/usr/local/lib/timing/timing_daily_report.py`, the deployed release's `stages.json`,
and `report-source-manifest.json`. The Dockerfile verifies both hashes, parses the
script and checks Redis CLI/Python/CA/timezone dependencies without running a report.
It uses a dedicated report image based on pinned official Redis8; there is no
BitSage image/runtime dependency and no permanent extra worker process.

The prepared source hashes are:

- Report: `fa944b9a21a7a9010b2bcb00c2db4453c1699e4bc8e9e0441d069905317e24a0`
- Stages: `38c2a79695ecc6091468f08cd8e7c2b34f758e755094f40be503edaccd4042ce`
- Stage release: `20260917T012725Z-c95c1162895e-clean`

The exact AWS timer is copied unchanged: 09:05, 09:20, 10:05 and 12:05 Asia/Seoul,
`Persistent=true`. Later slots are existing retries; successful delivery markers
suppress duplicates. Do not replace the timer with a new cadence.

## Restore configuration and delivery state before enabling

1. Stop/disable the AWS timer and stop its oneshot service before copying final
   report state. Verify no old report sender remains. Copy the complete
   `/var/lib/timing-daily-report` directory, including every `delivery/*.json`,
   temporary/lock files, and all `sent`, `sending` and `unknown` statuses. Preserve
   the existing timer stamp `/var/lib/systemd/timers/stamp-timing-daily-report.timer`
   if present. Never delete/replace ambiguous statuses or pass `--force`.
2. Create/inspect a dedicated OCI `timing-report` user/group. Set numeric UID/GID in
   the external deployment.env. Restore state at `/var/lib/timing-daily-report`,
   assign it recursively to that user/group, protect directories with 0700 and files
   with 0600. Do not restore over an already running report's state directory.
3. Create root-only `/etc/timing/oci-report` and copy deployment.env.example there
   as deployment.env, mode0600. Set verified image identity, dedicated UID/GID and
   actual Timing Docker network (inspect; the expected default is timing-prod_timing).
4. Merge the captured effective AWS report environment in its actual load order:
   `/opt/timing/current-prod/prod.env` followed by `/etc/timing/daily-report.env`.
   Use the sibling `prepare-environment.py` read_environment parser as data, without
   shell source/eval. Keep only all `TIMING_REPORT_*` settings and
   `GameAnalytics__KeyPrefix`/`Leaderboard__KeyPrefix` read by this exact report.
   Write literal raw dotenv values to runtime.env, root:root0600. Preserve recipients,
   sender, SMTP host/port/security/username, enabled flag, and both source key prefixes.
   Compose overrides only state/stage/readiness paths for the container.
5. Copy the exact SMTP credential bytes to smtp-password under that directory.
   For redis-connection retain the source report username/password, database and
   options, replacing only the endpoint with `redis:6379`. If a named report ACL
   user existed on AWS, preserve that ACL explicitly in target Redis before enabling
   the report; RDB migration does not transport ACL configuration. Do not blindly
   retain localhost or an AWS endpoint. The captured production target retains the
   source default Redis password, but verify the actual report connection separately.
6. Both mounted credential source files must be owned by report UID/GID and mode0400.
   Local Compose secrets do not change file ownership. The root-only host parent can
   remain0700 because Docker mounts the individual files into `/run/secrets`.
   Runtime environment itself is read by root Docker and is not mounted in the report.
7. Install compose.yaml under `/opt/timing/report/compose.yaml` and the new systemd
   service under `/etc/systemd/system/timing-daily-report.service`. Install the exact
   captured timer, preserving its name and optional timer stamp. No Docker socket or
   host DB ports are exposed inside the report container. It joins only Timing's
   network and reaches `redis:6379` plus `app:8080/health/ready` and the configured SMTP.

The script writes a `sending` marker before SMTP transmission, turns ambiguous
failures into `unknown`, and writes `sent` only on SMTP acceptance. Container bind
mount the **whole state directory**, so atomic marker replacements and report.lock
continue working. Separate AWS/OCI filesystem locks cannot prevent duplicate emails;
the source scheduler/sender must remain stopped before the target is enabled.

## Validation and scheduler activation

Use Compose `config --quiet` with external env; do not print expanded config.
Verify the loaded immutable image, image hash manifest, container credential read
permissions and restored marker hashes without invoking the report. Check runtime
Redis namespace/DB/password parity privately. A dry-run still reads live Redis and
readiness, so it is not part of offline validation and is not required to install.

Use `systemd-analyze verify` for the installed service/timer and confirm the existing
Timing app/network/data services are healthy before enabling the timer. Do not run
`systemctl start timing-daily-report.service`, Compose run, `--day`, `--force` or a
manual send as a migration smoke test. Start only the preserved timer after the
source timer is disabled, state/config are verified, and normal migration gates pass.
`Persistent=true` can catch up when enabled; copied delivery markers remain the
existing authority for whether an email is already sent or ambiguous.

The host oneshot invokes Docker as root, but the report runs as its dedicated
nonroot UID with read-only image, dropped capabilities, 192MiB memory limit,
no restart policy, and only its state bind writable. A timeout explicitly stops
its named container so no detached sender is left behind. No report starts from
plain `docker compose up`; the scheduled service profile is opt-in.
