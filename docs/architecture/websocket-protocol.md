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
2. The client must send `authenticate` within the configured authentication window (eight seconds by default). iOS clients that support rewarded tickets send `iosRewardTickets: true` alongside `token`. Omitted/false retains the released iOS 1.0.0 response shape: sharing/advertising disabled and ad IDs null. Toss clients omit this iOS-only capability. This capability controls feature compatibility, not authorization; every reward is still independently verified.
3. The server sends `authenticated`, including the authenticated `userId` and a session ID.
4. The server sends several `latencyProbe` messages; the client immediately echoes each probe ID with `latencyProbeAck`.
5. The client samples `ping`/`pong` to estimate the server clock offset.
6. The authenticated client sends `startRound`; the server atomically consumes a daily ticket and responds with a future scheduled start in `roundStarted`.
7. The client sends `stopRound` with the issued round ID; the server responds with `roundResult`.
8. The client may send `getLeaderboard`; the server responds with daily score rankings or weekly/monthly/all-time point rankings depending on `leaderboardId`.
9. The client normally sends `getBootstrap` to fetch player state, leaderboard, and achievements in one response. Individual queries remain available.
10. The client may send `getAchievementProfile` and `equipTitle` for persistent achievements and a representative title.
11. An exhausted client may send `claimShareReward` after a valid share-reward
    event.
12. An exhausted client may send `claimAdReward` only after the rewarded-ad
    SDK emits `userEarnedReward`.
13. The authenticated client may also send `ping`; the server responds with `pong`.

Development authentication payload:

```json
{
  "type": "authenticate",
  "requestId": "auth-1",
  "sentAtUnixMs": 1710000000123,
  "payload": { "token": "dev:player-1" }
}
```

Apps in Toss production authentication wraps the one-time result of `appLogin()` as the token string:

```json
{
  "type": "authenticate",
  "requestId": "auth-1",
  "sentAtUnixMs": 1710000000123,
  "payload": {
    "token": "{\"scheme\":\"appsInTossLogin\",\"authorizationCode\":\"one-time-code\",\"referrer\":\"DEFAULT\"}"
  }
}
```

`referrer` is exactly `DEFAULT` or `SANDBOX`. The server exchanges the code with the Apps in Toss API over mTLS and authenticates only the `userKey` returned by `login-me`. Invalid, expired, and replayed codes all receive the ordinary authentication rejection without exposing upstream details.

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

`gameMode` is required and accepts only `daily` or `story`. Story requests must also include `stageId`; missing, legacy `weekly`, and unknown values return `invalidMessage` without consuming a ticket or acquiring a round lease.

The response includes the server-issued `roundId`, `targetDurationMs`, `startedAtUnixMs`, `seasonId`, post-consumption `remainingTickets`, `isRankedAttempt`, `gameMode`, `stageId`, `blindStartMs`, `gimmickType`, and `gimmickStartMs`. The default `TimingGame:StartLeadTimeMs` is `1500`, so clients must schedule their monotonic visual timer and start cue at the future `startedAtUnixMs`. Stop that round with:

```json
{
  "type": "stopRound",
  "requestId": "stop-1",
  "sentAtUnixMs": 1710000010123,
  "payload": { "roundId": "server-issued-round-id" }
}
```

`roundResult` contains `rawElapsedMs`, the applied `latencyCompensationMs`, the corrected `elapsedMs`, `networkRoundTripMs`, `scoreMs`, and `isPerfect`. `scoreMs` is the absolute difference between corrected elapsed time and the target, so lower values rank better. Values are rounded to 0.001 ms for result audit and stage stars/achievements. Daily leaderboard storage and daily tier evaluation quantize that value to the nearest visible 1 ms (`AwayFromZero`) so hidden sub-millisecond digits cannot decide rank. Equal leaderboard scores are ordered by the earlier server achievement time. A result is perfect when the corrected score is within the configured tolerance, inclusive.

The server measures probe RTT with its own monotonic clock and uses half of the minimum accepted sample as estimated inbound latency. Compensation is capped by `TimingGame:MaximumLatencyCompensationMs` and never accepts a client-provided timing value. Missing, invalid, or excessively slow probe samples result in zero compensation.

It also reports:

- `leaderboardRecorded`: Redis accepted or retained the user's score
- `isPersonalBest`: this result replaced the user's previous best
- `leaderboardRank`: rank immediately after submission, or `null` when Redis was unavailable
- `previousLeaderboardRank` and `leaderboardRankDelta`: prior rank and positive upward movement; both are `null` on first entry
- `isRankedAttempt`: true for every ticket-consuming daily round and false for story rounds
- story results also include `stageStars`, `stageMaxStars`, and refreshed `stageProgress`

Gameplay results are still returned when Redis is unavailable.

The server measures elapsed time with its monotonic clock. Envelope timestamps are metadata and cannot influence the score. Each connection may have only one active round.

The server also permits only one active round per authenticated user across concurrent WebSocket connections and server replicas by acquiring a Redis lease. A round open longer than the configured maximum duration expires with `roundExpired`. If Redis cannot coordinate the lease, start is rejected with `roundCoordinationUnavailable`.

Request the leaderboard with an optional per-page limit and zero-based offset.
The configured default limit is 10 and the maximum page size is 100; this is
not a limit on the number of stored rankers:

```json
{
  "type": "getLeaderboard",
  "requestId": "leaderboard-1",
  "sentAtUnixMs": 1710000010123,
  "payload": { "limit": 100, "leaderboardId": "alltime", "offset": 0 }
}
```

`leaderboardId` accepts the convenience aliases `daily`, `weekly`, `monthly`, and `alltime`. They resolve to `daily:<yyyyMMdd>`, `weekly_points:<weekStartYyyyMMdd>`, `monthly_points:<yyyyMM>`, and `alltime_points`. Omit `leaderboardId` for the current daily leaderboard.

Responses include `offset` and nullable `nextOffset`. Request `nextOffset` to
continue, and stop when it is null. Ranks remain absolute (the second 100-row
page starts at rank 101). The bootstrap leaderboard includes the same metadata
for its first page. Omitting `offset` preserves the first-page behavior of older
clients. Negative or overflowing offsets return `invalidLeaderboardOffset`.
Point ties keep earlier first award, then ordinal user ID order across pages.
The 1.2.5 client reads all pages for the all-time tab before displaying the
complete list, including after reconnect/refresh. Scrolling performs no network
requests. Daily/weekly/monthly displays and daily top-100 settlement are unchanged.
All-time rankers are users with settled ranking points, not all registered users.

iOS clients advertising `iosRewardTickets: true` can also request `leaderboardId: "stage"`
when `playerState.stageLeaderboardEnabled` is true. Its `seasonId` is `stage` and
`seasonEndsAtUnixMs` is 0: it never resets and has no ticket or point rewards.
The server projects contiguous, server-owned stage progress into a separate Redis
sorted set and backfills existing profiles before becoming ready. Each entry adds
`stageNumber` (one-based maximum reached/unlocked stage); `scoreMs` is 0 and
`tier` is `unranked`. The response adds nullable `currentPlayerStageRank` and
`currentPlayerStageNumber`. Equal stages share competition ranks (1, 1, 3), with
stable user ordering inside a tie. Pagination offsets count entries, not ranks.
The iOS client collects all pages before displaying the stage board. Account
deletion removes this index entry as well as the source progress. Older iOS and
Toss clients cannot request this board and retain their existing rankings.

Each `leaderboard` entry contains `rank`, a non-reversible public `userId`, deterministic `displayName`, `isCurrentUser`, `scoreMs`, `achievedAtUnixMs`, `tier`, and optional `equippedTitle`. Raw authentication identifiers are never returned. For point leaderboards, `scoreMs` carries the accumulated point total for backward compatibility with the shared leaderboard DTO. The response also carries `seasonId` and `seasonEndsAtUnixMs`. Each user has one personal-best entry per leaderboard. Daily timing scores are sorted ascending; point leaderboards are sorted descending.

### Opt-in iOS live ranking

An iOS client authenticated as an Apple user with `iosRewardTickets: true` may request
`{"leaderboardId":"weekly","limit":100,"live":true,"previousPeriod":false,"knownRevision":"..."}`.
`live` is supported for `daily`, `weekly`, and `monthly` when `LiveLeaderboard:Enabled`
is enabled. Omitting the flag preserves the legacy response and settled-score semantics;
new nullable live fields are omitted from legacy JSON. Toss, all-time, stage rankings,
`getBootstrap`, reward settlement, and timing judgement retain their existing behavior.

A live response adds `live`, `revision`, `unchanged`, `refreshAfterMs`, `previousPeriod`,
`periodStartsAtUnixMs`, `dayId`, `comparisonDayId`, and `rankChangeBasis`, plus optional
`currentPlayerRank`, `currentPlayerScore`, `currentPlayerPreviousRank`,
`currentPlayerRankDelta`, and `currentPlayerIsNew`. Weekly/monthly entries add optional
`previousRank`, `rankDelta`, and `isNew`; positive delta means an improved rank.
For these point boards `scoreMs` remains the current total, in points.

Weekly/monthly totals include the current day's top-100 placement points. The prior-day
comparison excludes that contribution and stays within the same week/month. On the first
day of a period, new participants have `isNew: true`. Reading the view does not write
points, tickets, rewards, or settlement records. An atomic Redis read reconciles missing
deliveries within the existing three-day settlement recovery window, checking operation
IDs and immutable ledger awards to avoid duplication during partial delivery.
Existing first-award ordering is retained; as-yet-unawarded participants use day-end plus
daily rank as a provisional tie order until normal settlement supplies the durable order.

Daily responses use `rankChangeBasis: "previousRefresh"`; the client compares consecutive
successful refreshes for the same period. Initial display, reconnect, and day change have
no comparison. `NEW` means an entrant absent from the prior visible list (or absent from
the prior-day point ranking), not a newly registered account. Weekly/monthly responses use
`"previousDay"`. `previousPeriod: true` supports closed weekly/monthly views with basis
`"none"`; the UI exposes only **last week**, which fits the existing 21-day key retention.
Do not expose last month without extending retention first.

The client polls every five seconds only while the iOS ranking screen is visible,
foregrounded, and connected. It skips overlapping requests, historical results, all-time,
and stage views; stale tab responses are discarded. A five-second shared server cache
coalesces concurrent readers into at most one refresh per period. Typical freshness is
within roughly ten seconds plus network latency. A revision is bound to the requesting
user/page. Matching `knownRevision` returns `unchanged: true` and an empty `entries` array;
clients retain their existing list while merging current-player metadata. A player outside
the daily top page still receives a fresh personal standing. If the server does not support
live responses, the client falls back to manual legacy refreshes.

Request the authenticated player's main-screen state:

```json
{
  "type": "getPlayerState",
  "requestId": "state-1",
  "sentAtUnixMs": 1710000010123,
  "payload": {}
}
```

`playerState` contains the Korean business-day ID, total remaining tickets, `rankedAttemptsRemaining`, base tickets, today's independent share/ad bonus counts, `maximumAdBonusTickets`, the server-owned `shareRewardEnabled` and `adRewardEnabled` feature flags, the configured `adRewardAdGroupId` when enabled, the nested `storyInterstitialAd` placement and frequency policy, current season end, personal best, daily rank/tier, equipped title, and weekly/monthly/all-time point totals with ranks. The current policy supplies three base tickets per Korean day and an ad maximum of two. `rankedAttemptsRemaining` is retained for protocol compatibility and always equals `remainingTickets`: every base, star, share, and ad ticket starts a ranked daily round that can update the daily leaderboard, daily point settlement, and `rankingAce` progress. A client must hide each reward action unless its corresponding server flag is enabled. The client loads ad group IDs and frequency limits from this server payload rather than duplicating them in the client build.

`playerState.storyInterstitialAd` contains `enabled`, nullable `adGroupId`,
`firstEligibleTransition`, `transitionInterval`,
`maximumImpressionsPerDay`, `minimumIntervalSeconds`, and
`rewardedAdSuppressionSeconds`. The group ID is `null` whenever the placement
is disabled, while policy values remain present so clients can validate and
diagnose the effective remote configuration.

For initial screen loading, request all required data with one message:

```json
{"type":"getBootstrap","requestId":"bootstrap-1","sentAtUnixMs":1710000010123,"payload":{"leaderboardLimit":10}}
```

The `bootstrap` response contains `playerState`, `leaderboard`, `dailyRankingPointPolicy`, `achievementProfile`, `dailyChallenge`, additive `nextDailyChallenge`, and server-authoritative `stageProgress`. Stage progress includes `totalStars`, `highestUnlockedStageId`, and each played stage's `maxStars` and `bestScoreMs`. Their independent Redis reads execute concurrently where applicable.

`dailyRankingPointPolicy` is the single server-owned source for both the reward sheet and settlement boundaries. It contains contiguous positive `bands` through `topEligibleRank`, plus settlement semantics: the best verified daily result is selected, equal daily errors prefer the earlier achievement, and equal weekly/monthly/all-time point totals prefer the user whose first point award in that period was earlier. Clients must render these values instead of duplicating a production reward table.

`dailyChallenge` is generated by the server from the Korean day ID and is stable for the entire day, including across server restarts. Through 2026-07-21 it uses the legacy 3,000-10,000 ms range in 250 ms steps. From the 2026-07-22 Korean day boundary, targets are whole seconds from 3 through 10, never repeat on consecutive days, and a blind challenge is at least 5 seconds. Daily ranking rounds must use this payload instead of a client-side random target:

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

`nextDailyChallenge` has the same shape and contains the challenge for the next Korean calendar day. Clients may use it for a read-only preview, but must continue to start rounds from the current server-owned `dailyChallenge`. The field is additive so an older QA server may omit it; clients should hide the preview in that case.

Daily gimmick types are `None`, `DailyBlind`, `DailyShake`, `DailyGlitch`, and `DailyPulse`. A deterministic seven-day shuffle bag includes every type and prevents three identical days in a row. `None` supplies a recovery day. `DailyBlind` is never paired with less than two seconds of initially visible timing; `gimmickStartMs` is otherwise normally three seconds before the target. For non-blind gimmicks, `blindStartMs` equals `targetDurationMs` so older clients do not accidentally hide the timer.

In Development, claim one share ticket after reaching zero remaining tickets:

```json
{
  "type": "claimShareReward",
  "requestId": "share-1",
  "sentAtUnixMs": 1710000010123,
  "payload": {
    "source": "development",
    "dayId": "20260719",
    "receiptToken": "dev-share:unique-receipt-0001",
    "rewardAmount": 1,
    "rewardUnit": "랭킹 티켓"
  }
}
```

Apps in Toss production sends the console-configured `contactsViral` result with the
authoritative server day and a client-generated retry identifier:

```json
{
  "type": "claimShareReward",
  "requestId": "share-1",
  "sentAtUnixMs": 1710000010123,
  "payload": {
    "source": "contactsViral",
    "dayId": "20260719",
    "claimId": "8f91ee44f5e446d9ae5df24cda20a961",
    "receiptToken": "contacts-viral:8f91ee44f5e446d9ae5df24cda20a961",
    "rewardAmount": 5,
    "rewardUnit": "랭킹 티켓"
  }
}
```

Apps in Toss production rejects every development receipt and accepts only the exact
registered module configuration, current server day, amount/unit, claim-ID
format, and matching compatibility token while the feature flag is enabled. It
derives a one-through-five ticket count from the registered per-recipient amount and
rejects larger, fractional, or over-limit batches. The client creates `claimId`
once after the first valid `sendViral` event and persists the latest verified
recipient count under the authenticated user and server day until the server
acknowledges it. The server operation ID includes the registered module and
claim ID, while Redis namespaces it by authenticated user and Korean business
day. Redis atomically requires zero remaining tickets, enforces the five-ticket
daily limit, grants the verified batch, and makes a lost-response retry
idempotent.

iOS uses the same `claimShareReward` envelope with `source: "iosShare"` and
`rewardAmount: 1`, `rewardUnit: "랭킹 티켓"`. Before opening the native share
sheet it obtains the payload from authenticated `POST /api/ios/share/opportunity`.
The server-generated claim ID and Data Protection receipt bind the reward to an
Apple account, current business day, account deletion generation and 24-hour
expiry. iOS submits and persists that payload only after a sharing activity
completes; cancellation, copying, printing and saving do not qualify. A completed
share-sheet activity is not independent server proof of delivery or installation.
The existing atomic ticket grant enforces exhaustion, at most five share tickets
per day, and idempotent retry. `IosShareReward:Enabled` controls the server flag,
receipt issuance and validation together. A disabled or expired receipt is
rejected; a client clears an invalid pending receipt before offering a new share.

The successful response includes the grant size so clients can reconcile a
batched claim without guessing:

```json
{
  "type": "shareRewardGranted",
  "requestId": "share-1",
  "sentAtUnixMs": 1710000010223,
  "payload": {
    "dayId": "20260719",
    "remainingTickets": 5,
    "ticketsGranted": 5,
    "shareBonusTicketsGrantedToday": 5
  }
}
```

`contactsViral` does not provide a signed receipt, event ID, or server callback,
so `claimId` and `receiptToken` are compatibility/idempotency fields, not
cryptographic proof that a share occurred. Toss Login, the fixed
non-transferable reward, and the five-ticket per-user/day limit bound the
accepted client-trust risk.

After the Apps in Toss SDK emits `userEarnedReward`, claim the separately
limited ad ticket with the server-provided ad group ID:

```json
{
  "type": "claimAdReward",
  "requestId": "ad-reward-1",
  "sentAtUnixMs": 1710000010123,
  "payload": {
    "dayId": "20260719",
    "claimId": "f1729ab840e94e01a78e2cd57dc2915b",
    "receiptToken": "ait-rewarded-ad:f1729ab840e94e01a78e2cd57dc2915b",
    "adGroupId": "ait-ad-test-rewarded-id",
    "rewardAmount": 1,
    "rewardUnit": "랭킹전 티켓"
  }
}
```

`adRewardGranted` returns `dayId`, `remainingTickets`, and
`adBonusTicketsGrantedToday`. The server accepts only its current Korean day,
configured ad group ID, lowercase 128-bit claim ID, matching compatibility
token, amount `1`, and unit `랭킹전 티켓`. Redis atomically requires zero
remaining tickets, grants a fixed `+1`, makes retries idempotent, and enforces
the server-configured maximum of two ad bonus tickets per authenticated user
and Korean day. Because each successful claim grants one ticket, the player
must consume that ticket before another ad claim can pass the zero-ticket
check. The ad count and receipt keys are independent from the share-reward
limit of five tickets per Korean day.

The SDK event is not a signed receipt and Apps in Toss does not currently
provide a server callback for this flow. `claimId` and `receiptToken` therefore
provide retry idempotency, not cryptographic proof of ad completion. The
accepted risk is bounded by Toss authentication, a low-value non-transferable
ticket, exact server-owned configuration, and the independent two-per-day cap.
Never claim from `dismissed`; only `userEarnedReward` may create a claim.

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

Round results include `achievementsRecorded`, `totalRoundsPlayed`, and `newAchievements`. The current persistent achievement/title catalog is:

| ID | Title | Unlock rule |
| --- | --- | --- |
| `perfectZero` | 무오차의 순간 | First score within 0.5 ms |
| `firstRound` | 첫 발걸음 | Complete one round |
| `tenRounds` | 시간 여행자 | Complete ten rounds |
| `fiftyRounds` | 초침 수련자 | Complete fifty rounds |
| `hundredRounds` | 시간 탐구자 | Complete one hundred rounds |
| `silverTier` | 은빛 초침 | First score within 100 ms |
| `nearMiss` | 황금빛 조율자 | First score within 50 ms |
| `humanStopwatch` | 신의 경지 | First score within 10 ms |
| `miracle001` | 0.001초의 기적 | First score within 1 ms |
| `precisionApprentice` | 정밀 입문자 | Accumulate ten scores within 100 ms |
| `precisionMaster` | 정밀의 달인 | Accumulate ten scores within 50 ms |
| `stopwatchAvatar` | 초시계의 화신 | Accumulate five scores within 10 ms |
| `steadyStreak` | 흔들림 없는 손 | Hit five consecutive scores within 100 ms |
| `goldenStreak` | 금빛 연속 박자 | Hit three consecutive scores within 50 ms |
| `metronome100` | 인간 메트로놈 | Clear the first boss story stage |
| `darkness110` | 어둠의 지배자 | Clear stage 110 |
| `ghost120` | 유령 박자 | Clear stage 120 |
| `grandmaster130` | 시간의 지배자 | Clear stage 130 |
| `riftWitness131` | 균열의 목격자 | Clear stage 131 |
| `frozenWorld135` | 멈춘 세계의 생존자 | Clear stage 135 |
| `riftMaster140` | 시공의 지배자 | Clear stage 140 |
| `riftPerfect140` | 초월의 조율자 | Clear stage 140 with three stars |
| `storyRunner` | 스테이지 러너 | Clear ten story stages |
| `starCollector` | 별 수집가 | Clear ten story stages with three stars |
| `rankingAce` | 랭킹전 에이스 | Accumulate three daily ranking scores within 50 ms |
| `blindStarter` | 블라인드 입문자 | Score within 100 ms during a blind gimmick |
| `blindMaster` | 암전의 감각 | Accumulate three blind-gimmick scores within 50 ms |
| `shakeMaster` | 흔들림 파훼자 | Score within 80 ms during a shake gimmick |
| `glitchReader` | 글리치 해독가 | Score within 80 ms during a glitch gimmick |
| `ghostConductor` | 잔상의 지휘자 | Score within 80 ms during a ghost-trail gimmick |
| `pulseKeeper` | 맥동 조율사 | Score within 80 ms during a pulse gimmick |
| `complexBreaker` | 복합 기믹 브레이커 | Score within 100 ms during a complex-glitch gimmick |
| `pigeon` | 삐끗한 타이머 | Accumulate ten scores with at least 1000 ms error |
| `lucky777` | 럭키 세븐 | Finish with an elapsed time ending in x.777 seconds |

Request `getAchievementProfile` with an empty payload to receive all unlocked achievements, the total round count, and the equipped title. Equip an unlocked title with:

```json
{
  "type": "equipTitle",
  "requestId": "title-1",
  "sentAtUnixMs": 1710000010123,
  "payload": { "achievementId": "humanStopwatch" }
}
```

Unlocking, round-count increments, cumulative/streak metrics, story-stage gates, gimmick-specific checks, and precision milestones are atomic Redis operations. Equipped titles are included in player state and leaderboard entries.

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
Production upgrades also require an exact configured HTTPS `Origin`; missing or unlisted origins return HTTP `403`. Trusted forwarded headers are applied before per-IP admission so clients behind Caddy are counted independently.
