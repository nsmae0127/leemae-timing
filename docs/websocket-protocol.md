# Timing WebSocket protocol v2

## Transport

- Endpoint: `/ws`
- Encoding: UTF-8 JSON text frames
- Maximum message size: 16 KiB by default
- JSON property names: `camelCase`
- Timestamps: signed 64-bit Unix milliseconds

Every application message uses this envelope:

```json
{
  "type": "messageType",
  "requestId": "optional-client-id",
  "sentAtUnixMs": 1710000000123,
  "payload": {}
}
```

`requestId` is optional and is echoed by direct responses. The server rejects malformed envelopes and binary frames.

## Session sequence

1. The server sends `hello`, including `protocolVersion` and `serverTimeUnixMs`.
2. The client must send `authenticate` within five seconds.
3. The server sends `authenticated`, including the authenticated `userId` and a session ID.
4. The server sends several `latencyProbe` messages; the client immediately echoes each probe ID with `latencyProbeAck`.
5. The client samples `ping`/`pong` to estimate the server clock offset.
6. The authenticated client sends `startRound`; the server atomically consumes a daily ticket and responds with a future scheduled start in `roundStarted`.
7. The client sends `stopRound` with the issued round ID; the server responds with `roundResult`.
8. The client may send `getLeaderboard`; the server responds with the current weekly `leaderboard`.
9. The client normally sends `getBootstrap` to fetch player state, leaderboard, and achievements in one response. Individual queries remain available.
10. The client may send `getAchievementProfile` and `equipTitle` for persistent achievements and a representative title.
11. An exhausted client may send `claimShareReward` with a verified receipt.
12. The authenticated client may also send `ping`; the server responds with `pong`.

Development authentication payload:

```json
{
  "type": "authenticate",
  "requestId": "auth-1",
  "sentAtUnixMs": 1710000000123,
  "payload": { "token": "dev:player-1" }
}
```

Ping payload:

```json
{
  "type": "ping",
  "requestId": "ping-1",
  "sentAtUnixMs": 1710000000123,
  "payload": { "clientTimeUnixMs": 1710000000123 }
}
```

Start a server-authoritative timing round:

```json
{
  "type": "startRound",
  "requestId": "start-1",
  "sentAtUnixMs": 1710000000123,
  "payload": { "gameMode": "daily" }
}
```

`gameMode` is optional. Omit it for the default weekly timing round, pass `daily` for the daily ranking challenge, or pass `story` with `stageId` for story mode.

The response includes the server-issued `roundId`, `targetDurationMs`, `startedAtUnixMs`, `seasonId`, post-consumption `remainingTickets`, `gameMode`, `stageId`, `blindStartMs`, `gimmickType`, and `gimmickStartMs`. With the default `TimingGame:StartLeadTimeMs` of `0`, `startedAtUnixMs` is the accepted server start time. If a future lead time is configured, clients must align their visual monotonic timer with `startedAtUnixMs`. Stop that round with:

```json
{
  "type": "stopRound",
  "requestId": "stop-1",
  "sentAtUnixMs": 1710000010123,
  "payload": { "roundId": "server-issued-round-id" }
}
```

`roundResult` contains `rawElapsedMs`, the applied `latencyCompensationMs`, the corrected `elapsedMs`, `networkRoundTripMs`, `scoreMs`, and `isPerfect`. `scoreMs` is the absolute difference between corrected elapsed time and the target, so lower values rank better. Values are rounded to 0.001 ms for transport. A result is perfect when the corrected score is within the configured tolerance, inclusive.

The server measures probe RTT with its own monotonic clock and uses half of the minimum accepted sample as estimated inbound latency. Compensation is capped by `TimingGame:MaximumLatencyCompensationMs` and never accepts a client-provided timing value. Missing, invalid, or excessively slow probe samples result in zero compensation.

It also reports:

- `leaderboardRecorded`: Redis accepted or retained the user's score
- `isPersonalBest`: this result replaced the user's previous best
- `leaderboardRank`: rank immediately after submission, or `null` when Redis was unavailable

Gameplay results are still returned when Redis is unavailable.

The server measures elapsed time with its monotonic clock. Envelope timestamps are metadata and cannot influence the score. Each connection may have only one active round.

The server also permits only one active round per authenticated user across concurrent WebSocket connections and server replicas by acquiring a Redis lease. A round open longer than the configured maximum duration expires with `roundExpired`. If Redis cannot coordinate the lease, start is rejected with `roundCoordinationUnavailable`.

Request the leaderboard with an optional limit. The configured default is 10 and the maximum is 100:

```json
{
  "type": "getLeaderboard",
  "requestId": "leaderboard-1",
  "sentAtUnixMs": 1710000010123,
  "payload": { "limit": 10 }
}
```

Each `leaderboard` entry contains `rank`, `userId`, `scoreMs`, `achievedAtUnixMs`, and `tier`. The response also carries `seasonId` and `seasonEndsAtUnixMs`. Each user has one personal-best entry. Equal scores are ordered by the Redis-server time at which they were first achieved, then by user ID when both time and score are identical.

Request the authenticated player's main-screen state:

```json
{
  "type": "getPlayerState",
  "requestId": "state-1",
  "sentAtUnixMs": 1710000010123,
  "payload": {}
}
```

`playerState` contains the Korean business-day ID, remaining and base tickets, today's share bonus count, current season end, personal best, rank, and tier.

For initial screen loading, request all required data with one message:

```json
{"type":"getBootstrap","requestId":"bootstrap-1","sentAtUnixMs":1710000010123,"payload":{"leaderboardLimit":10}}
```

The `bootstrap` response contains `playerState`, `leaderboard`, `achievementProfile`, and `dailyChallenge`. Their independent Redis reads execute concurrently where applicable.

`dailyChallenge` is generated by the server from the Korean day ID and is stable for the entire day, including across server restarts. The default soft-launch range is 3,000-10,000 ms in 250 ms steps. Daily ranking rounds must use this payload instead of a client-side random target:

```json
{
  "dayId": "20260626",
  "targetDurationMs": 7750,
  "blindStartMs": 7750,
  "gimmickStartMs": 4750,
  "gimmickType": "DailyPulse",
  "title": "맥동",
  "description": "마지막 3초 구간에서 초 표시가 강하게 맥동합니다."
}
```

Daily gimmick types are `DailyBlind`, `DailyShake`, `DailyGlitch`, and `DailyPulse`. `gimmickStartMs` is normally three seconds before the target. For non-blind gimmicks, `blindStartMs` equals `targetDurationMs` so older clients do not accidentally hide the timer.

In Development only, claim a share ticket after reaching zero remaining tickets:

```json
{
  "type": "claimShareReward",
  "requestId": "share-1",
  "sentAtUnixMs": 1710000010123,
  "payload": { "receiptToken": "dev-share:unique-receipt-0001" }
}
```

The receipt is hashed before it is used as a Redis idempotency key. Production must replace the development verifier with an Apps in Toss verified share callback or receipt.

Tier defaults are `timeMaster` (≤10 ms), `gold` (≤50 ms), `silver` (≤100 ms), `bronze` (≤250 ms), and `participant`.

`pong` echoes `clientTimeUnixMs` and includes `serverReceivedAtUnixMs` and `serverSentAtUnixMs`. Clients may estimate RTT for display synchronization, but neither client timestamps nor client-reported latency modify the authoritative score.

Latency probes use the following server message and immediate client acknowledgement:

```json
{"type":"latencyProbe","sentAtUnixMs":1710000000123,"payload":{"probeId":"server-id","serverSentAtUnixMs":1710000000123}}
```

```json
{"type":"latencyProbeAck","sentAtUnixMs":1710000000124,"payload":{"probeId":"server-id"}}
```

## Achievements and titles

Round results include `achievementsRecorded`, `totalRoundsPlayed`, and `newAchievements`. The soft-launch persistent achievement catalog is:

| ID | Title | Unlock rule |
| --- | --- | --- |
| `firstRound` | 첫 발걸음 | Complete one round |
| `tenRounds` | 시간 여행자 | Complete ten rounds |
| `silverTier` | 은빛 초침 | First score within 100 ms |
| `nearMiss` | 황금빛 조율자 | First score within 50 ms |
| `humanStopwatch` | 신의 경지 | First score within 10 ms |
| `miracle001` | 0.001초의 기적 | First score within 1 ms |
| `precisionMaster` | 정밀의 달인 | Accumulate ten scores within 50 ms |
| `metronome100` | 인간 메트로놈 | Clear the first boss story stage |

Request `getAchievementProfile` with an empty payload to receive all unlocked achievements, the total round count, and the equipped title. Equip an unlocked title with:

```json
{
  "type": "equipTitle",
  "requestId": "title-1",
  "sentAtUnixMs": 1710000010123,
  "payload": { "achievementId": "humanStopwatch" }
}
```

Unlocking, round-count increments, the ten-round milestone, and precision cumulative counters are atomic Redis operations. Equipped titles are included in player state and leaderboard entries.

Unknown authenticated message types receive an `error` response without closing the connection.

## Private close codes

| Code | Meaning |
| ---: | --- |
| 4400 | Invalid message or JSON |
| 4401 | Authentication required or rejected |
| 4403 | Unsupported binary data |
| 4408 | Authentication timeout |
| 4409 | Message exceeds configured limit |
| 4410 | Authenticated session idle timeout |
| 4421 | Too many active sessions for the authenticated user |
| 4429 | Message rate limit exceeded |

Global and per-IP connection capacity is checked before WebSocket upgrade and returns HTTP `503` rather than a private close frame.
