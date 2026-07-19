from __future__ import annotations

import importlib.util
import os
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo


REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
MODULE_PATH = REPOSITORY_ROOT / "scripts" / "timing_daily_report.py"
SPEC = importlib.util.spec_from_file_location("timing_daily_report", MODULE_PATH)
assert SPEC is not None and SPEC.loader is not None
daily_report = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = daily_report
SPEC.loader.exec_module(daily_report)


class TimingDailyReportTests(unittest.TestCase):
    def test_previous_day_uses_korean_calendar(self) -> None:
        utc = ZoneInfo("UTC")
        before_korean_midnight = datetime(2026, 7, 19, 14, 59, tzinfo=utc)
        after_korean_midnight = datetime(2026, 7, 19, 15, 1, tzinfo=utc)

        self.assertEqual(
            "20260718",
            daily_report.previous_korean_day(before_korean_midnight),
        )
        self.assertEqual(
            "20260719",
            daily_report.previous_korean_day(after_korean_midnight),
        )

    def test_redis_connection_parser_keeps_secret_out_of_settings_repr_fields(self) -> None:
        settings = daily_report.parse_redis_connection(
            "127.0.0.1:6380,password=private-value,defaultDatabase=3,ssl=true"
        )

        self.assertEqual("127.0.0.1", settings.host)
        self.assertEqual(6380, settings.port)
        self.assertEqual(3, settings.database)
        self.assertTrue(settings.use_tls)
        self.assertEqual("private-value", settings.password)
        self.assertNotIn("private-value", repr(settings))

    def test_email_header_injection_is_rejected(self) -> None:
        with self.assertRaises(daily_report.ReportError):
            daily_report.validate_email_address(
                "owner@example.com\nBcc: attacker@example.com",
                "recipient",
            )

    def test_stage_report_distinguishes_reached_users_from_round_counts(self) -> None:
        report = self.sample_report()
        report.stage_reached_users[101] = 3
        report.counters["story.stage.101.started"] = 7
        report.counters["story.stage.101.enriched"] = 5
        report.counters["story.stage.101.clear"] = 4

        text = daily_report.build_plain_text(report)

        self.assertIn("도달 인원은 해당 날짜에 접속한 사용자", text)
        self.assertIn("101 튜토리얼 | 3 | 7 | 4 | 80.0%", text)

    def test_unavailable_analytics_are_never_rendered_as_zero(self) -> None:
        report = self.sample_report()
        report.analytics_status = "analytics_not_available"
        report.counters.clear()

        text = daily_report.build_plain_text(report)

        self.assertIn("[확인 필요]", daily_report.report_title(report))
        self.assertIn("시작/완료 판수: - / - (-)", text)
        self.assertIn("공유 보상 지급: -", text)

    def test_failed_smtp_does_not_create_success_marker(self) -> None:
        report = self.sample_report()
        with tempfile.TemporaryDirectory() as temporary_directory:
            environment = {
                "TIMING_REPORT_ENABLED": "true",
                "TIMING_REPORT_STATE_DIR": temporary_directory,
            }
            with (
                mock.patch.dict(os.environ, environment, clear=True),
                mock.patch.object(daily_report, "collect_report", return_value=report),
                mock.patch.object(
                    daily_report,
                    "send_report",
                    side_effect=daily_report.ReportError("SMTP failed."),
                ),
            ):
                exit_code = daily_report.main(["--day", "20260719"])

            self.assertEqual(1, exit_code)
            self.assertFalse(
                (Path(temporary_directory) / "delivery" / "20260719.json").exists()
            )

    def test_success_marker_prevents_duplicate_delivery(self) -> None:
        report = self.sample_report()
        with tempfile.TemporaryDirectory() as temporary_directory:
            environment = {
                "TIMING_REPORT_ENABLED": "true",
                "TIMING_REPORT_STATE_DIR": temporary_directory,
            }
            with (
                mock.patch.dict(os.environ, environment, clear=True),
                mock.patch.object(daily_report, "collect_report", return_value=report),
                mock.patch.object(daily_report, "send_report") as send_report,
            ):
                first_exit_code = daily_report.main(["--day", "20260719"])
                second_exit_code = daily_report.main(["--day", "20260719"])

            self.assertEqual(0, first_exit_code)
            self.assertEqual(0, second_exit_code)
            send_report.assert_called_once()
            self.assertTrue(
                (Path(temporary_directory) / "delivery" / "20260719.json").exists()
            )

    def test_ambiguous_smtp_delivery_blocks_automatic_retry(self) -> None:
        report = self.sample_report()
        with tempfile.TemporaryDirectory() as temporary_directory:
            environment = {
                "TIMING_REPORT_ENABLED": "true",
                "TIMING_REPORT_STATE_DIR": temporary_directory,
            }

            def ambiguous_send(_report, _plain, _html, _environment, before_data):
                before_data()
                raise daily_report.ReportError("ambiguous")

            with (
                mock.patch.dict(os.environ, environment, clear=True),
                mock.patch.object(daily_report, "collect_report", return_value=report),
                mock.patch.object(
                    daily_report,
                    "send_report",
                    side_effect=ambiguous_send,
                ) as send_report,
            ):
                first_exit_code = daily_report.main(["--day", "20260719"])
                second_exit_code = daily_report.main(["--day", "20260719"])

            self.assertEqual(1, first_exit_code)
            self.assertEqual(1, second_exit_code)
            send_report.assert_called_once()
            marker = Path(temporary_directory) / "delivery" / "20260719.json"
            self.assertEqual(
                "unknown",
                daily_report.json.loads(marker.read_text(encoding="utf-8"))["status"],
            )

    @staticmethod
    def sample_report():
        return daily_report.DailyReport(
            day_id="20260719",
            generated_at=datetime(2026, 7, 20, 9, 5, tzinfo=ZoneInfo("Asia/Seoul")),
            stages=[daily_report.StageDefinition(101, "튜토리얼")],
            readiness_status="ready",
            release_id="release-test",
            dependency="redis+postgres+mtls",
            redis_status="available",
            analytics_status="available",
            daily_active_users=4,
            daily_round_users=3,
            leaderboard_status="available",
            leaderboard_participants=2,
            leaderboard_best_score_ms=12.345,
            point_awards=daily_report.PointAwards(
                "available",
                2,
                2,
                180,
                1,
                2,
            ),
        )


if __name__ == "__main__":
    unittest.main()
