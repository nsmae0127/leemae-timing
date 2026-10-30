# Timing OCI application updates

Production runs on OCI `168.107.10.139` in Compose project `timing-prod`.
Use this procedure for a reviewed **application-image-only** release. Permanent
QA is retired; functional testing uses Apps in Toss. AWS application deployment
scripts are historical and must not be run against the compatibility proxy.

This document is an operator procedure, not an automated deployment or a record
that a new image has been deployed. Run only the described Timing operations.
An application recreation briefly disconnects WebSockets; allow a maintenance
window and verify client reconnect behavior.

## Preconditions and image preparation

- Review a complete source revision and run the release's server/client tests as
  appropriate. Do not build the shared Desktop worktree's unrelated pending changes.
  Build a committed snapshot or a separately reviewed, hash-recorded source bundle.
- Verify backward compatibility with the previous image: startup migrations,
  Redis formats/namespaces, rewards, background settlement and client protocol.
  This procedure does not support a migration that requires reverting database data.
- Confirm a recent completed backup, off-host preservation and a successful restore
  rehearsal using the [backup guide](../../../../docs/guides/operations/oci-production-backups.md).
  Keep existing backup generations, secrets, mTLS files and previous image available.
- Build on a verified local/dedicated builder, **not the shared one-core OCI host**.
  Use the OCI Dockerfile and its adjacent `Dockerfile.dockerignore`, repository-root
  build context and `--platform linux/arm64`. Give each release a new, never-reused
  image tag such as `timing-server:oci-<reviewed-release-id>`. Example on the builder:

```bash
# Run from the isolated, reviewed source directory on the verified builder.
# Set the release tag and an explicitly verified local/dedicated Docker context.
test -n "${TIMING_NEW_IMAGE:?Set the reviewed release image tag}"
test -n "${TIMING_BUILD_CONTEXT:?Set the verified build context}"
docker --context "$TIMING_BUILD_CONTEXT" build --platform linux/arm64 \
  -f src/server/deploy/oci/Dockerfile -t "$TIMING_NEW_IMAGE" .
docker --context "$TIMING_BUILD_CONTEXT" image inspect --format '{{.Os}}/{{.Architecture}} {{.Id}}' "$TIMING_NEW_IMAGE"
docker --context "$TIMING_BUILD_CONTEXT" image save --output timing-app-image.tar "$TIMING_NEW_IMAGE"
shasum -a 256 timing-app-image.tar > timing-app-image.tar.sha256
```

Record the source revision/hash, successful tests, image architecture and archive
SHA256 together. Transfer the archive and checksum using the established private
operator connection into a new root-owned 0700 directory on OCI:
`/var/backups/timing/app-updates/<update-id>/`. The archive contains application
code, not production environment files. Do not copy a Docker socket or production
credentials into the builder. On OCI, verify `sha256sum -c` against the reviewed
checksum before `docker image load --input ...`. The tag must be new on OCI too;
do not overwrite a tag used by an active or rollback image. Loading does not start
an application. Record the loaded OCI image ID and confirm `linux/arm64`.

## Establish the existing production target

Run the following in one root Bash session on the existing OCI host. The paths
below are the deployed paths; neither the data-directory suffix nor database
images should be copied from an example file.

```bash
set -euo pipefail
umask 077
# Read deployed interpolation values, not stale operator-shell overrides.
unset TIMING_APP_IMAGE TIMING_REDIS_IMAGE TIMING_POSTGRES_IMAGE TIMING_POSTGRES_DB
unset TIMING_SECRET_DIR TIMING_DATA_DIR TIMING_HTTP_PORT TIMING_NETWORK_SUBNET TIMING_NETWORK_GATEWAY
unset COMPOSE_FILE COMPOSE_PROFILES COMPOSE_PROJECT_NAME COMPOSE_REMOVE_ORPHANS
timing_deploy=/opt/timing/oci-migration/deploy
timing_env=/etc/timing/oci-prod/deployment.env
timing_update_id="$(date -u +%Y%m%dT%H%M%SZ)"
timing_state="/var/backups/timing/app-updates/$timing_update_id"
mkdir -p /var/backups/timing/app-updates
mkdir -m 0700 "$timing_state"
exec 9>/run/lock/timing-app-update.lock
flock -n 9
d() {
  /usr/bin/env -u DOCKER_CONTEXT -u DOCKER_HOST \
    /usr/bin/docker --host unix:///var/run/docker.sock "$@" </dev/null
}
dc() {
  d compose --project-name timing-prod --env-file "$timing_env" \
    --file "$timing_deploy/compose.yaml" --profile serve "$@"
}
dc config --quiet
timing_old_container="$(dc ps --quiet app)"
test -n "$timing_old_container"
test "$(d inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$timing_old_container")" = timing-prod
test "$(d inspect --format '{{index .Config.Labels "com.docker.compose.service"}}' "$timing_old_container")" = app
test "$(d inspect --format '{{.State.Health.Status}}' "$timing_old_container")" = healthy
timing_old_image="$(d inspect --format '{{.Image}}' "$timing_old_container")"
timing_rollback_tag="timing-server:rollback-$timing_update_id"
if d image inspect "$timing_rollback_tag" >/dev/null 2>&1; then
  printf '%s\n' 'Rollback tag already exists; choose a new update ID.' >&2
  exit 1
fi
d image tag "$timing_old_image" "$timing_rollback_tag"
printf '%s\n' "$timing_rollback_tag" > "$timing_state/rollback-image.txt"
printf '%s\n' "$timing_old_image" > "$timing_state/previous-image-id.txt"
cp -p "$timing_env" "$timing_state/deployment.before.env"
chmod 0600 "$timing_state/deployment.before.env"
timing_data_state() {
  for timing_service in postgres redis; do
    timing_container="$(dc ps --quiet "$timing_service")"
    test -n "$timing_container"
    test "$(d inspect --format '{{.State.Health.Status}}' "$timing_container")" = healthy
    d inspect --format '{{.Id}} {{.State.StartedAt}}' "$timing_container"
  done
}
timing_data_state > "$timing_state/data.before.txt"
```

Only one operator may update this stack; do not overlap deployment with a restore
or another image operation. Record the current PostgreSQL/Redis container IDs and
start times, and confirm BitSage/Sonamu health before proceeding. These containers
must remain unchanged. Do not run a second candidate connected to the live stores:
application startup performs migrations/seeding and runs background work.

Set `TIMING_NEW_IMAGE` in this root session to the reviewed tag already loaded on
OCI. Verify its architecture and record its immutable local image ID:

```bash
test -n "${TIMING_NEW_IMAGE:?Set the reviewed image already loaded on OCI}"
test "$(d image inspect --format '{{.Os}}/{{.Architecture}}' "$TIMING_NEW_IMAGE")" = linux/arm64
timing_new_image_id="$(d image inspect --format '{{.Id}}' "$TIMING_NEW_IMAGE")"
printf '%s\n' "$timing_new_image_id" > "$timing_state/target-image-id.txt"
printf '%s\n' "$TIMING_NEW_IMAGE" > "$timing_state/target-image.txt"
```

## Replace only the application image

Define this helper in the same root shell. It changes exactly the
`TIMING_APP_IMAGE` assignment, writes an exclusive temporary file with mode0600,
and atomically replaces the deployed interpolation file. It does not evaluate
that file as shell code or print its contents.

```bash
set_timing_image() {
  python3 - "$timing_env" "$1" <<'PY'
import os, pathlib, re, sys, tempfile
path = pathlib.Path(sys.argv[1])
image = sys.argv[2]
assert path == pathlib.Path('/etc/timing/oci-prod/deployment.env')
assert not path.is_symlink() and path.is_file()
assert re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:/@-]{0,254}', image)
lines = path.read_text().splitlines(keepends=True)
assert sum(line.startswith('TIMING_APP_IMAGE=') for line in lines) == 1
updated = ''.join('TIMING_APP_IMAGE=' + image + '\n' if line.startswith('TIMING_APP_IMAGE=') else line for line in lines)
fd, pending = tempfile.mkstemp(prefix='.app-image-', dir=path.parent)
try:
    with os.fdopen(fd, 'w') as output:
        os.fchmod(output.fileno(), 0o600)
        output.write(updated)
        output.flush()
        os.fsync(output.fileno())
    os.replace(pending, path)
finally:
    if os.path.exists(pending):
        os.unlink(pending)
PY
}
set_timing_image "$TIMING_NEW_IMAGE"
dc config --quiet
```

Then recreate **only `app`**, without dependency recreation, pulls or builds:

```bash
dc up -d --no-deps --no-build --pull never --force-recreate \
  --wait --wait-timeout 120 app
timing_new_container="$(dc ps --quiet app)"
test "$(d inspect --format '{{.Image}}' "$timing_new_container")" = "$timing_new_image_id"
test "$(d inspect --format '{{.State.Health.Status}}' "$timing_new_container")" = healthy
curl --fail --silent --show-error --max-time 10 \
  http://127.0.0.1:5091/health/ready > "$timing_state/readiness-local.json"
curl --fail --silent --show-error --max-time 15 \
  https://prod.168.107.10.139.sslip.io/health/ready > "$timing_state/readiness-public.json"
timing_data_state > "$timing_state/data.after.txt"
cmp -s "$timing_state/data.before.txt" "$timing_state/data.after.txt"
```

If any configuration, startup, image-identity or readiness check fails, go directly
to the rollback below; do not repeat `up` without understanding the failure. A
failed `--wait` leaves the new application in place and does not roll it back.

Inspect readiness privately: status must be `ready`, dependencies must still be
Redis/PostgreSQL/mTLS, and gameplay/reward/admission policy must match the approved
production settings. The existing `Deployment__ReleaseId` can be pinned in the
runtime environment; its health response is **not proof of a new image**. The
container image-ID comparison above is required. Changing release metadata is a
separate reviewed configuration change, not permission to replace runtime.env.

Recheck the unchanged data-service IDs/start times and existing BitSage/Sonamu
health. Validate both Toss origins, WebSocket reconnect/start/stop, existing-user
login/progress and idempotent reward behavior in Apps in Toss. While the old AWS
URL is supported, test its proxy path to the same OCI backend too. Retain the
image IDs and aggregate results in the private update directory.

## Roll back the application, preserving current data

Use the same shell variables/functions, or reopen a root session, redefine `d`,
`dc` and `set_timing_image` as above, including `timing_deploy`, `timing_env`, the
environment cleanup and `set -euo pipefail`. Set `timing_state` to the saved update
directory. Acquire the same operator lock if reopening the session. Never select
a rollback directory by an unreviewed wildcard or restore the whole old env file.

```bash
timing_rollback_tag="$(cat "$timing_state/rollback-image.txt")"
timing_previous_image_id="$(cat "$timing_state/previous-image-id.txt")"
test "$(d image inspect --format '{{.Id}}' "$timing_rollback_tag")" = "$timing_previous_image_id"
set_timing_image "$timing_rollback_tag"
dc config --quiet
dc up -d --no-deps --no-build --pull never --force-recreate \
  --wait --wait-timeout 120 app
timing_restored_container="$(dc ps --quiet app)"
test "$(d inspect --format '{{.Image}}' "$timing_restored_container")" = "$timing_previous_image_id"
test "$(d inspect --format '{{.State.Health.Status}}' "$timing_restored_container")" = healthy
curl --fail --silent --show-error --max-time 15 \
  https://prod.168.107.10.139.sslip.io/health/ready > "$timing_state/readiness-rollback.json"
```

This restores application code only. It does not restore PostgreSQL, Redis,
sequence values, tickets or user progress to an earlier time. Keep the live data
directory and database images unchanged. If schema/data compatibility failed,
stop this procedure and prepare a separate recovery plan with a write freeze;
never silently overwrite current user data with a backup or restart the stale AWS
writer. Do not use `compose down`, `down -v`, unqualified `up`, `--remove-orphans`,
Docker daemon restarts, image/volume pruning, or commands targeting BitSage/Sonamu.

## References

- [Compose up: service selection, no-deps, wait and pull/build controls](https://docs.docker.com/reference/cli/docker/compose/up/)
- [Docker image save](https://docs.docker.com/reference/cli/docker/image/save/)
- [Docker image load](https://docs.docker.com/reference/cli/docker/image/load/)
