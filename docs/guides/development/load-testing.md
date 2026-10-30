# WebSocket load testing

The dependency-free load client requires Node.js 22 or newer.

Start an isolated local Redis and development server, then run a connection/bootstrap test. For a single-machine load generator, raise `WebSocket__MaximumConnectionsPerIp` only on that isolated server to at least `CONNECTIONS`; the default per-IP cap is 100. Keep production admission settings unchanged.

```bash
CONNECTIONS=1000 RAMP_MS=30000 HOLD_MS=30000 \
  node tests/load/websocket-load.mjs
```

Include one timing round per client:

```bash
CONNECTIONS=500 RAMP_MS=15000 HOLD_MS=20000 PLAY_ROUNDS=1 \
  node tests/load/websocket-load.mjs
```

Override the target server with `SERVER_WS=wss://host/ws`.

Measure repeated rounds and an occupied leaderboard:

```bash
SERVER_WS=ws://127.0.0.1:5087/ws \
CONNECTIONS=200 RAMP_MS=2000 HOLD_MS=26000 \
PLAY_ROUNDS=1 ROUNDS_PER_CLIENT=2 RUN_ID=local-perf \
LEADERBOARD_ID=daily LEADERBOARD_LIMIT=100 \
  node tests/load/websocket-load.mjs
```

Run twice with the same `RUN_ID` against the same isolated dataset to exercise returning users and populated ranking pages. Provision sufficient development tickets for both runs. Without `RUN_ID`, each invocation uses distinct users. `GAME_MODE=story` exercises stage 101 instead of daily ranking. Allow enough `HOLD_MS` for all rounds, including their start lead times.

The report includes p50/p95/p99 and sample counts for bootstrap, start-request-to-start-response, and stop-request-to-result-response latency. Protocol failures are grouped by code. Missing bootstraps/rounds and errors cause a nonzero exit code; a short hold period is therefore an incomplete run, not a successful capacity result.

For sustained mixed daily/stage play, use the separate readiness client:

```bash
SERVER_WS=ws://127.0.0.1:5087/ws \
CONNECTIONS=500 RAMP_MS=10000 DURATION_MS=600000 GAME_MODE=mixed \
  node tests/load/websocket-readiness.mjs > readiness.json
```

This client requires a loopback endpoint connected to isolated test storage. Half of the clients repeatedly play daily ranking and half repeatedly play stage 101; every third result is followed by a 100-entry daily ranking request. Each client finishes its last round before closing. The duration begins after the connection ramp; alternatively, `ROUNDS_PER_CLIENT=2` runs exactly two rounds per client. `GAME_MODE=daily` or `story` selects just one mode, and `LEADERBOARD_EVERY=0` disables the additional ranking requests.

Progress is written to stderr every 30 seconds. The final stdout JSON includes per-mode result latency, minute-by-minute result percentiles, maximum latency, unexpected closes, error codes, load-generator event-loop delay and timer lateness. Errors, missing bootstraps, premature closes, missing result persistence flags, non-incrementing achievement round counts and incomplete fixed-round runs produce a nonzero exit code. Client timer lateness is a load-generator measurement, not a proof of server adjudication precision.

Provision enough test tickets for the intended daily rounds (the configured daily base maximum is 100); use story mode or separate test users if a longer run would exhaust tickets. Raise only the isolated server's per-IP cap for a single-source generator. Preserve latency probes and normal admission limits otherwise. Record CPU/memory limits, runtime/image versions, Redis persistence, storage modes and background analytics alongside the result. A host-loopback test does not measure mobile-network delay or external login capacity.

Verify that two server replicas coordinate the same player through Redis:

```bash
SERVER_WS_A=ws://127.0.0.1:5088/ws \
SERVER_WS_B=ws://127.0.0.1:5089/ws \
  node tests/load/distributed-round-lease.mjs
```

Both replicas must use the same Redis deployment. The check starts a round on replica A, verifies replica B is blocked, completes the first round, and verifies replica B can then acquire the lease.

Run these scenarios separately:

1. Gradual steady-state connection ramp.
2. Reconnect storm with a short ramp.
3. Synchronized round completion with `PLAY_ROUNDS=1`.
4. Redis latency or outage injection.
5. Slow or non-reading clients to exercise the outbound queue timeout.
6. Invalid, oversized, and rate-limited message traffic.

Track active connections, authentication failures, close codes, message rate, bootstrap/round-result p95/p99, inbound queue wait, request duration, Redis latency and command counts, GC allocation, and process memory. Establish limits from measured p99 behavior rather than connection count alone. Redis `INFO commandstats` includes commands executed inside Lua; those counts are not equivalent to client network round trips.

The script uses `dev:load-*` users. Bootstrap can also persist migration markers; round tests write scores, tickets, achievements, leases, and progress. Use an isolated Redis process or database for every load test. No production endpoint is needed for [local performance preparation](server-performance.md).
