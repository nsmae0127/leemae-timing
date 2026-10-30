#!/usr/bin/env python3
"""Export Timing's online data stores without stopping any application.

Publishes three complete private generations. PostgreSQL and Redis snapshots are
individually consistent, taken at different times: never a coordinated write freeze.
Uses only the local Docker socket and the timing-prod Compose project.
"""
import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import re
import resource
import shutil
import stat
import subprocess
import sys
import tempfile
import time


PROJECT = "timing-prod"
RETAIN = 3
MAX_ARTIFACT = 1024 ** 3
MIN_FREE = 4 * 1024 ** 3
MARKER = ".timing-production-backup"
MARKER_TEXT = "timing-prod-online-v1\n"
GENERATION = re.compile(r"online-([0-9]{8}T[0-9]{6}Z)")
SPEC = importlib.util.spec_from_file_location("migration_bundle", Path(__file__).with_name("migration-bundle.py"))
bundle = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bundle)

INSPECT = ('{"id":{{json .Id}},"imageId":{{json .Image}},"image":{{json .Config.Image}},'
           '"project":{{json (index .Config.Labels "com.docker.compose.project")}},'
           '"service":{{json (index .Config.Labels "com.docker.compose.service")}},'
           '"running":{{json .State.Running}},"startedAt":{{json .State.StartedAt}},'
           '"health":{{if .State.Health}}{{json .State.Health.Status}}{{else}}null{{end}}}')
REDIS_AUTH = 'export REDISCLI_AUTH="$(cat /run/secrets/redis_password)"; '
PG_DUMP = 'exec pg_dump --username=timing_admin --dbname="$POSTGRES_DB" --format=custom --no-owner --no-privileges --lock-wait-timeout=5s'
PG_VERSION = 'exec psql -X -qAt --username=timing_admin --dbname="$POSTGRES_DB" --set=ON_ERROR_STOP=1 --command="SHOW server_version;"'
REDIS_ARCHIVE = '''set -eu
umask 077
snapshot=$(mktemp -d /data/.timing-online-backup.XXXXXX)
trap 'rm -f -- "$snapshot/dump.rdb"; rmdir -- "$snapshot"' EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
cp -- /data/dump.rdb "$snapshot/dump.rdb"
redis-check-rdb "$snapshot/dump.rdb" >/dev/null 2>&1
tar -C "$snapshot" -czf - dump.rdb
'''


class BackupError(Exception):
    pass


def utc_now():
    return datetime.now(timezone.utc)


def timestamp():
    return utc_now().isoformat()


def private_directory(path, create=False):
    path = Path(path)
    if not path.is_absolute() or path.resolve() != path:
        raise BackupError("Use an absolute backup directory without symlink components")
    if create:
        path.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
        raise BackupError("Backup directory must be owned by the operator and mode 0700")
    return path


def private_file(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o600:
        raise BackupError("Backup files must be regular, operator-owned and mode 0600")


@contextmanager
def backup_lock(directory):
    descriptor = os.open(directory / ".backup.lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        private_file(directory / ".backup.lock")
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise BackupError("Another Timing production backup is active") from error
        yield
    finally:
        os.close(descriptor)


def limit_output_file():
    # Applies only to the child Docker CLI writing the artifact, not its daemon or
    # any running container. Single-threaded POSIX worker; never changes host limits.
    _, hard = resource.getrlimit(resource.RLIMIT_FSIZE)
    ceiling = MAX_ARTIFACT if hard == resource.RLIM_INFINITY else min(MAX_ARTIFACT, hard)
    resource.setrlimit(resource.RLIMIT_FSIZE, (ceiling, ceiling))


class Compose:
    def __init__(self, compose_file, env_file, docker="/usr/bin/docker"):
        for path in (compose_file, env_file):
            if not Path(path).is_absolute() or not Path(path).is_file():
                raise BackupError("Compose and deployment env files must be existing absolute paths")
        self.docker = [docker, "--host", "unix:///var/run/docker.sock"]
        self.prefix = self.docker + ["compose", "--project-name", PROJECT, "--env-file", str(env_file), "--file", str(compose_file)]
        self.environment = {key: value for key, value in os.environ.items()
                            if not key.startswith(("DOCKER_", "COMPOSE_", "TIMING_"))}

    def run(self, command, operation, output=None, input_file=None, timeout=45):
        try:
            result = subprocess.run(
                command, stdin=input_file if input_file is not None else subprocess.DEVNULL,
                stdout=output if output is not None else subprocess.PIPE,
                stderr=subprocess.PIPE, env=self.environment, timeout=timeout,
                check=False, preexec_fn=limit_output_file if hasattr(output, "fileno") else None,
            )
        except (OSError, subprocess.TimeoutExpired) as error:
            # Docker/SQL/Redis diagnostics can contain credentials or data. Do not
            # put raw stderr, command output, env values or exception strings in logs.
            raise BackupError(f"{operation} could not complete; no generation was accepted") from error
        if result.returncode:
            raise BackupError(f"{operation} failed (exit {result.returncode}); no generation was accepted")
        return result.stdout or b""

    def execute(self, service, args, operation, output=None, input_file=None, timeout=45):
        if service not in ("postgres", "redis"):
            raise BackupError("Backup execution is restricted to Timing data services")
        # A Docker exec client's timeout alone does not kill its process inside the
        # container. Bound that process too, leaving time for TERM/KILL and cleanup.
        inner_timeout = max(1, timeout - 15)
        return self.run(self.prefix + ["exec", "-T", service, "timeout", "-k", "5", str(inner_timeout)] + args,
                        operation, output, input_file, timeout)

    def identities(self):
        identities = {}
        for service in ("postgres", "redis"):
            raw = self.run(self.prefix + ["ps", "--quiet", service], "Container lookup").decode().strip()
            if not re.fullmatch(r"[0-9a-f]{64}", raw):
                raise BackupError("Exactly one running container is required for each Timing data service")
            item = json.loads(self.run(self.docker + ["inspect", "--format", INSPECT, raw], "Container identity check"))
            if (item.get("id") != raw or item.get("project") != PROJECT or item.get("service") != service
                    or item.get("running") is not True or item.get("health") != "healthy"):
                raise BackupError("Timing data services must have matching labels and healthy running state")
            identities[service] = item
        return identities

    def redis(self, *args):
        # All commands/arguments are fixed by this script; no interpolated shell input.
        allowed = {("INFO", "server"), ("INFO", "persistence"), ("BGSAVE", "SCHEDULE")}
        if args not in allowed:
            raise BackupError("Redis backup command is not permitted")
        return self.execute("redis", ["sh", "-ec", REDIS_AUTH + "exec redis-cli --no-auth-warning --raw " + " ".join(args)],
                            "Redis snapshot operation").decode()


def redis_info(text):
    return dict(line.strip().split(":", 1) for line in text.splitlines() if line.strip() and not line.startswith("#") and ":" in line)


def fresh_redis_snapshot(compose, monotonic=time.monotonic, sleep=time.sleep):
    deadline = monotonic() + 300
    # Avoid overlapping forks with a running RDB/AOF rewrite. This is a wait only;
    # the app keeps writing, and a busy instance makes the backup fail closed.
    while True:
        state = redis_info(compose.redis("INFO", "persistence"))
        if (state.get("rdb_bgsave_in_progress") == "0" and state.get("aof_rewrite_in_progress") == "0"
                and state.get("aof_rewrite_scheduled", "0") == "0"):
            break
        if monotonic() >= deadline:
            raise BackupError("Redis persistence remained busy; no generation was accepted")
        sleep(2)
    previous_saves = int(state["rdb_saves"])
    reply = compose.redis("BGSAVE", "SCHEDULE").strip()
    if reply not in ("Background saving started", "Background saving scheduled"):
        raise BackupError("Redis did not accept a fresh background snapshot")
    while monotonic() < deadline:
        state = redis_info(compose.redis("INFO", "persistence"))
        if state.get("rdb_bgsave_in_progress") == "0" and int(state["rdb_saves"]) > previous_saves:
            if state.get("rdb_last_bgsave_status") != "ok":
                raise BackupError("Fresh Redis snapshot failed; no generation was accepted")
            return
        sleep(2)
    raise BackupError("Fresh Redis snapshot timed out; no generation was accepted")


def sync_directory(directory):
    descriptor = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def write_private(path, content):
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "wb") as output:
        output.write(content)
        output.flush()
        os.fsync(output.fileno())


def verify_generation(directory):
    match = GENERATION.fullmatch(directory.name)
    if not match:
        raise BackupError("Unrecognized backup generation")
    backup_id = match[1]
    private_directory(directory)
    names = {MARKER, f"manifest-{backup_id}.json", f"postgres-{backup_id}.dump", f"redis-{backup_id}.tar.gz"}
    if {item.name for item in directory.iterdir()} != names:
        raise BackupError("Generation contains missing or unexpected files; retention refused")
    for name in names:
        private_file(directory / name)
    if (directory / MARKER).read_text() != MARKER_TEXT:
        raise BackupError("Generation ownership marker does not match; retention refused")
    data = bundle.verify(directory / f"manifest-{backup_id}.json")
    if (data.get("backupId") != backup_id or data.get("purpose") != "online-production-backup"
            or data.get("project") != PROJECT or data.get("writesFrozenAtUtc") is not None):
        raise BackupError("Generation is not an owned online production backup; retention refused")
    if data["artifacts"]["postgres"]["file"] != f"postgres-{backup_id}.dump" or data["artifacts"]["redis"]["file"] != f"redis-{backup_id}.tar.gz":
        raise BackupError("Generation artifact names do not match its ID")
    return data


def complete_generations(directory):
    generations = sorted(item for item in directory.iterdir() if GENERATION.fullmatch(item.name))
    for item in generations:
        verify_generation(item)
    return generations


def prune(directory):
    generations = complete_generations(directory)
    for item in generations[:-RETAIN]:
        # No recursive deletion: never follow a link or delete unexpected contents.
        verify_generation(item)
        # An interrupted deletion must not turn a partial old generation into a
        # recognized complete-generation candidate and block all future backups.
        retired = directory / (".online-retired-" + item.name.removeprefix("online-"))
        if retired.exists() or retired.is_symlink():
            raise BackupError("Retired generation path already exists; inspect it privately")
        item.rename(retired)
        sync_directory(directory)
        for child in retired.iterdir():
            child.unlink()
        retired.rmdir()
    sync_directory(directory)


def export_file(path, action):
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "wb") as output:
        action(output)
        output.flush()
        os.fsync(output.fileno())
    if not 0 < path.stat().st_size <= MAX_ARTIFACT:
        raise BackupError("Backup artifact is empty or exceeds the 1 GiB export budget")


def create_backup(compose, directory, now=None):
    directory = private_directory(directory, create=True)
    with backup_lock(directory):
        existing = complete_generations(directory)
        backup_id = (now or utc_now()).strftime("%Y%m%dT%H%M%SZ")
        final = directory / f"online-{backup_id}"
        if final.exists() or (existing and final.name <= existing[-1].name):
            raise BackupError("Backup timestamp must be later than every existing generation")
        if shutil.disk_usage(directory).free < MIN_FREE:
            raise BackupError("At least 4 GiB free disk is required before starting a backup")
        initial = compose.identities()
        redis_before = redis_info(compose.redis("INFO", "server"))
        if not redis_before.get("run_id") or not redis_before.get("redis_version"):
            raise BackupError("Redis process identity/version is unavailable")
        pg_version = compose.execute("postgres", ["sh", "-ec", PG_VERSION], "PostgreSQL version check").decode().strip()
        if not re.fullmatch(r"[0-9][0-9A-Za-z .()+:~_-]{0,200}", pg_version):
            raise BackupError("PostgreSQL version response is invalid")
        with tempfile.TemporaryDirectory(prefix=".online-staging-", dir=directory) as temporary:
            staging = Path(temporary)
            os.chmod(staging, 0o700)
            pg_path = staging / f"postgres-{backup_id}.dump"
            redis_path = staging / f"redis-{backup_id}.tar.gz"
            intervals = {"postgres": {"startedAtUtc": timestamp()}}
            export_file(pg_path, lambda output: compose.execute("postgres", ["sh", "-ec", PG_DUMP], "PostgreSQL custom dump", output=output, timeout=630))
            intervals["postgres"]["completedAtUtc"] = timestamp()
            with pg_path.open("rb") as source:
                compose.execute("postgres", ["pg_restore", "--list"], "PostgreSQL archive validation", input_file=source, output=subprocess.DEVNULL, timeout=135)
            intervals["redis"] = {"startedAtUtc": timestamp()}
            fresh_redis_snapshot(compose)
            export_file(redis_path, lambda output: compose.execute("redis", ["sh", "-ec", REDIS_ARCHIVE], "Redis RDB validation and archive", output=output, timeout=150))
            intervals["redis"]["completedAtUtc"] = timestamp()
            redis_after = redis_info(compose.redis("INFO", "server"))
            if redis_after.get("run_id") != redis_before["run_id"] or compose.identities() != initial:
                raise BackupError("A data container/process changed during backup; pair was rejected")
            data = {
                "schemaVersion": 1, "backupId": backup_id, "createdAtUtc": timestamp(),
                "purpose": "online-production-backup", "project": PROJECT,
                "writesFrozenAtUtc": None,
                "consistency": "Separate online snapshots; no cross-store atomicity or write freeze",
                "captureIntervals": intervals,
                "sourceRedisVersion": redis_before["redis_version"], "sourcePostgresVersion": pg_version,
                "sourceImages": {service: {"reference": info["image"], "id": info["imageId"]} for service, info in initial.items()},
                "artifacts": bundle.inspect_pair(staging, pg_path.name, redis_path.name),
            }
            manifest = staging / f"manifest-{backup_id}.json"
            write_private(manifest, (json.dumps(data, indent=2) + "\n").encode())
            write_private(staging / MARKER, MARKER_TEXT.encode())
            bundle.verify(manifest)
            sync_directory(staging)
            staging.rename(final)
            sync_directory(directory)
            # TemporaryDirectory tolerates its old name no longer existing.
        verify_generation(final)
        prune(directory)
        return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compose-file", type=Path, default=Path(__file__).resolve().with_name("compose.yaml"))
    parser.add_argument("--env-file", type=Path, default=Path("/etc/timing/oci-prod/deployment.env"))
    parser.add_argument("--backup-root", type=Path, default=Path("/srv/timing/backups/online"))
    args = parser.parse_args()
    os.umask(0o077)
    result = create_backup(Compose(args.compose_file, args.env_file), args.backup_root)
    sizes = result["artifacts"]
    print(f"Timing online backup complete: {result['backupId']}; PostgreSQL {sizes['postgres']['bytes']} bytes; Redis {sizes['redis']['bytes']} bytes; retention {RETAIN} complete sets")


if __name__ == "__main__":
    try:
        main()
    except BackupError as error:
        print(f"error: {error}", file=sys.stderr)
        sys.exit(1)
    except Exception:
        # Unknown errors can contain user data or secret values. Return a failure
        # without a traceback; inspect private artifacts and service state locally.
        print("error: Timing backup validation or local I/O failed; inspect privately; no unverified generation may be restored", file=sys.stderr)
        sys.exit(1)
