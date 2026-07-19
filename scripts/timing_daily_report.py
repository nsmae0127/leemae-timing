#!/usr/bin/env python3
"""Build and send the privacy-safe Timing daily operations report.

The script is intended to run as a hardened systemd oneshot on the AWS game
host. It reads only aggregate Redis structures and a read-only PostgreSQL
query, never includes user identifiers or leaderboard members in the report,
and writes a per-day success marker only after SMTP accepts the message.
"""

from __future__ import annotations

import argparse
import fcntl
import html
import json
import math
import os
import re
import smtplib
import ssl
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from email.message import EmailMessage
from email.utils import format_datetime, formataddr, parseaddr
from pathlib import Path
from typing import Callable, Mapping, Sequence
from zoneinfo import ZoneInfo


KST = ZoneInfo("Asia/Seoul")
DAY_ID_PATTERN = re.compile(r"^[0-9]{8}$")
KEY_PREFIX_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$")
COUNTER_FIELD_PATTERN = re.compile(r"^[a-z0-9._-]{1,96}$")
NUMBER_PATTERN = re.compile(r"^-?[0-9]+(?:\.[0-9]+)?$")


class ReportError(RuntimeError):
    """An operator-safe failure that never contains a credential."""


@dataclass(frozen=True)
class StageDefinition:
    stage_id: int
    stage_name: str


@dataclass(frozen=True)
class PointAwards:
    status: str = "unavailable"
    entries: int | None = None
    users: int | None = None
    total_points: int | None = None
    best_rank: int | None = None
    worst_rank: int | None = None


@dataclass
class DailyReport:
    day_id: str
    generated_at: datetime
    stages: list[StageDefinition]
    readiness_status: str = "unavailable"
    release_id: str = "unavailable"
    dependency: str = "unavailable"
    share_reward_enabled: str = "unavailable"
    ad_reward_enabled: str = "unavailable"
    redis_status: str = "unavailable"
    analytics_status: str = "unavailable"
    daily_active_users: int | None = None
    daily_round_users: int | None = None
    counters: dict[str, float] = field(default_factory=dict)
    stage_reached_users: dict[int, int] = field(default_factory=dict)
    leaderboard_status: str = "unavailable"
    leaderboard_participants: int | None = None
    leaderboard_best_score_ms: float | None = None
    point_awards: PointAwards = field(default_factory=PointAwards)


@dataclass(frozen=True)
class RedisSettings:
    host: str
    port: int
    database: int
    username: str | None
    password: str | None = field(repr=False)
    use_tls: bool


def parse_bool(value: str | None, *, default: bool = False) -> bool:
    if value is None or not value.strip():
        return default
    normalized = value.strip().lower()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    raise ReportError("A boolean report setting is invalid.")


def validate_day_id(value: str) -> str:
    if DAY_ID_PATTERN.fullmatch(value) is None:
        raise ReportError("The report day must use YYYYMMDD.")
    try:
        datetime.strptime(value, "%Y%m%d")
    except ValueError as exception:
        raise ReportError("The report day is not a real calendar date.") from exception
    return value


def previous_korean_day(now: datetime | None = None) -> str:
    current = now.astimezone(KST) if now is not None else datetime.now(KST)
    return (current.date() - timedelta(days=1)).strftime("%Y%m%d")


def validate_prefix(value: str, name: str) -> str:
    if KEY_PREFIX_PATTERN.fullmatch(value) is None:
        raise ReportError(f"The {name} key prefix is invalid.")
    return value


def validate_email_address(value: str, name: str) -> str:
    if "\r" in value or "\n" in value:
        raise ReportError(f"The {name} email address is invalid.")
    display_name, address = parseaddr(value)
    if display_name or address != value.strip() or address.count("@") != 1:
        raise ReportError(f"The {name} email address is invalid.")
    local, domain = address.rsplit("@", 1)
    if not local or not domain or "." not in domain:
        raise ReportError(f"The {name} email address is invalid.")
    return address


def read_credential(name: str, environment_key: str) -> str | None:
    credentials_directory = os.environ.get("CREDENTIALS_DIRECTORY")
    if credentials_directory:
        credential_path = Path(credentials_directory) / name
        try:
            value = credential_path.read_text(encoding="utf-8")
        except OSError as exception:
            raise ReportError(f"The {name} system credential is unavailable.") from exception
        if len(value) > 16_384 or "\0" in value:
            raise ReportError(f"The {name} system credential is invalid.")
        return value.rstrip("\r\n")
    return os.environ.get(environment_key)


def parse_redis_connection(value: str) -> RedisSettings:
    endpoint: str | None = None
    options: dict[str, str] = {}
    for raw_part in value.split(","):
        part = raw_part.strip()
        if not part:
            continue
        if "=" not in part:
            if endpoint is None:
                endpoint = part
            continue
        key, option_value = part.split("=", 1)
        options[key.strip().lower()] = option_value.strip()

    if endpoint is None:
        raise ReportError("The Redis connection string has no endpoint.")

    host: str
    port = 6379
    ipv6_match = re.fullmatch(r"\[([^\]]+)\](?::([0-9]+))?", endpoint)
    if ipv6_match:
        host = ipv6_match.group(1)
        if ipv6_match.group(2):
            port = int(ipv6_match.group(2))
    elif endpoint.count(":") == 1:
        host, raw_port = endpoint.rsplit(":", 1)
        if not raw_port.isdigit():
            raise ReportError("The Redis endpoint port is invalid.")
        port = int(raw_port)
    elif ":" in endpoint:
        raise ReportError("A Redis IPv6 endpoint must use bracket notation.")
    else:
        host = endpoint

    if not host or port < 1 or port > 65535:
        raise ReportError("The Redis endpoint is invalid.")
    raw_database = options.get("defaultdatabase", options.get("database", "0"))
    if not raw_database.isdigit():
        raise ReportError("The Redis database index is invalid.")
    database = int(raw_database)
    use_tls = parse_bool(options.get("ssl"), default=False)
    username = options.get("user", options.get("username")) or None
    password = options.get("password") or None
    return RedisSettings(host, port, database, username, password, use_tls)


class RedisReader:
    def __init__(self, connection_string: str) -> None:
        self.settings = parse_redis_connection(connection_string)

    def run(self, *arguments: str) -> str:
        settings = self.settings
        command = [
            "redis-cli",
            "--no-auth-warning",
            "--raw",
            "-c",
            "-h",
            settings.host,
            "-p",
            str(settings.port),
            "-n",
            str(settings.database),
            "-t",
            "3",
        ]
        if settings.username:
            command.extend(["--user", settings.username])
        if settings.use_tls:
            command.append("--tls")
        command.extend(arguments)

        child_environment = {
            "PATH": os.environ.get("PATH", "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"),
            "LC_ALL": "C",
        }
        if settings.password:
            child_environment["REDISCLI_AUTH"] = settings.password
        try:
            completed = subprocess.run(
                command,
                check=True,
                capture_output=True,
                text=True,
                timeout=8,
                env=child_environment,
            )
        except (OSError, subprocess.SubprocessError) as exception:
            raise ReportError("A Redis aggregate query failed.") from exception
        return completed.stdout.rstrip("\n")

    def ping(self) -> bool:
        return self.run("PING") == "PONG"

    def exists(self, key: str) -> bool:
        result = self.run("EXISTS", key)
        if result not in {"0", "1"}:
            raise ReportError("Redis returned an invalid EXISTS response.")
        return result == "1"

    def type_is(self, key: str, expected: str) -> bool:
        return self.run("TYPE", key) == expected

    def hgetall_numbers(self, key: str) -> dict[str, float]:
        lines = self.run("HGETALL", key).splitlines()
        if len(lines) % 2:
            raise ReportError("The analytics counter hash is malformed.")
        result: dict[str, float] = {}
        for index in range(0, len(lines), 2):
            field_name = lines[index]
            field_value = lines[index + 1]
            if (
                COUNTER_FIELD_PATTERN.fullmatch(field_name) is None
                or NUMBER_PATTERN.fullmatch(field_value) is None
            ):
                raise ReportError("The analytics counter hash contains invalid data.")
            numeric_value = float(field_value)
            if not math.isfinite(numeric_value):
                raise ReportError("The analytics counter hash contains invalid data.")
            result[field_name] = numeric_value
        return result

    def pfcount(self, key: str) -> int:
        value = self.run("PFCOUNT", key)
        if not value.isdigit():
            raise ReportError("Redis returned an invalid HyperLogLog count.")
        return int(value)

    def zcard(self, key: str) -> int:
        value = self.run("ZCARD", key)
        if not value.isdigit():
            raise ReportError("Redis returned an invalid leaderboard count.")
        return int(value)

    def best_score(self, key: str) -> float | None:
        # The first line is the private member. It is discarded immediately and
        # never enters DailyReport, logs, stdout, or email.
        lines = self.run("ZRANGE", key, "0", "0", "WITHSCORES").splitlines()
        if not lines:
            return None
        if len(lines) != 2 or NUMBER_PATTERN.fullmatch(lines[1]) is None:
            raise ReportError("Redis returned an invalid leaderboard score.")
        return float(lines[1])


def load_stages(path: Path) -> list[StageDefinition]:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exception:
        raise ReportError("The stage catalog could not be loaded.") from exception

    stages: list[StageDefinition] = []
    seen_ids: set[int] = set()
    for world in payload.get("worlds", []):
        for raw_stage in world.get("stages", []):
            stage_id = raw_stage.get("stageId")
            stage_name = raw_stage.get("stageName")
            if (
                not isinstance(stage_id, int)
                or stage_id <= 0
                or stage_id in seen_ids
                or not isinstance(stage_name, str)
                or not stage_name.strip()
                or len(stage_name) > 100
            ):
                raise ReportError("The stage catalog contains an invalid stage.")
            seen_ids.add(stage_id)
            stages.append(StageDefinition(stage_id, stage_name.strip()))
    if not stages:
        raise ReportError("The stage catalog is empty.")
    return sorted(stages, key=lambda stage: stage.stage_id)


def fetch_readiness(url: str) -> Mapping[str, object]:
    try:
        with urllib.request.urlopen(url, timeout=5) as response:
            if response.status != 200:
                return {}
            payload = json.loads(response.read(65_536))
            return payload if isinstance(payload, dict) else {}
    except (OSError, ValueError, urllib.error.URLError):
        return {}


def safe_readiness_text(value: object, pattern: str) -> str:
    if isinstance(value, str) and re.fullmatch(pattern, value):
        return value
    return "unavailable"


def collect_point_awards(
    connection_string: str | None,
    day_id: str,
    ledger_namespace: str,
) -> PointAwards:
    if not connection_string:
        return PointAwards()

    settings: dict[str, str] = {}
    for raw_part in connection_string.split(";"):
        if "=" not in raw_part:
            continue
        key, value = raw_part.split("=", 1)
        settings[key.strip().lower()] = value.strip()

    child_environment = {
        "PATH": os.environ.get("PATH", "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"),
        "LC_ALL": "C",
        "PGCONNECT_TIMEOUT": "5",
        "PGAPPNAME": "timing-daily-report",
        "PGOPTIONS": "-c default_transaction_read_only=on -c statement_timeout=5000",
    }
    field_mappings = {
        "host": "PGHOST",
        "port": "PGPORT",
        "database": "PGDATABASE",
        "username": "PGUSER",
        "user": "PGUSER",
        "user id": "PGUSER",
        "userid": "PGUSER",
        "password": "PGPASSWORD",
        "root certificate": "PGSSLROOTCERT",
    }
    for key, environment_name in field_mappings.items():
        if key in settings:
            child_environment[environment_name] = settings[key]
    if "ssl mode" in settings:
        child_environment["PGSSLMODE"] = settings["ssl mode"].lower().replace("verifyfull", "verify-full").replace("verifyca", "verify-ca")
    if not all(child_environment.get(name) for name in ("PGHOST", "PGDATABASE", "PGUSER", "PGPASSWORD")):
        return PointAwards()

    query = """
SELECT
    COUNT(*)::bigint,
    COUNT(DISTINCT user_id)::bigint,
    COALESCE(SUM(points), 0)::bigint,
    COALESCE(MIN(rank), 0)::integer,
    COALESCE(MAX(rank), 0)::integer
FROM point_ledger_entries
WHERE ledger_namespace = :'ledger_namespace'
  AND day_id = :'day_id';
"""
    try:
        completed = subprocess.run(
            [
                "psql",
                "--no-psqlrc",
                "--set",
                "ON_ERROR_STOP=1",
                "--set",
                f"day_id={day_id}",
                "--set",
                f"ledger_namespace={ledger_namespace}",
                "--tuples-only",
                "--no-align",
                "--field-separator=|",
            ],
            input=query,
            check=True,
            capture_output=True,
            text=True,
            timeout=10,
            env=child_environment,
        )
    except (OSError, subprocess.SubprocessError):
        return PointAwards()
    value = completed.stdout.strip().replace("\r", "")
    match = re.fullmatch(r"([0-9]+)\|([0-9]+)\|([0-9]+)\|([0-9]+)\|([0-9]+)", value)
    if match is None:
        return PointAwards()
    numbers = [int(group) for group in match.groups()]
    return PointAwards("available", *numbers)


def collect_report(day_id: str, environment: Mapping[str, str]) -> DailyReport:
    stage_path = Path(
        environment.get(
            "TIMING_REPORT_STAGE_DATA_PATH",
            "/opt/timing/current-prod/app/data/stages.json",
        )
    )
    report = DailyReport(
        day_id=day_id,
        generated_at=datetime.now(KST),
        stages=load_stages(stage_path),
    )

    readiness = fetch_readiness(
        environment.get("TIMING_REPORT_READINESS_URL", "http://127.0.0.1:5091/health/ready")
    )
    report.readiness_status = safe_readiness_text(readiness.get("status"), r"[A-Za-z]+")
    report.release_id = safe_readiness_text(readiness.get("releaseId"), r"[A-Za-z0-9._-]{1,128}")
    report.dependency = safe_readiness_text(readiness.get("dependency"), r"[a-z+]{1,64}")
    for attribute, field_name in (
        ("share_reward_enabled", "shareRewardEnabled"),
        ("ad_reward_enabled", "adRewardEnabled"),
    ):
        value = readiness.get(field_name)
        setattr(report, attribute, str(value).lower() if isinstance(value, bool) else "unavailable")

    analytics_prefix = validate_prefix(
        environment.get("GameAnalytics__KeyPrefix", "timing:prod:analytics:v1"),
        "analytics",
    )
    leaderboard_prefix = validate_prefix(
        environment.get("Leaderboard__KeyPrefix", "timing:prod:leaderboard:v2"),
        "leaderboard",
    )
    ledger_namespace = validate_prefix(
        environment.get("PointLedger__KeyPrefix", "timing:prod:point-ledger:v1"),
        "point ledger",
    )
    redis_connection = read_credential(
        "redis-connection",
        "ConnectionStrings__Redis",
    )
    if redis_connection:
        try:
            redis = RedisReader(redis_connection)
            if redis.ping():
                report.redis_status = "available"
                counter_key = f"{analytics_prefix}:{{{day_id}}}:counters"
                active_key = f"{analytics_prefix}:{{{day_id}}}:active-users"
                round_key = f"{analytics_prefix}:{{{day_id}}}:round-users"
                if redis.exists(counter_key) and redis.type_is(counter_key, "hash"):
                    report.counters = redis.hgetall_numbers(counter_key)
                    analytics_schema_version = report.counters.get(
                        "analytics.schema_version"
                    )
                    if analytics_schema_version in {1, 2}:
                        report.analytics_status = "available"
                        report.daily_active_users = (
                            redis.pfcount(active_key) if redis.exists(active_key) else 0
                        )
                        report.daily_round_users = (
                            redis.pfcount(round_key) if redis.exists(round_key) else 0
                        )
                        if analytics_schema_version == 2:
                            for stage in report.stages:
                                stage_key = (
                                    f"{analytics_prefix}:{{{day_id}}}:"
                                    f"stage-reached:{stage.stage_id}"
                                )
                                report.stage_reached_users[stage.stage_id] = (
                                    redis.pfcount(stage_key)
                                    if redis.exists(stage_key)
                                    else 0
                                )
                    else:
                        report.analytics_status = "partial"
                else:
                    report.analytics_status = "analytics_not_available"

                leaderboard_key = f"{leaderboard_prefix}:{{daily:{day_id}}}:scores"
                if redis.exists(leaderboard_key):
                    if redis.type_is(leaderboard_key, "zset"):
                        report.leaderboard_status = "available"
                        report.leaderboard_participants = redis.zcard(leaderboard_key)
                        report.leaderboard_best_score_ms = redis.best_score(leaderboard_key)
                    else:
                        report.leaderboard_status = "invalid_type"
                else:
                    report.leaderboard_status = "empty"
                    report.leaderboard_participants = 0
        except ReportError:
            report.redis_status = "unavailable"
            report.analytics_status = "unavailable"
            report.leaderboard_status = "unavailable"

    report.point_awards = collect_point_awards(
        read_credential("postgres-connection", "ConnectionStrings__Postgres"),
        day_id,
        ledger_namespace,
    )
    return report


def counter_int(report: DailyReport, name: str) -> int | None:
    if report.analytics_status != "available":
        return None
    value = report.counters.get(name, 0)
    if value < 0 or not float(value).is_integer():
        return None
    return int(value)


def format_integer(value: int | None) -> str:
    return "-" if value is None else f"{value:,}"


def format_milliseconds(value: float | None) -> str:
    return "-" if value is None else f"{value:,.3f}ms"


def percentage(numerator: int | None, denominator: int | None) -> str:
    if numerator is None or denominator is None or denominator <= 0:
        return "-"
    return f"{(numerator / denominator) * 100:.1f}%"


def format_counter(report: DailyReport, name: str, suffix: str = "") -> str:
    value = counter_int(report, name)
    return "-" if value is None else f"{value:,}{suffix}"


def report_title(report: DailyReport) -> str:
    formatted_day = datetime.strptime(report.day_id, "%Y%m%d").strftime("%Y-%m-%d")
    alert = (
        " [확인 필요]"
        if report.readiness_status.lower() != "ready"
        or report.redis_status != "available"
        or report.analytics_status != "available"
        else ""
    )
    return f"[타이밍] {formatted_day} 데일리 리포트{alert}"


def build_plain_text(report: DailyReport) -> str:
    started = counter_int(report, "round.started.total")
    completed = counter_int(report, "round.completed.total")
    story_started = counter_int(report, "round.started.mode.story")
    daily_started = counter_int(report, "round.started.mode.daily")
    lines = [
        report_title(report),
        "",
        "[핵심 지표]",
        f"DAU(인증 고유 사용자 추정): {format_integer(report.daily_active_users)}",
        f"플레이 유저(고유 추정): {format_integer(report.daily_round_users)}",
        f"플레이 전환율: {percentage(report.daily_round_users, report.daily_active_users)}",
        (
            "시작/완료 판수: "
            f"{format_integer(started)} / {format_integer(completed)} "
            f"({percentage(completed, started)})"
        ),
        (
            "스토리/랭킹전 시작 판수: "
            f"{format_integer(story_started)} / {format_integer(daily_started)}"
        ),
        f"랭킹전 유효 기록 인원: {format_integer(report.leaderboard_participants)}",
        f"랭킹전 최고 오차: {format_milliseconds(report.leaderboard_best_score_ms)}",
        "",
        "[티켓 보상]",
        f"공유 보상 지급: {format_counter(report, 'ticket.share.granted')}",
        f"광고 보상 지급: {format_counter(report, 'ticket.ad.granted')}",
        f"별 마일스톤 지급: {format_counter(report, 'ticket.star_milestone.granted')}",
        "",
        "[스테이지]",
        "도달 인원은 해당 날짜에 접속한 사용자 중 그 단계까지 잠금 해제한 고유 인원 추정치입니다.",
        "스테이지 | 도달 인원 | 시작 | 클리어 | 클리어율",
    ]
    for stage in report.stages:
        stage_id = stage.stage_id
        enriched = counter_int(report, f"story.stage.{stage_id}.enriched")
        cleared = counter_int(report, f"story.stage.{stage_id}.clear")
        lines.append(
            f"{stage_id} {stage.stage_name} | "
            f"{format_integer(report.stage_reached_users.get(stage_id))} | "
            f"{format_counter(report, f'story.stage.{stage_id}.started')} | "
            f"{format_integer(cleared)} | {percentage(cleared, enriched)}"
        )
    lines.extend(
        [
            "",
            "[운영 상태]",
            f"서버: {report.readiness_status} / {report.release_id}",
            f"의존성: {report.dependency}",
            f"Redis/집계: {report.redis_status} / {report.analytics_status}",
            f"공유/광고 보상: {report.share_reward_enabled} / {report.ad_reward_enabled}",
            (
                "랭킹 포인트 정산: "
                f"{format_integer(report.point_awards.users)}명 / "
                f"{format_integer(report.point_awards.total_points)}P"
            ),
            "",
            "개인 식별자, 닉네임, 개별 플레이 기록은 포함하지 않았습니다.",
            "HLL 기반 고유 인원은 소규모 오차가 있을 수 있습니다.",
        ]
    )
    return "\n".join(lines)


def table_row(label: str, value: str) -> str:
    return (
        "<tr>"
        f"<td style='padding:8px 12px;color:#5b6472'>{html.escape(label)}</td>"
        f"<td style='padding:8px 12px;text-align:right;font-weight:700'>{html.escape(value)}</td>"
        "</tr>"
    )


def build_html(report: DailyReport) -> str:
    started = counter_int(report, "round.started.total")
    completed = counter_int(report, "round.completed.total")
    summary_rows = "".join(
        [
            table_row("DAU", format_integer(report.daily_active_users)),
            table_row("플레이 유저", format_integer(report.daily_round_users)),
            table_row("플레이 전환율", percentage(report.daily_round_users, report.daily_active_users)),
            table_row(
                "완료 판수",
                f"{format_integer(completed)} / {format_integer(started)} "
                f"({percentage(completed, started)})",
            ),
            table_row("스토리 시작", format_counter(report, "round.started.mode.story", "판")),
            table_row("랭킹전 시작", format_counter(report, "round.started.mode.daily", "판")),
            table_row("랭킹전 유효 기록 인원", format_integer(report.leaderboard_participants)),
            table_row("최고 오차", format_milliseconds(report.leaderboard_best_score_ms)),
        ]
    )
    reward_rows = "".join(
        [
            table_row("공유 티켓 지급", format_counter(report, "ticket.share.granted", "장")),
            table_row("광고 티켓 지급", format_counter(report, "ticket.ad.granted", "장")),
            table_row(
                "별 마일스톤 지급",
                format_counter(report, "ticket.star_milestone.granted", "장"),
            ),
        ]
    )
    stage_rows: list[str] = []
    for stage in report.stages:
        stage_id = stage.stage_id
        enriched = counter_int(report, f"story.stage.{stage_id}.enriched")
        cleared = counter_int(report, f"story.stage.{stage_id}.clear")
        stage_rows.append(
            "<tr>"
            f"<td>{stage_id}</td>"
            f"<td>{html.escape(stage.stage_name)}</td>"
            f"<td>{format_integer(report.stage_reached_users.get(stage_id))}</td>"
            f"<td>{format_counter(report, f'story.stage.{stage_id}.started')}</td>"
            f"<td>{format_integer(cleared)}</td>"
            f"<td>{percentage(cleared, enriched)}</td>"
            "</tr>"
        )
    status_color = "#0f8a5f" if report.readiness_status.lower() == "ready" else "#d14343"
    return f"""<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<style>
body {{ margin:0; background:#f2f4f6; color:#191f28; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }}
.wrap {{ max-width:760px; margin:0 auto; padding:24px 12px; }}
.card {{ background:#fff; border-radius:16px; margin:0 0 16px; padding:20px; }}
h1 {{ font-size:24px; margin:0 0 6px; }}
h2 {{ font-size:18px; margin:0 0 14px; }}
.muted {{ color:#7b8494; font-size:13px; line-height:1.55; }}
.metric {{ width:100%; border-collapse:collapse; }}
.metric tr + tr td {{ border-top:1px solid #edf0f3; }}
.stage {{ width:100%; border-collapse:collapse; font-size:13px; }}
.stage th,.stage td {{ padding:8px 6px; border-bottom:1px solid #edf0f3; text-align:right; }}
.stage th:nth-child(2),.stage td:nth-child(2) {{ text-align:left; }}
.status {{ color:{status_color}; font-weight:700; }}
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <h1>{html.escape(report_title(report))}</h1>
    <div class="muted">생성 {report.generated_at.strftime("%Y-%m-%d %H:%M:%S KST")}</div>
  </div>
  <div class="card"><h2>핵심 지표</h2><table class="metric">{summary_rows}</table></div>
  <div class="card"><h2>티켓 보상</h2><table class="metric">{reward_rows}</table></div>
  <div class="card">
    <h2>스테이지 도달 및 밸런스</h2>
    <p class="muted">도달 인원은 해당 날짜에 접속한 사용자 중 그 단계까지 잠금 해제한 고유 인원 추정치입니다. 시작·클리어는 인원이 아니라 판수입니다.</p>
    <table class="stage">
      <thead><tr><th>ID</th><th>스테이지</th><th>도달 인원</th><th>시작</th><th>클리어</th><th>클리어율</th></tr></thead>
      <tbody>{"".join(stage_rows)}</tbody>
    </table>
  </div>
  <div class="card">
    <h2>운영 상태</h2>
    <table class="metric">
      {table_row("서버", report.readiness_status)}
      {table_row("릴리스", report.release_id)}
      {table_row("의존성", report.dependency)}
      {table_row("Redis / 집계", f"{report.redis_status} / {report.analytics_status}")}
      {table_row("공유 / 광고 보상", f"{report.share_reward_enabled} / {report.ad_reward_enabled}")}
      {table_row("랭킹 포인트 정산", f"{format_integer(report.point_awards.users)}명 / {format_integer(report.point_awards.total_points)}P")}
    </table>
  </div>
  <p class="muted">개인 식별자, 닉네임, 개별 플레이 기록은 포함하지 않았습니다. HLL 기반 고유 인원은 소규모 오차가 있을 수 있습니다.</p>
</div>
</body>
</html>"""


def send_report(
    report: DailyReport,
    plain_text: str,
    html_text: str,
    environment: Mapping[str, str],
    before_data: Callable[[], None],
) -> None:
    recipient = validate_email_address(
        environment.get("TIMING_REPORT_RECIPIENT", ""),
        "recipient",
    )
    sender = validate_email_address(
        environment.get("TIMING_REPORT_FROM", ""),
        "sender",
    )
    username = environment.get("TIMING_REPORT_SMTP_USERNAME", "").strip()
    password = read_credential("smtp-password", "TIMING_REPORT_SMTP_PASSWORD") or ""
    host = environment.get("TIMING_REPORT_SMTP_HOST", "").strip()
    raw_port = environment.get("TIMING_REPORT_SMTP_PORT", "587").strip()
    security = environment.get("TIMING_REPORT_SMTP_SECURITY", "starttls").strip().lower()
    if not host or not username or not password or not raw_port.isdigit():
        raise ReportError("The SMTP report configuration is incomplete.")
    port = int(raw_port)
    if port < 1 or port > 65535 or security not in {"starttls", "tls"}:
        raise ReportError("The SMTP report configuration is invalid.")

    message = EmailMessage()
    message["Subject"] = report_title(report)
    message["From"] = formataddr(("타이밍 데일리 리포트", sender))
    message["To"] = recipient
    message["Date"] = format_datetime(report.generated_at)
    message["Message-ID"] = (
        f"<timing-daily-{report.day_id}@daily-report.timing.internal>"
    )
    message.set_content(plain_text)
    message.add_alternative(html_text, subtype="html")

    context = ssl.create_default_context()
    data_started = False
    try:
        if security == "tls":
            with smtplib.SMTP_SSL(host, port, timeout=30, context=context) as smtp:
                smtp.login(username, password)
                before_data()
                data_started = True
                smtp.send_message(message)
        else:
            with smtplib.SMTP(host, port, timeout=30) as smtp:
                smtp.ehlo()
                smtp.starttls(context=context)
                smtp.ehlo()
                smtp.login(username, password)
                before_data()
                data_started = True
                smtp.send_message(message)
    except (OSError, smtplib.SMTPException) as exception:
        if data_started:
            raise ReportError(
                "SMTP delivery became ambiguous after message transmission began."
            ) from exception
        raise ReportError("SMTP connection or authentication failed before delivery.") from exception


def write_delivery_state(path: Path, report: DailyReport, status: str) -> None:
    if status not in {"sending", "unknown", "sent"}:
        raise ValueError("Invalid delivery state.")
    temporary_path: Path | None = None
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=path.parent,
            prefix=".delivery-",
            delete=False,
        ) as temporary:
            temporary.write(
                json.dumps(
                    {
                        "dayId": report.day_id,
                        "status": status,
                        "updatedAt": datetime.now(KST).isoformat(),
                        "releaseId": report.release_id,
                        "messageId": (
                            f"<timing-daily-{report.day_id}@daily-report.timing.internal>"
                        ),
                    },
                    ensure_ascii=True,
                )
            )
            temporary.flush()
            os.fsync(temporary.fileno())
            temporary_path = Path(temporary.name)
        os.replace(temporary_path, path)
        temporary_path = None
        directory_descriptor = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory_descriptor)
        finally:
            os.close(directory_descriptor)
    except OSError as exception:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)
        raise ReportError("The daily report delivery state could not be persisted.") from exception


def read_delivery_state(path: Path) -> str | None:
    if not path.exists():
        return None
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exception:
        raise ReportError("The daily report delivery marker is invalid.") from exception
    status = payload.get("status")
    if status not in {"sending", "unknown", "sent"}:
        raise ReportError("The daily report delivery marker is invalid.")
    return status


def parse_arguments(arguments: Sequence[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Send the Timing daily game report.")
    parser.add_argument("--day", help="Korean report day in YYYYMMDD; defaults to yesterday.")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print the privacy-safe plain-text report without sending or marking it.",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Send even if the success marker already exists.",
    )
    return parser.parse_args(arguments)


def main(arguments: Sequence[str] | None = None) -> int:
    os.umask(0o077)
    options = parse_arguments(arguments if arguments is not None else sys.argv[1:])
    day_id = validate_day_id(options.day) if options.day else previous_korean_day()
    enabled = parse_bool(os.environ.get("TIMING_REPORT_ENABLED"), default=False)
    if not enabled and not options.dry_run:
        print("Timing daily report is disabled.")
        return 0

    state_directory = Path(
        os.environ.get("TIMING_REPORT_STATE_DIR", "/var/lib/timing-daily-report")
    )
    lock_path = state_directory / "report.lock"
    marker_path = state_directory / "delivery" / f"{day_id}.json"
    try:
        state_directory.mkdir(parents=True, exist_ok=True)
        with lock_path.open("a+", encoding="utf-8") as lock_file:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
            delivery_state = read_delivery_state(marker_path)
            if delivery_state and not options.force and not options.dry_run:
                if delivery_state == "sent":
                    print(f"Timing daily report for {day_id} was already sent.")
                    return 0
                print(
                    f"Timing daily report for {day_id} has an ambiguous "
                    "delivery state and requires manual confirmation.",
                    file=sys.stderr,
                )
                return 1

            report = collect_report(day_id, os.environ)
            plain_text = build_plain_text(report)
            html_text = build_html(report)
            if options.dry_run:
                print(plain_text)
                return 0

            transmission_started = False

            def mark_sending() -> None:
                nonlocal transmission_started
                write_delivery_state(marker_path, report, "sending")
                transmission_started = True

            try:
                send_report(
                    report,
                    plain_text,
                    html_text,
                    os.environ,
                    mark_sending,
                )
            except ReportError:
                if transmission_started:
                    write_delivery_state(marker_path, report, "unknown")
                raise
            write_delivery_state(marker_path, report, "sent")
            print(f"Timing daily report for {day_id} was accepted by SMTP.")
            return 0
    except ReportError as exception:
        print(f"Timing daily report failed: {exception}", file=sys.stderr)
        return 1
    except OSError:
        print("Timing daily report failed: local report state is unavailable.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
