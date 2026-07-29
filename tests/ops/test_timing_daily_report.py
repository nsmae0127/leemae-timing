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
        report.counters.update(
            {
                "story.stage.101.started": 10,
                "story.stage.101.completed": 8,
                "story.stage.101.enriched": 7,
                "story.stage.101.clear": 5,
                "story.stage.101.stars.3": 2,
            }
        )

        text = daily_report.build_plain_text(report)

        self.assertIn("활성 도달은 해당 날짜에 접속한 사용자", text)
        self.assertIn("101 튜토리얼 | 3 | 10 | 80.0% | 50.0% | 28.6%", text)

    def test_unavailable_analytics_are_never_rendered_as_zero(self) -> None:
        report = self.sample_report()
        report.analytics_status = "analytics_not_available"
        report.counters.clear()

        text = daily_report.build_plain_text(report)

        self.assertIn("[확인 필요]", daily_report.report_title(report))
        self.assertIn("시작/완료 판수: - / - (-)", text)
        self.assertIn("공유 티켓 지급: -", text)

    def test_email_omits_operations_and_star_milestone_sections(self) -> None:
        report = self.sample_report()
        report.counters.update(
            {
                "ticket.share.granted": 4,
                "ticket.ad.granted": 7,
                "ticket.star_milestone.granted": 99,
            }
        )

        plain_text = daily_report.build_plain_text(report)
        html_text = daily_report.build_html(report)

        for rendered in (plain_text, html_text):
            self.assertNotIn("운영 상태", rendered)
            self.assertNotIn("별 마일스톤", rendered)
            self.assertIn("공유 티켓 지급", rendered)
            self.assertIn("광고 티켓 지급", rendered)
            self.assertIn("4장", rendered)
            self.assertIn("7장", rendered)
            self.assertNotIn("99", rendered)

    def test_current_catalog_includes_world_four_and_stage_140(self) -> None:
        stages = daily_report.load_stages(
            REPOSITORY_ROOT / "src" / "client" / "public" / "data" / "stages.json"
        )

        self.assertGreaterEqual(len(stages), 40)
        self.assertTrue({1, 2, 3, 4}.issubset({stage.world_id for stage in stages}))
        self.assertEqual(101, stages[0].stage_id)
        self.assertIn(140, {stage.stage_id for stage in stages})
        self.assertEqual(
            10,
            sum(stage.world_id == 4 for stage in stages),
        )

    def test_stage_report_groups_rows_by_world(self) -> None:
        report = self.sample_report()
        report.stages.append(
            daily_report.StageDefinition(4, "시간의 균열", 131, "균열의 입구")
        )

        plain_text = daily_report.build_plain_text(report)
        html_text = daily_report.build_html(report)

        self.assertIn("월드 1 · 감각의 각성", plain_text)
        self.assertIn("월드 4 · 시간의 균열", plain_text)
        self.assertIn("월드 4 · 시간의 균열", html_text)
        self.assertIn("<th colspan='6'>", html_text)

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
            stages=[
                daily_report.StageDefinition(
                    1,
                    "감각의 각성",
                    101,
                    "튜토리얼",
                )
            ],
            readiness_status="ready",
            release_id="release-test",
            redis_status="available",
            analytics_status="available",
            daily_active_users=4,
            daily_round_users=3,
            leaderboard_status="available",
            leaderboard_participants=2,
            leaderboard_best_score_ms=12.345,
        )


if __name__ == "__main__":
    unittest.main()
