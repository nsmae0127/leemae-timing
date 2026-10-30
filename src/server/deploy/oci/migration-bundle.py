#!/usr/bin/env python3
"""Checksum and safely stage an existing Timing PostgreSQL/RDB backup pair offline.

No source connection, subprocess, database mutation, deletion or secret output.
Checksums establish transfer integrity, not application-level data equivalence.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tarfile


def sha256(path):
    with Path(path).open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def artifact_path(directory, name):
    if not isinstance(name, str) or not name or Path(name).name != name or name in (".", ".."):
        raise ValueError("Manifest artifact must be a plain filename")
    path = directory / name
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"Expected a regular artifact file: {name}")
    return path


def rdb_member(archive):
    members = archive.getmembers()
    # Existing AWS backup-data.sh emits exactly one regular RDB, no directories.
    if len(members) != 1 or not members[0].isfile():
        raise ValueError("Redis archive must contain exactly one regular RDB file")
    member = members[0]
    if Path(member.name).name != member.name or not member.name.endswith(".rdb"):
        raise ValueError("Redis archive paths are not accepted")
    if not 9 <= member.size <= 1024 * 1024 * 1024:
        raise ValueError("RDB size is outside the migration budget (9 bytes to 1 GiB)")
    with archive.extractfile(member) as source:
        if not re.fullmatch(rb"REDIS[0-9]{4}", source.read(9)):
            raise ValueError("Redis archive has no valid RDB header")
    return member


def inspect_pair(directory, postgres, redis):
    paths = [artifact_path(directory, name) for name in (postgres, redis)]
    with paths[0].open("rb") as source:
        if source.read(5) != b"PGDMP":
            raise ValueError("Postgres backup must be a pg_dump custom archive")
    with tarfile.open(paths[1], "r:gz") as archive:
        rdb_member(archive)
    return {
        "postgres": {"file": postgres, "bytes": paths[0].stat().st_size, "sha256": sha256(paths[0])},
        "redis": {"file": redis, "bytes": paths[1].stat().st_size, "sha256": sha256(paths[1])},
    }


def verify(manifest_path):
    manifest_path = Path(manifest_path)
    data = json.loads(manifest_path.read_text())
    if data.get("schemaVersion") != 1:
        raise ValueError("Unsupported manifest schema")
    actual = inspect_pair(manifest_path.parent, data["artifacts"]["postgres"]["file"], data["artifacts"]["redis"]["file"])
    if actual != data["artifacts"]:
        raise ValueError("Backup size/checksum mismatch: do not restore")
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("create")
    create.add_argument("--directory", type=Path, required=True)
    create.add_argument("--backup-id", required=True)
    create.add_argument("--source-redis-version", required=True)
    create.add_argument("--source-postgres-version", required=True)
    create.add_argument("--source-release", required=True)
    create.add_argument("--writes-frozen-at", help="Operator-attested UTC timestamp; omit for a rehearsal")
    check = commands.add_parser("verify")
    check.add_argument("manifest", type=Path)
    extract = commands.add_parser("stage-rdb")
    extract.add_argument("manifest", type=Path)
    extract.add_argument("--empty-directory", type=Path, required=True)
    args = parser.parse_args()
    if args.command == "create":
        if not re.fullmatch(r"[0-9]{8}T[0-9]{6}Z", args.backup_id):
            raise ValueError("Expected UTC backup ID YYYYMMDDTHHMMSSZ")
        frozen_at = args.writes_frozen_at
        if frozen_at is not None:
            parsed = datetime.fromisoformat(frozen_at.replace("Z", "+00:00"))
            if parsed.utcoffset() is None or parsed.utcoffset().total_seconds() != 0:
                raise ValueError("writes-frozen-at must include UTC timezone")
        data = {
            "schemaVersion": 1,
            "createdAtUtc": datetime.now(timezone.utc).isoformat(),
            "backupId": args.backup_id,
            "sourceRelease": args.source_release,
            "sourceRedisVersion": args.source_redis_version,
            "sourcePostgresVersion": args.source_postgres_version,
            "writesFrozenAtUtc": frozen_at,
            "purpose": "final-candidate" if frozen_at else "rehearsal-only",
            "artifacts": inspect_pair(args.directory, f"postgres-{args.backup_id}.dump", f"redis-{args.backup_id}.tar.gz"),
        }
        destination = args.directory / f"manifest-{args.backup_id}.json"
        fd = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as output:
            json.dump(data, output, indent=2)
            output.write("\n")
        print(f"Created {destination.name}: {data['purpose']}")
    else:
        data = verify(args.manifest)
        if args.command == "verify":
            print(f"Verified both complete artifacts: {data['backupId']} ({data['purpose']})")
        else:
            target = args.empty_directory
            if target.is_symlink() or not target.is_dir() or any(target.iterdir()):
                raise ValueError("Redis target must already exist and be completely empty")
            path = artifact_path(args.manifest.parent, data["artifacts"]["redis"]["file"])
            with tarfile.open(path, "r:gz") as archive:
                member = rdb_member(archive)
                fd = os.open(target / "dump.rdb", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, "wb") as output, archive.extractfile(member) as source:
                    shutil.copyfileobj(source, output)
            print("Staged a complete RDB; original TTLs retained. Run redis-check-rdb before startup.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, tarfile.TarError) as error:
        print(f"error: {error}", file=sys.stderr)
        sys.exit(1)
