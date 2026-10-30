import importlib.util
import json
import pathlib
import unittest
from datetime import datetime
from unittest.mock import patch

PATH = pathlib.Path(__file__).resolve().parents[3] / "src/server/deploy/ios/report-metrics.py"
spec = importlib.util.spec_from_file_location("ios_metrics", PATH)
report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(report)
NOW = datetime(2026, 10, 30, 12, tzinfo=report.KST)


class Source:
    retention_days = 90

    def __init__(self, counters=None, kind="hash", enabled=True, ttl=500):
        self.counters, self.kind, self.enabled, self.ttl = counters, kind, enabled, ttl
        self.calls = []

    def settings_and_stages(self):
        return self.enabled, [101, 102]

    def redis(self, command, key):
        self.calls.append((command, key))
        return {"TYPE": self.kind, "HGETALL": self.counters, "PFCOUNT": 2, "TTL": self.ttl}[command]


class IosMetricsReportTests(unittest.TestCase):
    def test_rates_use_valid_completions_and_separate_ad_retries(self):
        source = Source({
            "analytics.schema_version": "2", "round.started.total": "10", "round.completed.total": "8",
            "story.stage.101.started": "4", "story.stage.101.completed": "3",
            "story.stage.101.enriched": "2", "story.stage.101.clear": "1",
            "ticket.ad.granted": "2", "ticket.ad.idempotent": "1", "ticket.ad.pending": "20",
            "ticket.ad.rejected": "1", "userId": "must-not-leave-the-server",
        })
        result = report.collect(source, "20261029", NOW)
        self.assertEqual(result["metrics"]["roundCompletionRatePercent"], 80)
        self.assertEqual(result["metrics"]["adClaimResponseSuccessRatePercent"], 75)
        self.assertEqual(result["metrics"]["adTicketsGranted"], 2)
        self.assertEqual(result["stages"][0]["clearRatePercent"], 50)
        self.assertEqual(result["stages"][0]["completionRatePercent"], 75)
        self.assertIsNone(result["stages"][1]["clearRatePercent"])
        self.assertNotIn("must-not-leave", json.dumps(result))
        self.assertFalse(result["inProgress"])
        self.assertTrue(all(key.startswith(report.PREFIX + ":{20261029}:") for _, key in source.calls))

    def test_absent_collection_is_not_reported_as_zero_activity(self):
        for enabled, expected in [(False, "disabled"), (True, "not_available")]:
            result = report.collect(Source(kind="none", enabled=enabled), "20261029", NOW)
            self.assertEqual(result["status"], expected)
            self.assertIsNone(result["metrics"])
            self.assertEqual(result["stages"], [])

    def test_existing_data_is_readable_after_collection_is_disabled(self):
        result = report.collect(Source({"analytics.schema_version": "2"}, enabled=False), "20261030", NOW)
        self.assertEqual(result["status"], "available")
        self.assertFalse(result["collectionEnabled"])
        self.assertTrue(result["inProgress"])
        self.assertIsNone(result["metrics"]["adClaimResponseSuccessRatePercent"])

    def test_invalid_dates_and_future_dates_fail_before_reading(self):
        for day in ["20260229", "20261031", "2026-10-29", "$(id)", "20261029:secret"]:
            source = Source()
            with self.assertRaises(report.ReportError):
                report.collect(source, day, NOW)
            self.assertEqual(source.calls, [])

    def test_corrupt_counters_or_unbounded_retention_fail_closed(self):
        for source in [Source({}, kind="string"), Source({}), Source([]),
                       Source({"analytics.schema_version": "2"}, ttl=-1),
                       Source({"analytics.schema_version": "2"}, ttl=91 * 86400),
                       Source({"analytics.schema_version": "2", "round.started.total": "NaN"}),
                       Source({"analytics.schema_version": "2", "round.started.total": "-1"})]:
            with self.assertRaises(report.ReportError):
                report.collect(source, "20261029", NOW)

    def test_transport_rejects_writes_and_nonaggregate_reads(self):
        source = report.DockerSource("compose.yaml", "server.env", "timing-ios")
        with patch.object(source, "run") as run:
            for command, key in [("DEL", report.PREFIX + ":{20261029}:counters"),
                                 ("HGETALL", "timing:ios:auth:v1:token"),
                                 ("GET", report.PREFIX + ":{20261029}:counters")]:
                with self.assertRaises(report.ReportError):
                    source.redis(command, key)
            run.assert_not_called()

    def test_command_failures_do_not_expose_stderr_or_environment(self):
        with patch.object(report.subprocess, "run") as run:
            run.return_value.returncode = 1
            run.return_value.stderr = b"PRIVATE_CREDENTIAL"
            with self.assertRaises(report.ReportError) as caught:
                report.DockerSource.run(["docker"])
            self.assertNotIn("PRIVATE_CREDENTIAL", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
