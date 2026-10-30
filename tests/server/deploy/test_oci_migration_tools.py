"""Failure-oriented tests for offline migration tools; no live systems or secrets."""
import importlib.util
import io
import json
from pathlib import Path
import stat
import subprocess
import sys
import tarfile
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[3]
DEPLOY = ROOT / "src/server/deploy/oci"


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, DEPLOY / filename)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


bundle = module("migration_bundle", "migration-bundle.py")
environment = module("prepare_environment", "prepare-environment.py")


class OfflineMigrationTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.directory = Path(self.temporary.name)

    def tearDown(self):
        self.temporary.cleanup()

    def redis_archive(self, filename="dump.rdb", member_type=tarfile.REGTYPE):
        path = self.directory / "redis-20260917T012725Z.tar.gz"
        with tarfile.open(path, "w:gz") as archive:
            entry = tarfile.TarInfo(filename)
            entry.type = member_type
            entry.linkname = "/tmp/should-not-be-followed" if member_type == tarfile.SYMTYPE else ""
            payload = b"REDIS0012test-fixture-not-a-real-rdb"
            entry.size = len(payload) if member_type == tarfile.REGTYPE else 0
            archive.addfile(entry, io.BytesIO(payload) if entry.size else None)
        return path

    def backup_manifest(self):
        postgres = self.directory / "postgres-20260917T012725Z.dump"
        postgres.write_bytes(b"PGDMPtest-fixture-not-a-real-dump")
        redis = self.redis_archive()
        data = {
            "schemaVersion": 1,
            "backupId": "20260917T012725Z",
            "purpose": "rehearsal-only",
            "artifacts": bundle.inspect_pair(self.directory, postgres.name, redis.name),
        }
        manifest = self.directory / "manifest.json"
        manifest.write_text(json.dumps(data))
        return manifest, postgres, redis

    def test_checksum_change_is_rejected_before_restore(self):
        manifest, postgres, _ = self.backup_manifest()
        bundle.verify(manifest)
        postgres.write_bytes(postgres.read_bytes() + b"corruption")
        with self.assertRaisesRegex(ValueError, "checksum mismatch"):
            bundle.verify(manifest)

    def test_archive_path_traversal_and_symlinks_rejected(self):
        for filename, kind in [("../dump.rdb", tarfile.REGTYPE), ("dump.rdb", tarfile.SYMTYPE)]:
            with self.subTest(filename=filename, kind=kind):
                path = self.redis_archive(filename, kind)
                with tarfile.open(path, "r:gz") as archive, self.assertRaises(ValueError):
                    bundle.rdb_member(archive)

    def test_manifest_cannot_reference_outside_directory(self):
        manifest, _, _ = self.backup_manifest()
        data = json.loads(manifest.read_text())
        data["artifacts"]["postgres"]["file"] = "../outside.dump"
        manifest.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "plain filename"):
            bundle.verify(manifest)

    def test_nonempty_target_is_never_overwritten(self):
        manifest, _, _ = self.backup_manifest()
        target = self.directory / "target"
        target.mkdir()
        existing = target / "appendonly.aof"
        existing.write_bytes(b"existing-data")
        result = subprocess.run(
            [sys.executable, str(DEPLOY / "migration-bundle.py"), "stage-rdb", str(manifest), "--empty-directory", str(target)],
            capture_output=True, text=True,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(existing.read_bytes(), b"existing-data")
        self.assertFalse((target / "dump.rdb").exists())

    def test_staging_copies_raw_rdb_with_private_permissions(self):
        manifest, _, _ = self.backup_manifest()
        target = self.directory / "target"
        target.mkdir()
        result = subprocess.run(
            [sys.executable, str(DEPLOY / "migration-bundle.py"), "stage-rdb", str(manifest), "--empty-directory", str(target)],
            capture_output=True, text=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((target / "dump.rdb").read_bytes(), b"REDIS0012test-fixture-not-a-real-rdb")
        self.assertEqual(stat.S_IMODE((target / "dump.rdb").stat().st_mode), 0o600)

    def test_environment_merge_preserves_literal_shell_text_and_precedence(self):
        base = self.directory / "base.env"
        policy = self.directory / "policy.env"
        marker = self.directory / "must-not-exist"
        secret = f'$(touch {marker})`echo hello`$DOLLARS#literal'
        base.write_text('ASPNETCORE_ENVIRONMENT="Production"\nAuthentication__Mode="AppsInTossLogin"\nSecret="' + secret + '"\nPlayTickets__DailyBaseTickets="1"\n')
        policy.write_text('PlayTickets__DailyBaseTickets="3"\n')
        output = self.directory / "runtime.env"
        result = subprocess.run(
            [sys.executable, str(DEPLOY / "prepare-environment.py"), "merge", "--output", str(output), str(base), str(policy)],
            capture_output=True, text=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"Secret={secret}\n", output.read_text())
        self.assertIn("PlayTickets__DailyBaseTickets=3\n", output.read_text())
        self.assertNotIn(secret, result.stdout + result.stderr)
        self.assertFalse(marker.exists())
        self.assertEqual(stat.S_IMODE(output.stat().st_mode), 0o600)

    def test_complex_systemd_escapes_fail_closed(self):
        source = self.directory / "source.env"
        source.write_text('SECRET="ambiguous\\nvalue"\n')
        with self.assertRaisesRegex(ValueError, "manual conversion"):
            environment.read_environment(source)

    def test_existing_secret_is_never_overwritten(self):
        target = self.directory / "runtime.env"
        target.write_text("original")
        with self.assertRaises(FileExistsError):
            environment.write_new(target, "replacement")
        self.assertEqual(target.read_text(), "original")


if __name__ == "__main__":
    unittest.main()
