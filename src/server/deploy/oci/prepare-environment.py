#!/usr/bin/env python3
"""Offline, no-eval conversion of simple systemd EnvironmentFile assignments."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import sys


def read_environment(path):
    values = {}
    for number, line in enumerate(Path(path).read_text().splitlines(), 1):
        line = line.strip()
        if not line or line.startswith(("#", ";")):
            continue
        key, separator, value = line.partition("=")
        if not separator or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key):
            raise ValueError(f"{path}:{number}: unsupported assignment")
        value = value.strip()
        if value.startswith(("'", '"')):
            quote = value[0]
            if len(value) < 2 or value[-1] != quote:
                raise ValueError(f"{path}:{number}: incomplete quoted value")
            value = value[1:-1]
            if quote in value:
                raise ValueError(f"{path}:{number}: compound quoting needs manual conversion")
        # Reject complex systemd escapes instead of silently changing a secret.
        if "\\" in value or "\x00" in value:
            raise ValueError(f"{path}:{number}: escapes/multiline values need manual conversion")
        values[key] = value
    return values


def write_new(path, value):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as output:
        output.write(value)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    merge = commands.add_parser("merge")
    merge.add_argument("--output", required=True, type=Path)
    merge.add_argument("files", nargs="+", type=Path)
    acl = commands.add_parser("redis-acl")
    acl.add_argument("--password-file", required=True, type=Path)
    acl.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    if args.command == "merge":
        values = {}
        for path in args.files:
            values.update(read_environment(path))
        # Match real systemd load order: secrets, deployed release, policy override.
        if values.get("ASPNETCORE_ENVIRONMENT") != "Production":
            raise ValueError("Expected the effective Production environment")
        if values.get("Authentication__Mode") != "AppsInTossLogin":
            raise ValueError("Expected production AppsInTossLogin authentication")
        write_new(args.output, "".join(f"{key}={value}\n" for key, value in sorted(values.items())))
        print(f"Exported {len(values)} settings to a new protected file; values not displayed.")
    else:
        password = args.password_file.read_bytes()
        if password.endswith(b"\n"):
            password = password[:-1]
        if not password or b"\n" in password or b"\r" in password or b"\0" in password:
            raise ValueError("Expected one nonempty password without CR/NUL characters")
        digest = hashlib.sha256(password).hexdigest()
        write_new(args.output, f"user default reset on #{digest} ~* &* +@all\n")
        print("Created Redis ACL file without displaying the password.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError) as error:
        print(f"error: {error}", file=sys.stderr)
        sys.exit(1)
