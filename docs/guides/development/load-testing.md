# WebSocket load testing

The dependency-free load client requires Node.js 22 or newer.

Start Redis and the server, then run a connection/bootstrap test:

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

Track active connections, authentication failures, close codes, message rate, bootstrap p95/p99, Redis latency, GC allocation, and process memory. Establish limits from measured p99 behavior rather than connection count alone.

The script uses unique `dev:load-*` users and therefore writes development Redis data when `PLAY_ROUNDS=1`. Use an isolated Redis database for load tests.
