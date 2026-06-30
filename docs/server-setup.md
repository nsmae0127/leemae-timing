# Timing server setup

## Prerequisites

- .NET 10 SDK
- Redis 7 or newer for readiness checks

The repository pins the .NET 10 feature band through `global.json` and permits later .NET 10 feature bands.

For Oracle Cloud VM deployment with HTTPS/WSS, see [oracle-cloud-deploy.md](oracle-cloud-deploy.md).

## Run locally

Set the Redis connection string and start the server in the Development environment:

```bash
export ASPNETCORE_ENVIRONMENT=Development
export ConnectionStrings__Redis=localhost:6379
dotnet run --project src/server/Timing.Server
```

The default HTTP address printed by ASP.NET Core exposes:

- `GET /health/live`: process liveness
- `GET /health/ready`: Redis connectivity
- `GET /ws`: WebSocket upgrade endpoint

The server can start without Redis. In that state `/health/live` returns `200` and `/health/ready` returns `503`.

Redis stores leaderboard state under the configured `Leaderboard:KeyPrefix`:

- `<prefix>:{<seasonId>}:scores`: sorted set ordered by absolute timing error
- `<prefix>:{<seasonId>}:users`: hash mapping each user to their active sorted-set member

Score submission and personal-best replacement run in one Lua script. A player's worse or equal later result does not replace their best result.

Daily tickets use separate keys under `PlayTickets:KeyPrefix`. Consumption, share-reward limits, and receipt idempotency also run in Lua scripts. Ticket keys expire after two days; completed weekly leaderboard keys expire after 21 days.

For production, enable Redis authentication, TLS where supported, and AOF persistence. Long-term season history and achievement history should be copied to a relational database before Redis retention expires.

## Timing game configuration

The server owns the target duration and perfect-result tolerance:

```json
{
  "TimingGame": {
    "TargetDurationMs": 10000,
    "PerfectToleranceMs": 10,
    "StartLeadTimeMs": 0,
    "MaximumLatencyCompensationMs": 75,
    "MaximumRoundDurationMs": 60000
  }
}
```

Clients only request round start and stop. Submitted client timestamps are never used to calculate elapsed time or score.

The default soft-launch configuration starts each accepted round immediately. If `StartLeadTimeMs` is raised above zero, the server schedules the round in the future and clients should align their visual timer with `startedAtUnixMs`. The server measures WebSocket RTT with five server-originated probes and subtracts half of the minimum accepted RTT from stop arrival time, capped at 75 ms. Raw elapsed time and the applied correction are returned with every result for auditability.

Rounds that remain open beyond `MaximumRoundDurationMs` are expired and their active-round lease is released. A Redis lease allows only one active round per authenticated user across WebSocket connections and server replicas. Lease acquisition and owner-checked release are atomic Lua operations. The lease expires automatically after the scheduled-start delay, maximum round duration, and configured grace period if a server terminates unexpectedly.

Round start fails closed with `roundCoordinationUnavailable` when Redis cannot establish the distributed lease; it never falls back to a replica-local lock.

```json
{
  "ActiveRoundLease": {
    "KeyPrefix": "timing:active-round:v1",
    "ExpirationGraceMs": 30000,
    "OperationTimeoutMs": 750
  }
}
```

## WebSocket connection protection

The default authenticated-session limits are:

```json
{
  "WebSocket": {
    "IdleTimeoutMs": 120000,
    "MaximumMessagesPerSecond": 30,
    "MaximumMessagesPerSecondGlobal": 100000,
    "LatencyProbeCount": 5,
    "MaximumAcceptedProbeRoundTripMs": 1000,
    "MaximumConcurrentConnections": 10000,
    "MaximumConnectionsPerIp": 100,
    "MaximumConnectionsPerUser": 3,
    "MaximumConcurrentAuthentications": 256,
    "OutboundQueueCapacity": 64,
    "SendTimeoutMs": 5000
  }
}
```

Idle sessions close with private status `4410`. Sessions exceeding the sliding one-second message limit close with `4429`. Authentication timeout and maximum frame-size protection remain separate limits.

Connection admission is enforced globally, per IP, and per authenticated user. Every connection has one bounded outbound writer; a full queue or send timeout terminates the slow connection instead of allowing unbounded memory growth.

The `Timing.Server` meter publishes active connections, directional message counts, admission/rate/dependency failures, RTT, and score histograms. Attach an OpenTelemetry or other `System.Diagnostics.Metrics` listener in the deployment host to export them. High-volume success logs are Debug-only, and repeated overload/dependency warnings are throttled while the failure counters retain every event.

## Redis Cluster keyspace

The v2 key prefixes use Redis hash tags so every multi-key Lua operation remains in one Cluster slot:

- `timing:leaderboard:v2:{seasonId}:scores|users`
- `timing:tickets:v2:{userId}:{dayId}:remaining|share-count|share-receipt:*`
- `timing:tickets:v2:{userId}:stage-stars:*|star-total|star-milestone:*`
- `timing:achievements:v2:{userId}:unlocked|stats|title`
- `timing:active-round:v1:{sha256(userId)}`

Leaderboard title reads issue independent per-user `GET` operations because a cross-user `MGET` is not valid across Cluster slots. The v2 prefixes intentionally do not read the old v1 development keyspace; migrate or discard v1 data before deployment.

## Daily tickets and weekly seasons

- The business timezone is `Asia/Seoul`.
- Five base tickets are available per Korean calendar day.
- One ticket is consumed atomically before a round starts.
- The sixth start request is rejected with `noTicketsRemaining`.
- Weekly seasons begin every Monday at 00:00 Korean time.
- Season IDs use the Monday date in `yyyyMMdd` format.

Development share receipts use `dev-share:<uniqueReceiptId>`. A share reward may only be claimed after all tickets are consumed, each receipt is accepted once, and at most three share tickets may be granted per day. Outside the `Development` environment the server rejects all share receipts until an Apps in Toss share receipt or server callback verifier is implemented.

## Authentication

Development mode accepts tokens in the form `dev:<userId>`. User IDs may contain ASCII letters, digits, `.`, `_`, and `-`, with a maximum length of 64 characters.

This adapter is deliberately rejected outside the `Development` environment.

For Apps in Toss deployment, set:

```bash
export Authentication__Mode=AppsInTossGameUserKey
```

The web client should be built with `VITE_AUTH_MODE=toss`. It calls `getUserKeyForGame()` inside the Apps in Toss WebView and sends the returned hash in the WebSocket authentication packet. The server validates the token shape and derives the stored user ID as `toss-game-<sha256-base64url>`, so the raw Toss hash is not written into Redis key names or leaderboard entries.

This is the game mini-app identity path recommended by the Apps in Toss user hash key guide. Full Toss Login via `appLogin()` is a different OAuth flow and requires partner API mTLS certificates, token exchange, and user-info handling before it can be used for personal data.

## Verify

```bash
dotnet test
```
