"""Failure-path verification of production backups; no Docker engine or real data."""
from datetime import datetime, timedelta, timezone
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[3]
DEPLOY = ROOT / "src/server/deploy/oci"
SPEC = importlib.util.spec_from_file_location("production_backup", DEPLOY / "production-backup.py")
backup = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(backup)
NOW = datetime(2026, 9, 17, 18, 0, tzinfo=timezone.utc)


class FakeCompose:
    def __init__(self, fail=None):
        self.fail = fail
        self.calls = []
        self.identities_count = 0
        self.saved = False

    def identities(self):
        self.identities_count += 1
        result = {service: {"image": f"{service}:pinned", "imageId": "sha256:fixture", "startedAt": "same-start"}
                  for service in ("postgres", "redis")}
        if self.fail == "restart" and self.identities_count > 1:
            result["postgres"]["startedAt"] = "different-start"
        return result

    def redis(self, *args):
        self.calls.append(("redis", args))
        if args == ("INFO", "server"):
            return "redis_version:8.0.5\r\nrun_id:fixture-process\r\n"
        if args == ("INFO", "persistence"):
            return ("rdb_bgsave_in_progress:0\r\naof_rewrite_in_progress:0\r\naof_rewrite_scheduled:0\r\n"
                    f"rdb_saves:{int(self.saved)}\r\nrdb_last_bgsave_status:ok\r\n")
        if args == ("BGSAVE", "SCHEDULE"):
            self.saved = True
            return "Background saving started\n"
        raise AssertionError(args)

    def execute(self, service, args, operation, output=None, input_file=None, timeout=45):
        self.calls.append((service, args, input_file))
        if self.fail == operation:
            raise backup.BackupError("simulated export failure")
        if operation == "PostgreSQL version check":
            return b"18.3 (Debian 18.3-1.pgdg13+1)\n"
        if operation == "PostgreSQL custom dump":
            output.write(b"PGDMPfixture-not-a-real-database")
        elif operation == "PostgreSQL archive validation":
            assert input_file.read(5) == b"PGDMP"
            assert output == subprocess.DEVNULL
        elif operation == "Redis RDB validation and archive":
            payload = b"REDIS0012fixture-not-a-real-database"
            with tarfile.open(fileobj=output, mode="w:gz") as archive:
                member = tarfile.TarInfo("dump.rdb")
                member.size = len(payload)
                archive.addfile(member, io.BytesIO(payload))
        else:
            raise AssertionError(operation)
        return b""


class ProductionBackupTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve() / "backups"
        self.root.mkdir(mode=0o700)
        self.disk = patch.object(backup.shutil, "disk_usage", return_value=type("Usage", (), {"free": 20 * 1024 ** 3})())
        self.disk.start()

    def tearDown(self):
        self.disk.stop()
        self.temp.cleanup()

    def create(self, offset=0, fail=None):
        return backup.create_backup(FakeCompose(fail), self.root, NOW + timedelta(days=offset))

    def generations(self):
        return sorted(item for item in self.root.iterdir() if item.name.startswith("online-"))

    def test_verified_private_pair_is_online_not_frozen_and_has_both_intervals(self):
        compose = FakeCompose()
        result = backup.create_backup(compose, self.root, NOW)
        self.assertEqual(result["purpose"], "online-production-backup")
        self.assertIsNone(result["writesFrozenAtUtc"])
        self.assertEqual(set(result["captureIntervals"]), {"postgres", "redis"})
        self.assertEqual(set(result["artifacts"]), {"postgres", "redis"})
        generation = self.generations()[0]
        self.assertEqual(backup.verify_generation(generation), result)
        self.assertEqual(stat.S_IMODE(generation.stat().st_mode), 0o700)
        for item in generation.iterdir():
            self.assertEqual(stat.S_IMODE(item.stat().st_mode), 0o600)
        self.assertIn(("redis", ("BGSAVE", "SCHEDULE")), compose.calls)

    def test_fourth_success_keeps_only_three_complete_generations(self):
        for day in range(4):
            self.create(day)
        self.assertEqual([path.name for path in self.generations()], [f"online-202609{day}T180000Z" for day in (18, 19, 20)])
        self.assertFalse(any(item.name.startswith(".online-staging-") for item in self.root.iterdir()))

    def test_failure_before_publication_preserves_all_previous_complete_sets(self):
        for day in range(3):
            self.create(day)
        original = {str(path): path.read_bytes() for generation in self.generations() for path in generation.iterdir()}
        for operation in ("PostgreSQL custom dump", "PostgreSQL archive validation", "Redis RDB validation and archive", "restart"):
            with self.subTest(operation=operation), self.assertRaises(backup.BackupError):
                self.create(3, fail=operation)
            self.assertEqual(original, {str(path): path.read_bytes() for generation in self.generations() for path in generation.iterdir()})
            self.assertFalse(any(item.name.startswith(".online-staging-") for item in self.root.iterdir()))

    def test_corrupt_existing_generation_stops_before_docker_or_retention(self):
        self.create()
        archive = next(self.generations()[0].glob("postgres-*.dump"))
        archive.write_bytes(archive.read_bytes() + b"corruption")
        compose = FakeCompose()
        with self.assertRaisesRegex(ValueError, "checksum mismatch"):
            backup.create_backup(compose, self.root, NOW + timedelta(days=1))
        self.assertEqual(compose.calls, [])
        self.assertEqual(len(self.generations()), 1)

    def test_unowned_and_symlink_generations_are_never_pruned(self):
        self.create()
        generation = self.generations()[0]
        (generation / "unexpected-user-file").write_text("keep")
        with self.assertRaisesRegex(backup.BackupError, "unexpected"):
            self.create(1)
        self.assertTrue((generation / "unexpected-user-file").exists())
        (generation / "unexpected-user-file").unlink()
        outside = self.root.parent / "outside"
        outside.mkdir(mode=0o700)
        link = self.root / "online-20200101T000000Z"
        link.symlink_to(outside, target_is_directory=True)
        with self.assertRaises(backup.BackupError):
            self.create(1)
        self.assertTrue(outside.is_dir())
        self.assertTrue(link.is_symlink())

    def test_other_backups_are_untouched(self):
        original = self.root / "postgres-source-final.dump"
        original.write_bytes(b"original")
        for day in range(4):
            self.create(day)
        self.assertEqual(original.read_bytes(), b"original")

    def test_duplicate_or_backwards_clock_never_replaces_generation(self):
        self.create()
        for day in (0, -1):
            with self.assertRaisesRegex(backup.BackupError, "timestamp"):
                self.create(day)
        self.assertEqual(len(self.generations()), 1)

    def test_lock_prevents_parallel_snapshots(self):
        with backup.backup_lock(self.root), self.assertRaisesRegex(backup.BackupError, "active"):
            self.create()

    def test_low_disk_fails_before_starting_snapshot(self):
        compose = FakeCompose()
        with patch.object(backup.shutil, "disk_usage", return_value=type("Usage", (), {"free": 1024})()), self.assertRaisesRegex(backup.BackupError, "4 GiB"):
            backup.create_backup(compose, self.root, NOW)
        self.assertEqual(compose.calls, [])

    def test_public_or_symlink_backup_root_rejected(self):
        self.root.chmod(0o755)
        with self.assertRaises(backup.BackupError):
            self.create()
        self.root.chmod(0o700)
        link = self.root.parent / "linked"
        link.symlink_to(self.root, target_is_directory=True)
        with self.assertRaises(backup.BackupError):
            backup.create_backup(FakeCompose(), link, NOW)

    def test_busy_or_failed_redis_snapshot_never_accepted(self):
        compose = FakeCompose()
        compose.redis = lambda *args: "rdb_bgsave_in_progress:1\naof_rewrite_in_progress:0\nrdb_saves:1\n"
        ticks = iter((0, 301))
        with self.assertRaisesRegex(backup.BackupError, "busy"):
            backup.fresh_redis_snapshot(compose, monotonic=lambda: next(ticks), sleep=lambda _: None)
        responses = iter(("rdb_bgsave_in_progress:0\naof_rewrite_in_progress:0\nrdb_saves:1\n",
                          "Background saving started\n",
                          "rdb_bgsave_in_progress:0\nrdb_saves:2\nrdb_last_bgsave_status:err\n"))
        compose.redis = lambda *args: next(responses)
        with self.assertRaisesRegex(backup.BackupError, "failed"):
            backup.fresh_redis_snapshot(compose)

    def test_same_second_lastsave_cannot_substitute_for_new_save_counter(self):
        compose = FakeCompose()
        responses = iter(("rdb_bgsave_in_progress:0\naof_rewrite_in_progress:0\nrdb_saves:1\n",
                          "Background saving started\n",
                          "rdb_bgsave_in_progress:0\nrdb_saves:1\nrdb_last_bgsave_status:ok\n"))
        compose.redis = lambda *args: next(responses)
        ticks = iter((0, 1, 301))
        with self.assertRaisesRegex(backup.BackupError, "timed out"):
            backup.fresh_redis_snapshot(compose, monotonic=lambda: next(ticks), sleep=lambda _: None)

    def test_interrupted_pruning_does_not_poison_future_complete_generations(self):
        for day in range(4):
            with patch.object(backup, "prune"):
                self.create(day)
        real_unlink = Path.unlink
        def interrupted_unlink(path, *args, **kwargs):
            if path.parent.name.startswith(".online-retired-"):
                raise OSError("simulated interrupted deletion")
            return real_unlink(path, *args, **kwargs)
        with patch.object(Path, "unlink", interrupted_unlink), self.assertRaises(OSError):
            backup.prune(self.root)
        self.assertEqual(len(backup.complete_generations(self.root)), 3)
        self.create(4)
        self.assertEqual(len(backup.complete_generations(self.root)), 3)


class DockerBoundaryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.compose_file = self.root / "compose.yaml"
        self.env_file = self.root / "deployment.env"
        self.compose_file.write_text("placeholder")
        self.env_file.write_text("placeholder")

    def tearDown(self):
        self.temp.cleanup()

    def test_exports_close_stdin_and_fix_local_project_and_socket(self):
        with patch.dict(os.environ, {"DOCKER_HOST": "tcp://wrong-server:1234", "COMPOSE_PROJECT_NAME": "bitsage", "TIMING_DATA_DIR": "/wrong"}):
            compose = backup.Compose(self.compose_file, self.env_file)
        with patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 0, b"ok", b"")) as run:
            compose.execute("postgres", ["pg_dump"], "test")
        command = run.call_args.args[0]
        self.assertEqual(command[:3], ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock"])
        self.assertEqual(command[command.index("--project-name") + 1], "timing-prod")
        self.assertIn("-T", command)
        self.assertEqual(command[command.index("exec") + 3], "timeout")
        self.assertEqual(run.call_args.kwargs["stdin"], subprocess.DEVNULL)
        for name in ("DOCKER_HOST", "COMPOSE_PROJECT_NAME", "TIMING_DATA_DIR"):
            self.assertNotIn(name, run.call_args.kwargs["env"])

    def test_validation_input_is_explicit_and_error_output_is_not_leaked(self):
        compose = backup.Compose(self.compose_file, self.env_file)
        source = io.BytesIO(b"PGDMP")
        with patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 1, b"sensitive-data", b"sensitive-secret")) as run:
            with self.assertRaises(backup.BackupError) as caught:
                compose.execute("postgres", ["pg_restore", "--list"], "Archive check", input_file=source)
        self.assertIs(run.call_args.kwargs["stdin"], source)
        self.assertNotIn("sensitive", str(caught.exception))

    def test_execution_cannot_target_app_or_other_projects(self):
        compose = backup.Compose(self.compose_file, self.env_file)
        for name in ("app", "bitsage", "sonamu", "web", "bot"):
            with self.assertRaises(backup.BackupError):
                compose.execute(name, ["sh"], "invalid")
        with self.assertRaises(backup.BackupError):
            compose.redis("FLUSHALL")

    def test_unhealthy_or_mislabelled_container_refused(self):
        compose = backup.Compose(self.compose_file, self.env_file)
        container_id = "a" * 64
        for label, health in (("bitsage", "healthy"), ("timing-prod", "unhealthy")):
            with self.subTest(label=label, health=health):
                data = {"id": container_id, "project": label, "service": "postgres", "running": True, "health": health}
                with patch.object(compose, "run", side_effect=[container_id.encode(), json.dumps(data).encode()]), self.assertRaises(backup.BackupError):
                    compose.identities()


if __name__ == "__main__":
    unittest.main()
