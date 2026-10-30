# syntax=docker/dockerfile:1
# Build only from the captured, checksum-verified report context; never host secrets.
ARG REDIS_IMAGE=redis:8.0.5@sha256:dbd4be0dd40f16bd91486087680fc2d25666e807b937774906dc111a621ce556
FROM ${REDIS_IMAGE}
USER root
RUN apt-get update \
    && apt-get install --yes --no-install-recommends python3 ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/*
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONSAFEPATH=1 \
    TZ=Asia/Seoul \
    TIMING_REPORT_ENABLED=false \
    TIMING_REPORT_STAGE_DATA_PATH=/opt/timing-report/stages.json \
    TIMING_REPORT_STATE_DIR=/var/lib/timing-daily-report \
    TIMING_REPORT_READINESS_URL=http://app:8080/health/ready \
    CREDENTIALS_DIRECTORY=/run/secrets
COPY timing_daily_report.py stages.json report-source-manifest.json /opt/timing-report/
RUN find /opt/timing-report -type d -exec chmod 0755 {} + \
    && find /opt/timing-report -type f -exec chmod 0644 {} + \
    && mkdir -p /var/lib/timing-daily-report \
    && python3 -c 'import ast,hashlib,json,pathlib,ssl,zoneinfo; r=pathlib.Path("/opt/timing-report"); m=json.loads((r/"report-source-manifest.json").read_text()); assert all(hashlib.sha256((r/p).read_bytes()).hexdigest()==h for p,h in m["files"].items()); ast.parse((r/"timing_daily_report.py").read_text()); zoneinfo.ZoneInfo("Asia/Seoul"); assert ssl.create_default_context().get_ca_certs()' \
    && redis-cli -t 3 --version
WORKDIR /var/lib/timing-daily-report
USER 65534:65534
ENTRYPOINT ["python3", "/opt/timing-report/timing_daily_report.py"]
CMD []
