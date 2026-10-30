#!/usr/bin/env python3
"""Read iOS daily aggregates locally on the Docker host; never sends email."""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

KST = ZoneInfo("Asia/Seoul")
PREFIX = "timing:ios:analytics:v1"
AD_STATUSES = (
    "granted", "idempotent", "pending", "rejected", "already_claimed",
    "tickets_remaining", "daily_limit_reached", "disabled", "other",
)


class ReportError(RuntimeError):
    """Safe operator message: never attach command output or configuration."""


def validate_day(value: str) -> str:
    if not re.fullmatch(r"[0-9]{8}", value):
        raise ReportError("The day must be a valid YYYYMMDD date.")
    try:
        datetime.strptime(value, "%Y%m%d")
    except ValueError as error:
        raise ReportError("The day must be a valid YYYYMMDD date.") from error
    return value


def count(value) -> int:
    if isinstance(value, bool) or not re.fullmatch(r"[0-9]+", str(value)):
        raise ReportError("An aggregate count is invalid.")
    result = int(value)
    if result > 2**53 - 1:
        raise ReportError("An aggregate count is outside the supported range.")
    return result


def rate(numerator: int, denominator: int) -> float | None:
    return round(numerator / denominator * 100, 2) if denominator else None


def summarize(day: str, now: datetime, enabled: bool, counters: dict | None,
              active: int | None, players: int | None, stages: list[int], ttl: int | None) -> dict:
    report = {
        "dayId": day, "timeZone": "Asia/Seoul",
        "generatedAt": now.isoformat(), "collectionEnabled": enabled,
        "inProgress": day == now.strftime("%Y%m%d"),
        "status": "available" if counters is not None else "not_available" if enabled else "disabled",
        "retentionDays": 90, "remainingTtlSeconds": ttl,
        "metrics": None, "stages": [],
    }
    if counters is None:
        return report
    if count(counters.get("analytics.schema_version", 0)) != 2:
        raise ReportError("The analytics schema is unsupported.")
    get = lambda key: count(counters.get(key, 0))
    started, completed = get("round.started.total"), get("round.completed.total")
    ad = {status: get("ticket.ad." + status) for status in AD_STATUSES}
    settled_requests = sum(ad.values()) - ad["pending"]
    report["metrics"] = {
        "dailyActiveUsersEstimate": active, "dailyPlayersEstimate": players,
        "roundsStarted": started, "roundsCompleted": completed,
        "roundCompletionRatePercent": rate(completed, started),
        "storyRoundsStarted": get("round.started.mode.story"),
        "dailyRoundsStarted": get("round.started.mode.daily"),
        "adTicketsGranted": ad["granted"], "adClaimRequests": ad,
        "adClaimResponseSuccessRatePercent": rate(ad["granted"] + ad["idempotent"], settled_requests),
    }
    for stage in stages:
        prefix = f"story.stage.{stage}."
        start, complete = get(prefix + "started"), get(prefix + "completed")
        enriched, clear = get(prefix + "enriched"), get(prefix + "clear")
        report["stages"].append({
            "stageId": stage, "roundsStarted": start, "roundsCompleted": complete,
            "roundsEnriched": enriched, "roundsCleared": clear,
            "completionRatePercent": rate(complete, start),
            "clearRatePercent": rate(clear, enriched),
        })
    return report


class DockerSource:
    def __init__(self, compose_file: str, env_file: str, project: str):
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", project):
            raise ReportError("Invalid Compose project name.")
        self.docker = ["docker", "--host", "unix:///var/run/docker.sock"]
        self.compose = self.docker + ["compose", "--env-file", env_file, "-f", compose_file, "-p", project]

    @staticmethod
    def run(args: list[str]):
        try:
            result = subprocess.run(args, capture_output=True, timeout=15, check=False)
        except (OSError, subprocess.TimeoutExpired) as error:
            raise ReportError("The local Docker read failed or timed out.") from error
        if result.returncode or len(result.stdout) > 2_000_000:
            raise ReportError("The local Docker read failed or exceeded its output limit.")
        try:
            return result.stdout.decode("utf-8")
        except UnicodeError as error:
            raise ReportError("The local Docker response is invalid.") from error

    @staticmethod
    def parse(value: str):
        try:
            return json.loads(value)
        except (ValueError, TypeError) as error:
            raise ReportError("The local aggregate response is invalid.") from error

    def settings_and_stages(self) -> tuple[bool, list[int]]:
        server = self.run(self.compose + ["ps", "--quiet", "server"]).strip()
        if not re.fullmatch(r"[0-9a-f]{12,64}", server):
            raise ReportError("Exactly one running iOS server is required.")
        environment = self.parse(self.run(self.docker + ["inspect", "--format", "{{json .Config.Env}}", server]))
        # Inspect output stays in memory. Never print environment values on error.
        env = dict(item.split("=", 1) for item in environment if "=" in item)
        if env.get("TIMING_PLATFORM") != "ios":
            raise ReportError("The selected server is not an iOS server.")
        config = self.parse(self.run(self.docker + ["exec", server, "cat", "/app/appsettings.iOS.json"]))
        analytics = config.get("GameAnalytics", {})
        prefix = env.get("GameAnalytics__KeyPrefix", analytics.get("KeyPrefix"))
        enabled = str(env.get("GameAnalytics__Enabled", analytics.get("Enabled", False))).lower()
        retention = count(env.get("GameAnalytics__DailyRetentionDays", analytics.get("DailyRetentionDays", 90)))
        if prefix != PREFIX or enabled not in ("true", "false") or not 7 <= retention <= 90:
            raise ReportError("The iOS analytics configuration is not isolated or bounded.")
        self.retention_days = retention
        catalog = self.parse(self.run(self.docker + ["exec", server, "cat", "/app/data/stages.json"]))
        stages = sorted({count(stage["stageId"]) for world in catalog["worlds"] for stage in world["stages"]})
        if not stages or len(stages) > 1000 or any(not 1 <= stage <= 10_000 for stage in stages):
            raise ReportError("The stage catalog is invalid.")
        return enabled == "true", stages

    def redis(self, command: str, key: str):
        if command not in {"TYPE", "HGETALL", "PFCOUNT", "TTL"} or not re.fullmatch(
            re.escape(PREFIX) + r":\{[0-9]{8}\}:(counters|active-users|round-users)", key
        ):
            raise ReportError("Only daily iOS aggregate reads are permitted.")
        return self.parse(self.run(self.compose + ["exec", "-T", "redis", "redis-cli", "--json", command, key]))


def collect(source, day: str, now: datetime) -> dict:
    validate_day(day)
    if day > now.strftime("%Y%m%d"):
        raise ReportError("Future days cannot be reported.")
    enabled, stages = source.settings_and_stages()
    key = f"{PREFIX}:{{{day}}}:"
    kind = source.redis("TYPE", key + "counters")
    if kind == "none":
        report = summarize(day, now, enabled, None, None, None, stages, None)
    else:
        if kind != "hash":
            raise ReportError("The daily counters have an invalid Redis type.")
        counters = source.redis("HGETALL", key + "counters")
        if not isinstance(counters, dict):
            raise ReportError("The daily counters are malformed.")
        ttl = source.redis("TTL", key + "counters")
        if not isinstance(ttl, int) or not 0 <= ttl <= source.retention_days * 86400:
            raise ReportError("Daily aggregates do not have a valid retention limit.")
        active = count(source.redis("PFCOUNT", key + "active-users"))
        players = count(source.redis("PFCOUNT", key + "round-users"))
        report = summarize(day, now, enabled, counters, active, players, stages, ttl)
    report["retentionDays"] = source.retention_days
    return report


def render(report: dict) -> str:
    lines = [f"타이밍 iOS · {report['dayId']} (KST) · {report['status']}"]
    if report["metrics"] is None:
        return "\n".join(lines + ["집계 없음: 이용자·판수를 0으로 해석하지 않습니다."])
    metric = report["metrics"]
    percent = lambda value: "-" if value is None else f"{value:.2f}%"
    lines.extend([
        f"DAU / 플레이 이용자(추정): {metric['dailyActiveUsersEstimate']} / {metric['dailyPlayersEstimate']}",
        f"게임 시작 / 완료: {metric['roundsStarted']} / {metric['roundsCompleted']} ({percent(metric['roundCompletionRatePercent'])})",
        f"광고 티켓 지급: {metric['adTicketsGranted']}",
        f"광고 청구 응답 성공률: {percent(metric['adClaimResponseSuccessRatePercent'])}",
        "광고 청구 결과: " + json.dumps(metric["adClaimRequests"], ensure_ascii=False),
        "스테이지 | 시작 | 완료율 | 클리어율",
    ])
    for stage in report["stages"]:
        lines.append(f"{stage['stageId']} | {stage['roundsStarted']} | {percent(stage['completionRatePercent'])} | {percent(stage['clearRatePercent'])}")
    lines.extend([
        "오늘·수집 시작일·장애가 있던 날은 부분 집계입니다. HLL 고유 인원은 추정치입니다.",
        "광고 성공률=(신규 지급+중복 승인)/(전체 청구-확인 대기). 요청 단위이며 광고 완주율이 아닙니다.",
        "개인 식별자·닉네임·개별 플레이·광고 영수증은 출력하지 않습니다.",
    ])
    return "\n".join(lines)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--day", help="KST YYYYMMDD; default: yesterday")
    parser.add_argument("--json", action="store_true", dest="as_json")
    parser.add_argument("--compose-file", default="/opt/timing/ios/compose.yaml")
    parser.add_argument("--env-file", default="/etc/timing/ios/server.env")
    parser.add_argument("--project", default="timing-ios")
    options = parser.parse_args(argv)
    now = datetime.now(KST)
    try:
        day = validate_day(options.day or (now - timedelta(days=1)).strftime("%Y%m%d"))
        report = collect(DockerSource(options.compose_file, options.env_file, options.project), day, now)
        print(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) if options.as_json else render(report))
        return 0
    except (ReportError, KeyError, TypeError, ValueError):
        print("iOS metrics unavailable: check the day, local Docker access, server config and aggregate integrity.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
