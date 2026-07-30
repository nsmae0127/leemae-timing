from __future__ import annotations

import subprocess
import unittest
from pathlib import Path


REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
AUDIT_HELPER = (
    REPOSITORY_ROOT
    / "deploy"
    / "aws"
    / "timing-prod-preserve-day-ticket-audit.sh"
)


class PreserveDayTicketAuditTests(unittest.TestCase):
    def test_redis_crlf_is_normalized_before_topology_and_role_checks(self) -> None:
        source = AUDIT_HELPER.read_text(encoding="utf-8")

        self.assertIn(
            'INFO cluster 2>/dev/null | tr -d \'\\r\'',
            source,
        )
        self.assertIn(
            'grep -Eq \'^cluster_enabled:0$\'',
            source,
        )
        self.assertIn(
            '"${redis_cli[@]}" ROLE 2>/dev/null |\n'
            "    tr -d '\\r' |",
            source,
        )

        regression = r"""
set -euo pipefail
cluster_info="$(
  printf '# Cluster\r\ncluster_enabled:0\r\n' |
    tr -d '\r'
)"
printf '%s\n' "$cluster_info" | grep -Eq '^cluster_enabled:0$'
redis_role="$(
  printf 'master\r\n0\r\n' |
    tr -d '\r' |
    awk 'NR == 1 { print; exit }'
)"
test "$redis_role" = master
"""
        subprocess.run(
            ["bash", "-c", regression],
            check=True,
            text=True,
            capture_output=True,
        )


if __name__ == "__main__":
    unittest.main()
