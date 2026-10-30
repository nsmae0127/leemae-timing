#!/usr/bin/env python3
"""Read-only Redis data/expiry inventory. Prints aggregate hashes, never keys/values.

Run with writers frozen and the same future --compare-at-ms on both databases.
Keys naturally expiring at/before that timestamp are counted separately, excluded
from comparison hashes. Hashes cover every remaining key, canonical value and
absolute expiry; unsupported data types fail rather than pretending equivalence.
"""
import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import socket
import sys
import time


class Redis:
    def __init__(self, host, port, password, timeout):
        self.socket = socket.create_connection((host, port), timeout=timeout)
        self.reader = self.socket.makefile("rb")
        self.command("AUTH", password)

    def response(self):
        line = self.reader.readline(1024 * 1024)
        if not line.endswith(b"\r\n"):
            raise ValueError("Incomplete or oversized Redis response")
        kind, payload = line[:1], line[1:-2]
        if kind == b"+":
            return payload
        if kind == b"-":
            raise ValueError("Redis refused an inventory command (response suppressed)")
        if kind == b":":
            return int(payload)
        if kind == b"$":
            size = int(payload)
            if size == -1:
                return None
            if not 0 <= size <= 64 * 1024 * 1024:
                raise ValueError("Bulk value exceeds the 64MiB inspection budget")
            result = self.reader.read(size + 2)
            if len(result) != size + 2 or not result.endswith(b"\r\n"):
                raise ValueError("Incomplete Redis bulk response")
            return result[:-2]
        if kind == b"*":
            count = int(payload)
            if not 0 <= count <= 500000:
                raise ValueError("Array exceeds the inspection budget")
            return [self.response() for _ in range(count)]
        raise ValueError("Unsupported Redis response format")

    def command(self, *args):
        parts = [item if isinstance(item, bytes) else str(item).encode() for item in args]
        self.socket.sendall(b"*" + str(len(parts)).encode() + b"\r\n" + b"".join(
            b"$" + str(len(item)).encode() + b"\r\n" + item + b"\r\n" for item in parts))
        return self.response()

    def close(self):
        self.reader.close()
        self.socket.close()


def hash_value(value):
    digest = hashlib.sha256()
    def add(item):
        if isinstance(item, (list, tuple)):
            digest.update(b"a" + str(len(item)).encode() + b":")
            for part in item:
                add(part)
        else:
            item = item if isinstance(item, bytes) else str(item).encode()
            digest.update(b"b" + str(len(item)).encode() + b":" + item)
    add(value)
    return digest.digest()


def canonical_value(client, key, kind):
    if kind == b"string":
        return client.command("GET", key)
    if kind == b"list":
        return client.command("LRANGE", key, 0, -1)
    if kind == b"set":
        return sorted(client.command("SMEMBERS", key))
    if kind == b"hash":
        items = client.command("HGETALL", key)
        if items:
            field_expiries = client.command("HPEXPIRETIME", key, "FIELDS", len(items) // 2, *items[0::2])
            if any(expiry != -1 for expiry in field_expiries):
                raise ValueError("Hash field expiry requires an extended canonical reader before comparison")
        return sorted(zip(items[0::2], items[1::2]))
    if kind == b"zset":
        return client.command("ZRANGE", key, 0, -1, "WITHSCORES")
    raise ValueError("Unsupported Redis data type; add a canonical reader before comparing")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=6379)
    parser.add_argument("--password-file", type=Path, required=True)
    parser.add_argument("--compare-at-ms", type=int, required=True)
    parser.add_argument("--namespace-prefix", action="append", default=[])
    parser.add_argument("--max-keys", type=int, default=100000)
    parser.add_argument("--max-seconds", type=int, default=120)
    args = parser.parse_args()
    started = time.monotonic()
    password = args.password_file.read_bytes().removesuffix(b"\n")
    client = Redis(args.host, args.port, password, 5)
    prefixes = sorted((x.encode() for x in args.namespace_prefix), key=len, reverse=True)
    def check_budget():
        if time.monotonic() - started > args.max_seconds:
            raise ValueError("Inventory time budget exceeded; no partial output published")
        if time.time_ns() // 1000000 >= args.compare_at_ms:
            raise ValueError("Comparison timestamp elapsed; choose the same future timestamp for both stores")
    try:
        check_budget()
        database_count = int(client.command("CONFIG", "GET", "databases")[1])
        if not 1 <= database_count <= 64:
            raise ValueError("Logical database count exceeds the 64-database budget")
        results = []
        total_keys = 0
        for database in range(database_count):
            client.command("SELECT", database)
            cursor, keys = b"0", set()
            while True:
                cursor, batch = client.command("SCAN", cursor, "COUNT", 1000)
                keys.update(batch)
                check_budget()
                if total_keys + len(keys) > args.max_keys:
                    raise ValueError("Key inspection budget exceeded; no partial output published")
                if cursor == b"0":
                    break
            total_keys += len(keys)
            groups = defaultdict(lambda: {"records": [], "types": defaultdict(int), "persistent": 0})
            expiring = disappeared = 0
            for key in keys:
                check_budget()
                expiry = client.command("PEXPIRETIME", key)
                if expiry == -2:
                    disappeared += 1
                    continue
                if 0 <= expiry <= args.compare_at_ms:
                    expiring += 1
                    continue
                kind = client.command("TYPE", key)
                if kind == b"none":
                    disappeared += 1
                    continue
                value = canonical_value(client, key, kind)
                if client.command("PEXPIRETIME", key) != expiry:
                    raise ValueError("Key expiry changed during inventory; freeze writers before retrying")
                namespace = next((prefix.decode() for prefix in prefixes if key.startswith(prefix)), "<other>")
                group = groups[namespace]
                group["records"].append(hash_value([key, kind, expiry, value]))
                group["types"][kind.decode()] += 1
                group["persistent"] += int(expiry == -1)
            summaries = []
            for namespace, group in sorted(groups.items()):
                summaries.append({"namespace": namespace, "keys": len(group["records"]),
                    "persistentKeys": group["persistent"], "types": dict(group["types"]),
                    "keysValuesAbsoluteExpirySha256": hashlib.sha256(b"".join(sorted(group["records"]))).hexdigest()})
            results.append({"database": database, "groups": summaries,
                "expiresAtOrBeforeComparison": expiring, "disappearedDuringScan": disappeared})
        check_budget()
        print(json.dumps({"schemaVersion": 1, "compareAtMs": args.compare_at_ms,
            "comparison": "Compare groups; expiration observation counts may differ naturally",
            "databases": results}, sort_keys=True, indent=2))
    finally:
        client.close()


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, IndexError, TypeError) as error:
        print(f"error: {error}", file=sys.stderr)
        sys.exit(1)
