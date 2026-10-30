"""The retired deployment entry point must fail before any external command."""
from pathlib import Path
import shlex
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = [ROOT / "scripts" / name for name in (
    "deploy-aws-prod-update.sh", "deploy-aws-prod.sh", "deploy-aws-qa.sh",
    "deploy-aws-daily-report.sh", "install-aws-prod-mtls.sh",
)]


class RetiredAwsUpdateTests(unittest.TestCase):
    def test_every_legacy_action_exits_before_build_or_network_even_with_old_overrides(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            marker = directory / "external-command-was-run"
            for command in ("dirname", "git", "dotnet", "docker", "ssh", "scp", "curl", "rsync"):
                spy = directory / command
                spy.write_text("#!/bin/sh\nprintf called >> " + shlex.quote(str(marker)) + "\nexit 97\n")
                spy.chmod(0o700)
            environment = {
                "PATH": str(directory),
                "TIMING_AWS_HOST": "must-not-connect.invalid",
                "TIMING_SKIP_TESTS": "true",
                "TIMING_SKIP_BACKUP": "true",
                "TIMING_ALLOW_DIRTY_DEPLOY": "true",
                "TIMING_ALLOW_AWS_RECOVERY": "true",
            }
            actions = [[], ["--help"], ["prepare"], ["invalid"]]
            actions += [[action, "reviewed-release", "--confirm-release", "reviewed-release"]
                        for action in ("cutover", "discard", "rollback")]
            actions += [["cutover-preserve-day", "reviewed-release", "--confirm-release", "reviewed-release", "--confirm-kst-day", "20260917"]]
            for script in SCRIPTS:
                for arguments in actions:
                    with self.subTest(script=script.name, arguments=arguments):
                        result = subprocess.run(["/bin/bash", str(script), *arguments], env=environment,
                                                stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=5)
                        self.assertEqual(result.returncode, 78)
                        self.assertIn("retired", result.stderr)
                        self.assertIn("src/server/deploy/oci/", result.stderr)
                        self.assertEqual(result.stdout, "")
                        self.assertFalse(marker.exists(), "A retired action invoked an external command")


if __name__ == "__main__":
    unittest.main()
