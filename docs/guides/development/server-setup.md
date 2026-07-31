# Timing server setup

## Prerequisites

- .NET 10 SDK
- Redis 7 or newer for readiness checks
- PostgreSQL 16 or newer when durable point ledger or content mirror storage is enabled

The repository pins the .NET 10 feature band through `global.json` and permits later .NET 10 feature bands.

For the current AWS deployment and production activation procedure, see
[AWS deployment](../operations/aws-deploy.md).
For Redis/Postgres persistence details, see
[Database and persistence](../../architecture/database.md).

## Run locally

Set the Redis connection string and start the server in the Development environment:

```bash
export ASPNETCORE_ENVIRONMENT=Development
export ConnectionStrings__Redis=localhost:6379
dotnet run --project src/server/Timing.Server
```

The default HTTP address printed by ASP.NET Core exposes:

- `GET /health/live`: process liveness
- `GET /health/ready`: Redis/Postgres connectivity, loaded mTLS certificate
  validity in Toss Login mode, and the effective ticket/admission policy
  (`dailyBaseTickets`, `maximumAdBonusTickets`,
  `maximumConnectionsPerUser`)
- `GET /ws`: WebSocket upgrade endpoint

The server can start without Redis. In that state `/health/live` returns `200` and `/health/ready` returns `503`.

Redis stores leaderboard state under the configured `Leaderboard:KeyPrefix`:

- `<prefix>:{<seasonId>}:scores`: sorted set ordered by absolute timing error
- `<prefix>:{<seasonId>}:users`: hash mapping each user to their active sorted-set member

Score submission and personal-best replacement run in one Lua script. A player's worse or equal later result does not replace their best result.

Daily tickets use separate keys under `PlayTickets:KeyPrefix`. The current
policy is pinned by `PlayTickets:DailyBaseTickets=3`,
`PlayTickets:MaximumShareBonusTickets=5`, and
`PlayTickets:MaximumAdBonusTickets=2`. Consumption, independent share/ad reward
limits, star milestone rewards, and receipt idempotency also run in Lua scripts.
Ticket keys expire after two days; completed weekly leaderboard keys expire
after 21 days.

For production, enable Redis authentication, TLS where supported, and AOF persistence. `alltime_points` is intentionally persisted without Redis expiry. Daily ranking point awards can be written to Postgres through `Storage__PointLedgerMode=Postgres` so weekly/monthly/all-time point totals can be rebuilt or audited later.

## Postgres modes

The server supports optional Postgres-backed durable storage for two areas:

```bash
export Storage__Mode=Redis
export Storage__PointLedgerMode=Postgres
export Storage__ContentMode=Postgres
export PointLedger__KeyPrefix="timing:point-ledger:prod:v1"
export ConnectionStrings__Postgres="Host=<rds-endpoint>;Port=5432;Database=<db-name>;Username=<user>;Password=<password>;SSL Mode=VerifyFull;Root Certificate=/path/to/global-bundle.pem"
```

`Storage__PointLedgerMode=Postgres` records idempotent daily ranking point awards in `point_ledger_entries`. Redis still stores and serves the actual point leaderboards.

`PointLedger__KeyPrefix` scopes both Redis and Postgres ledger records. Give QA and production different values whenever they share a Postgres database; otherwise their settlement idempotency records can collide.

`Storage__ContentMode=Postgres` seeds the bundled `stages.json` and `titles.json` into versioned content tables for inspection and later admin tooling. Runtime stage validation still reads the bundled JSON through `StageCatalog`.

When Postgres point ledger mode is enabled, `/health/ready` requires both Redis and Postgres. Without Postgres point ledger mode, readiness only depends on Redis.

## Timing game configuration

The server owns the target duration and perfect-result tolerance:

```json
{
  "TimingGame": {
    "TargetDurationMs": 10000,
    "PerfectToleranceMs": 10,
    "StartLeadTimeMs": 1500,
    "MaximumLatencyCompensationMs": 75,
    "MaximumRoundDurationMs": 60000
  }
}
```

Clients only request round start and stop. Submitted client timestamps are never used to calculate elapsed time or score.

The default soft-launch configuration schedules each accepted round 1,500 ms in the future. Clients align their visual timer and start cue with `startedAtUnixMs`; this prevents response transit time from shortening an invisible or audio-led stage. The server measures WebSocket RTT with five server-originated probes and subtracts half of the minimum accepted RTT from stop arrival time, capped at 75 ms. Raw elapsed time and the applied correction are returned with every result for auditability.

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

In production, Caddy must be the only upstream and its exact address must be trusted explicitly. The forwarded-header middleware runs before connection admission, so `MaximumConnectionsPerIp` is evaluated against the real client address instead of Caddy's address:

```bash
export ReverseProxy__KnownProxies__0=127.0.0.1
export ReverseProxy__KnownProxies__1=::1
```

Only one forwarded hop is accepted. Caddy overwrites `X-Forwarded-For` and `X-Forwarded-Proto`; never expose the Kestrel port publicly. Production startup fails when the trusted proxy list is empty.

WebSocket browser origins are exact-match allowlisted before upgrade. Missing, malformed, HTTP, and unlisted origins are rejected with HTTP 403 in production:

```bash
export WebSocketSecurity__RequireOrigin=true
export WebSocketSecurity__AllowedOrigins__0=https://leemae-timing.apps.tossmini.com
```

The `Timing.Server` meter publishes active connections, directional message counts, admission/rate/dependency failures, RTT, score histograms, and analytics-pipeline drops. Attach an OpenTelemetry or other `System.Diagnostics.Metrics` listener in the deployment host to export process-level time series; defining a meter alone does not retain values across restarts.

Production game/balance reporting uses the separate `GameAnalytics` Redis aggregates. They record only low-cardinality counters and HyperLogLog unique-user estimates through a bounded background queue. High-volume success logs remain Debug-only, and repeated overload/dependency warnings are throttled. See [Game metrics](../operations/game-metrics.md).

## Redis Cluster keyspace

The v2 key prefixes use Redis hash tags so every multi-key Lua operation remains in one Cluster slot:

- `timing:leaderboard:v2:{seasonId}:scores|users|point-operations`
- `timing:leaderboard:v2:{weekly_points:yyyyMMdd}:scores|users`
- `timing:leaderboard:v2:{monthly_points:yyyyMM}:scores|users`
- `timing:leaderboard:v2:{alltime_points}:scores|users`
- `timing:tickets:v2:{userId}:{dayId}:remaining|ranked-remaining|share-count|share-receipt:*|ad-count|ad-receipt:*` (`ranked-remaining` is a compatibility mirror of `remaining`; share and ad limits are independent)
- `timing:tickets:v2:{userId}:star-milestone:*`
- `timing:achievements:v2:{userId}:unlocked|stats|title|story-cleared-stages|story-three-star-stages`
- `timing:stage-progress:v1:{userId}:stars|best-scores`
- `timing:active-round:v1:{sha256(userId)}`

On the first progress read after deployment, the server copies any legacy `timing:tickets:v2:{userId}:stage-stars:*` values into the new stage-progress star hash. Legacy records did not contain best scores, so those entries return `bestScoreMs: null` until the stage is played again.

Leaderboard title reads issue independent per-user `GET` operations because a cross-user `MGET` is not valid across Cluster slots. The v2 prefixes intentionally do not read the old v1 development keyspace; migrate or discard v1 data before deployment.

## Daily ranked tickets and point seasons

- The business timezone is `Asia/Seoul`.
- Three base ranked tickets are available per Korean calendar day.
- Daily mode consumes one ticket atomically before a round starts. Story mode does not consume a ticket.
- The next start request is rejected with `noTicketsRemaining` only when no base or bonus ticket remains.
- Share, rewarded-ad, and story-star milestone bonuses grant ranked tickets. Every consumed daily ticket starts with `isRankedAttempt: true` and can update the daily leaderboard. Share rewards grant one ticket per verified recipient up to five tickets per Korean day. Each verified rewarded ad grants `+1` only while the player has zero remaining tickets, up to an independent maximum of two ad tickets per Korean day. A 40-stage catalog grants milestones at 10, 20, ... 120 server-recorded stars, each only once.
- Story stages are unlocked sequentially from server-owned progress. Redis stores each stage's maximum stars and minimum score, and repeated clears cannot inflate unique-stage achievements.
- Bootstrap returns both the current `dailyChallenge` and a read-only `nextDailyChallenge`. Both are deterministically generated from Korean calendar dates, so the preview shown before midnight is identical to the challenge activated after midnight.
- Weekly seasons begin every Monday at 00:00 Korean time.
- Season IDs use the Monday date in `yyyyMMdd` format.

Development share claims use `dev-share:<uniqueReceiptId>`. Production accepts
only the configured Apps in Toss `contactsViral` source, per-recipient amount
`1`, and unit `랭킹 티켓`; a development receipt is always rejected there. A
production batch has total `rewardAmount` from `1` through `5` and also carries the
current server `dayId`, a 128-bit random `claimId`, and the matching
`contacts-viral:<claimId>` compatibility token. The latter two make a
lost-response retry idempotent but are not signed proof. In both environments a
reward may only be claimed after all tickets are consumed, and at most five
share tickets are granted per user and Korean day. Redis applies the
zero-ticket check, daily limit, idempotency marker, and verified one-through-five
ticket grant in one Lua operation.

Enable the registered production reward with:

```bash
export ContactsViralReward__Enabled=true
export ContactsViralReward__ModuleId=5cf78f1c-d0ab-45c3-a9b4-60b1069defdd
export ContactsViralReward__RewardAmount=1
export ContactsViralReward__RewardUnit='랭킹 티켓'
```

On AWS, keep `ContactsViralReward__Enabled` only in root-owned
`/etc/timing/prod-secrets.env`; the versioned release `prod.env` deliberately
does not set it. Setting the value to `false` and restarting the production
service is the immediate server-side kill switch. `/health/ready` reports the
effective value as `shareRewardEnabled`, and the client hides the action unless
the same flag arrives in `playerState`.

The official event has no signed receipt or callback ID, so an
authenticated custom client can still forge the event fields. The accepted
risk is bounded to five non-transferable ranked attempts per Toss account and
Korean day; stronger proof requires a future Toss-signed receipt or server
callback.

## Rewarded-ad ticket

The server owns the rewarded-ad group ID and exposes it in `playerState` only
when enabled. Missing or whitespace-only `AdReward__AdGroupId` disables the
feature. Every non-production environment accepts only the official rewarded
test group ID:

```bash
export AdReward__AdGroupId=ait-ad-test-rewarded-id
```

Production rejects every `ait-ad-test-*` ID at startup. Put the
console-issued live rewarded-ad ID in
root-owned `/etc/timing/prod-secrets.env`; do not add it to a client build or
the versioned production environment file:

```bash
AdReward__AdGroupId="<console-live-rewarded-ad-group-id>"
```

The registered server constants are amount `1` and unit `랭킹전 티켓`. A claim
is valid only after `userEarnedReward`, for an authenticated user, the current
server Korean day, the exact configured group/amount/unit, and a matching
`ait-rewarded-ad:<claimId>` compatibility token. Redis requires zero remaining
tickets, grants exactly one ranked ticket, and atomically enforces
`PlayTickets:MaximumAdBonusTickets=2` per user/day, with keys separate from the
independent five-ticket share reward. `playerState.maximumAdBonusTickets`
exposes the same server-owned maximum so the client can render progress and
stop offering a third ad.

Apps in Toss currently supplies no signed ad receipt or server callback.
Accordingly, the claim token prevents duplicate retries but cannot prove that
an unmodified client watched the ad. The accepted defense is deliberately
limited to two low-value, non-transferable ranked tickets per authenticated
account/day. Do not raise this limit without a Toss-signed verification
mechanism.

## Story interstitial ad

Story interstitials use a separate Apps in Toss ad group because the ad type is
determined by `adGroupId`. Missing or whitespace-only
`StoryInterstitialAd__AdGroupId` disables the placement. Non-production
environments accept only the official interstitial test group:

```bash
export StoryInterstitialAd__AdGroupId=ait-ad-test-interstitial-id
```

Production rejects every `ait-ad-test-*` ID. Store the console-issued live
interstitial ID only in root-owned `/etc/timing/prod-secrets.env`:

```bash
StoryInterstitialAd__AdGroupId="<console-live-interstitial-ad-group-id>"
```

The server includes the effective placement and frequency policy in
`playerState.storyInterstitialAd`. Initial policy values are transition `4` as
the first eligible transition, every `4` transitions thereafter, at most `2`
impressions per day, at least `300` seconds between interstitial impressions,
and `600` seconds of suppression after a rewarded-ad impression:

```bash
StoryInterstitialAd__FirstEligibleTransition="4"
StoryInterstitialAd__TransitionInterval="4"
StoryInterstitialAd__MaximumImpressionsPerDay="2"
StoryInterstitialAd__MinimumIntervalSeconds="300"
StoryInterstitialAd__RewardedAdSuppressionSeconds="600"
```

For the initial low-traffic release these frequency values are enforced by the
official client using per-user, per-server-day WebView storage. They are not
an authoritative cross-device account cap. Keep the server-side group-ID kill
switch available, and add an idempotent pre-show Redis reservation before
scaling acquisition traffic.

The group ID is an operational kill switch; clearing it and restarting the
service makes `enabled` false and omits the ID while retaining the policy
values for diagnostics.

### 3+2 policy production cutover

`maximumAdBonusTickets` is additive, so older clients continue to parse
`playerState`, but they do not use the field to hide a third ad. Activating the
two-ticket server limit before the compatible client is broadly loaded can
therefore let an older live session finish a third ad whose claim the server
must reject.

Never activate this policy server-first. Release the compatible client while
production still has `PlayTickets__DailyBaseTickets=5` and
`PlayTickets__MaximumAdBonusTickets=0`, wait at least one full Korean day so
ordinary WebView sessions reload the client, and only then activate
`DailyBaseTickets=3`, `MaximumAdBonusTickets=2`, and
`WebSocket:MaximumConnectionsPerUser=1` at a Korean day boundary.
Verify the released client bundle before cutover and monitor
`adBonusLimitReached`, `reward_earned`, and `server_granted` immediately after
it. If old-client traffic is still material, keep the old server policy; do not
make users watch an unrewarded ad.

Production persists those three values in the root-owned
`/etc/timing/prod-ticket-policy.env`, which `timing-server-prod.service` loads
after the release environment. On first activation, invoke the update helper
so its reviewed HTTP `503` maintenance gate begins from `23:59:00` through
`23:59:15` Asia/Seoul. It stops the old backend and atomically creates the
policy on the captured old day, keeps production gated until the KST day
changes, and only then starts the new binary. There is no midday bypass.

The rollback watchdog starts before Caddy changes, but its delay includes both
the remaining seconds to midnight and the full rollback timeout. Cutover,
finalize, and rollback share one kernel mutation lock; the separately tokened
watchdog retries until it can exclusively take over. The helper proves the
maintenance response through both loopback resolution and the production HTTPS
URL before stopping the backend. Finalize writes the durable active-release
marker before timer disarm, so a crash in that interval can still roll back.
A successful non-watchdog rollback cancels and proves inactive both the timer
and any watchdog service queued for restart before removing transition
markers; a successful watchdog exits zero after cleanup.

A committed policy is deliberately retained during binary rollback. Before
commit, the old binary and old policy can be restored only on the captured old
day; after the boundary the helper stays fail-closed on `503` with the backend
stopped. Do not remove the policy file, maintenance route, watchdog, mutation
lock, or transition markers manually to roll back application code.

The one-connection rule blocks only simultaneously authenticated sockets in
the current server process; its admission counter is not shared between
replicas. It is not an in-flight ad-opportunity reservation. If the socket
disconnects while the native ad is showing, another session can take over and
race the claim. Close that handoff with a Redis-backed per-user pre-show
reservation that survives socket loss, and distribute admission before
horizontal scaling.

## Authentication

Development mode accepts tokens in the form `dev:<userId>`. User IDs may contain ASCII letters, digits, `.`, `_`, and `-`, with a maximum length of 64 characters.

This adapter is deliberately rejected outside the `Development` environment.

For Apps in Toss deployment, set:

```bash
export Authentication__Mode=AppsInTossLogin
export Authentication__MtlsCertificatePath=/run/secrets/timing/toss-client-cert.pem
export Authentication__MtlsPrivateKeyPath=/run/secrets/timing/toss-client-key.pem
export Authentication__TossApiMaximumRequestsPerMinute=2800
```

The web client calls `appLogin()` and sends its one-time `authorizationCode` and `referrer` in the WebSocket authentication token. The server exchanges that code through the Apps in Toss partner API using mTLS, then calls `login-me`. Only the server-verified numeric `userKey` becomes a stable hashed internal ID. Access and refresh tokens are never returned to the WebView or stored by this session server.

The Toss client rejects redirects and cookies, verifies the returned token type is `Bearer`, and reserves both Toss API calls before beginning an exchange. The default sliding-window budget is 2,800 requests per minute, below the official 3,000 QPM application limit. A successful login costs two requests, so a single instance admits at most 1,400 fresh logins per minute. When running multiple instances, divide this setting across the instances or replace it with a shared Redis-backed budget; the official limit is aggregate per mini-app.

Upstream timeouts, HTTP 429/5xx responses, malformed upstream responses, and a locally exhausted request budget close the WebSocket with retryable status `1013`. Rejected or expired authorization codes remain non-retryable `4401` authentication failures.

`AppsInTossGameUserKey` is intentionally unsupported: a client-supplied game-user hash has no server-verifiable signature and allowed arbitrary synthetic accounts. Apps in Toss Login mode fails during startup if the certificate/key is absent, malformed, mismatched, expired, or not yet valid. Obtain and rotate the pair through the Apps in Toss console; never commit it to this repository.

The exact certificate loaded into the HTTP handler is also part of `/health/ready`; readiness changes to `503` if that in-memory certificate later expires. This is a local check and does not call Toss on every health probe. Use the preflight script and a real Sandbox login to diagnose firewall, mTLS trust, or upstream availability separately.

The server checks the loaded certificate once per day and logs a warning during its final 30 days, then logs an error after expiry. Forward production warning/error logs to an alerting channel; the process cannot renew a console-issued certificate itself.

Validate issued material without printing it or copying it into the repository:

```bash
./scripts/verify-apps-in-toss-mtls.sh \
  --cert /secure/path/client-cert.pem \
  --key /secure/path/client-key.pem
```

The flow follows the official [Toss Login server exchange guide](https://developers-apps-in-toss.toss.im/login/develop.html) and [Apps in Toss mTLS integration guide](https://developers-apps-in-toss.toss.im/development/integration-process.html).

## Verify

```bash
dotnet test
```
