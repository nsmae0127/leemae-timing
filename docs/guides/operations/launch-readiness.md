# Launch readiness runbook

This runbook tracks the last checks required before releasing Timing through Apps in Toss.

## Current release endpoints

The browser QA endpoint and the Apps in Toss production endpoint are intentionally split so the GRAC/browser review URL can keep using development tokens while the AIT bundle uses server-verified Toss Login.

| Purpose | URL | Auth mode |
| --- | --- | --- |
| Browser/GRAC QA | `wss://13.124.169.109.sslip.io/ws` | `Development` |
| Apps in Toss production | `wss://prod.13.124.169.109.sslip.io/ws` | `AppsInTossLogin`; mTLS; active/enabled |

Current server services:

- `timing-server-dev.service`: active/enabled at `127.0.0.1:5092`; clean release `20260716T081025Z-cc72df383677-clean`; Redis/Postgres namespaces under `timing:qa:*`.
- `timing-server-prod.service`: active/enabled at `127.0.0.1:5091`; clean release `20260730T032915Z-fb7120025978-clean`; readiness dependency `redis+postgres+mtls`; share and rewarded-ad rewards enabled; ticket/ad/socket policy `3/2/1`.
- `previous-prod`: `20260721T050243Z-ccf00cd9cd14-clean`.

The console-issued mTLS pair passed certificate/private-key matching, Client
Authentication purpose, validity, and the Apps in Toss transport probe on
2026-07-16. It expires on 2027-08-10. The versioned AWS secret is readable by
the `timing-prod` account, while `/etc/timing/prod-secrets.env` remains
`root:root 0600`.

### Production release evidence

- Source commit: `cc72df38367714edd42e4c1d97c7c9ffe871310e` (`sourceDirty=false`).
- QA release: `20260716T081025Z-cc72df383677-clean`.
  - Pre-cutover backup ID: `20260716T081054Z`.
  - Release archive SHA-256: `92a97a5ca1cc818f26d34f787115f1367d9c51036fea7aaa5a1b24c7cd52a312`.
  - `Timing.Server.dll` SHA-256: `dadfee27d9dbb66e8e918e9f763d445a4ce905fddc3cf09c301b604d2c2dc3ba`.
- Production release: `20260716T081203Z-cc72df383677-clean`.
  - Pre-stage backup ID: `20260716T081245Z`.
  - Release archive SHA-256: `e0a9eacb6986ff0821e81444c4cffba68a2c82d9999bbec3166a54241d0d1210`.
  - `Timing.Server.dll` SHA-256: `dadfee27d9dbb66e8e918e9f763d445a4ce905fddc3cf09c301b604d2c2dc3ba`.
- Fail-closed rollback target: `20260716T010001Z-756a0782f450-clean`; its manifest and executable/DLL/environment hashes were revalidated before registration.

The real Toss Sandbox flow passed `appLogin -> generate-token -> login-me ->
authenticated WebSocket -> ranked round -> roundResult -> ranking`. The test
ticket was consumed, the active socket count returned to zero, and the
server-side completed round counter increased from the pre-test backup value
`12` to `14`.

Immediately before activation, test data was backed up and then removed only
from the allowlisted production scopes. The reset deleted 36 Redis
`timing:prod:*` keys and 9 PostgreSQL rows from
`timing:prod:point-ledger:v1`/`timing:point-ledger:v1`. It preserved 1,104 QA
Redis keys and 102 `timing:qa:point-ledger:v1` rows; before/after content and
absolute-expiry fingerprints matched.

Final off-host backup directory:
`/Users/leemae/timing-backups/20260716T085100Z`

- PostgreSQL: `ae10198b6107d3480b8edd84147a4c9c470536a004928bba301830aa265c2d0b`.
- Redis: `18fb6872e407b4eb28243d33d461ef83b84e258372403a10f479442a0e201243`.
- Scoped logical reset archive: `34bed7d92f630b0a9bc87f3763d96e392d2dba69c00db41def4c119b459c4abf`.

All three local SHA-256 values match AWS. The PostgreSQL archive passed remote
`pg_restore --list`; both compressed archives passed listing checks, and the
logical archive passed its relative `SHA256SUMS` check before and after an
independent extraction.

The AWS host also passed the post-deployment machine audit: kernel
`7.0.0-1008-aws`, no failed units or reboot requirement, key-only hardened SSH,
UFW plus the AWS security group exposing only `22/80/443`, and loopback-only
Redis/QA ports. Sixteen available OS updates were applied; four non-security
packages remain under Ubuntu phased rollout, with zero pending security updates
and unattended upgrades enabled.

Redis/Postgres namespaces remain separated so browser QA rankings, tickets,
achievements, stage progress, active-round leases, and point-ledger idempotency
cannot appear in the production app. After activation, QA readiness still
reported `20260716T081025Z-cc72df383677-clean` with `redis+postgres`.

The QA endpoint intentionally accepts synthetic development identities for
browser and review testing. It is isolated from production and rate-limited,
but it is not a production authentication boundary. Keep it active only while
QA/review access is needed; stopping `timing-server-dev.service` does not remove
the already installed versioned release.

## Post-release update notes

### Version 1.2.0 server activation evidence

Apps in Toss bundle `20260730-19` was released at 11:39 KST. At 12:30 KST
the explicitly approved `initial-preserve-day` update activated production
server `20260730T032915Z-fb7120025978-clean` with the persistent `3/2/1`
policy.

- Source commit:
  `fb7120025978dda7b30cd66131e1400428aa9386` (`sourceDirty=false`).
- Pre-stage backup ID: `20260730T033000Z`.
- Release archive SHA-256:
  `34a80dcca0654298d2f89d6e9c23449b609309be23d4eca44d66db4e50f25643`.
- Quiesced Redis audit: two `remaining` keys, two matching
  `ranked-remaining` keys, no orphan/mismatch/malformed values, distribution
  `0:1,7:1`, and zero `ad-count` or `ad-receipt` keys.
- Public readiness: `redis+postgres+mtls`, rewards enabled,
  `dailyBaseTickets: 3`, `maximumAdBonusTickets: 2`,
  `maximumConnectionsPerUser: 1`.
- WebSocket probes: both registered Toss origins `101`; untrusted origin
  `403`.
- Host state: service active/enabled, `NRestarts=0`, no failed units,
  warning-or-higher activation logs, transition markers, or active rollback
  units.

The first candidate `20260730T031944Z-be614e4ab5a1-clean` failed closed before
policy commit because its GNU `grep` expression did not normalize the CR byte
in `redis-cli INFO cluster`. Automatic rollback restored
`20260721T050243Z-ccf00cd9cd14-clean` and reopened traffic without changing
tickets or policy. The corrected helper strips CR from `INFO` and `ROLE`
output and has a regression test.

### 3+2 ticket-policy cutover invariants

The 3+2 rollout is complete only when public `/health/ready` reports
`dailyBaseTickets: 3`, `maximumAdBonusTickets: 2`, and
`maximumConnectionsPerUser: 1`. The last value blocks two simultaneously
authenticated sockets for one account in the current process. It is not an
in-flight ad-opportunity reservation: if the socket disconnects while the
native ad is showing, another session can take over and race the claim.

Before `cutover`, `prepare` must migrate `timing-server-prod.service` to load
the optional `/etc/timing/prod-ticket-policy.env` last without changing the
live main PID. This release attempt must not create the policy file during
staging. `prepare` must also install the hashed, reviewed Caddy maintenance
template without changing the active production route.

The standard first-activation path invokes `cutover` so its maintenance gate
starts between `23:59:00` and `23:59:15` Asia/Seoul. It has no implicit or
environment-variable-driven midday bypass. A separately reviewed
`cutover-preserve-day` action may be used only before the first policy file
exists. It requires the exact current KST day, rejects boundary-adjacent
execution, preserves every existing ticket key, and must prove from the
quiesced authoritative Redis primary that all remaining-ticket mirrors match
and no ad grant key exists. Both paths must record their previous target,
mode, old KST day, maintenance state, and rollback unit before traffic
changes, and the rollback timer must report active before traffic changes.

Cutover, finalize, and rollback must hold one kernel mutation lock. The
watchdog must use a distinct token, retry without taking over while that lock
is busy, and replace the logical lock owner only after it owns the kernel lock.
`prepare` must pass the production Ubuntu inherited-FD/separate-FD/release
`flock` preflight before staging.

Caddy must return `503` with `Retry-After: 60` and `Cache-Control: no-store`.
Both a loopback `--resolve` request and the actual production HTTPS URL must
prove that exact maintenance response before the old backend stops. Before
midnight, and only after the old process is inactive, the helper creates the
policy as a regular `root:root 0644` file containing only:

```dotenv
PlayTickets__DailyBaseTickets="3"
PlayTickets__MaximumAdBonusTickets="2"
WebSocket__MaximumConnectionsPerUser="1"
```

The standard `initial` mode must stay gated and stopped until the KST day
changes. `initial-preserve-day` deliberately skips that wait only after its
ticket audit succeeds and the confirmed day remains current; existing balances
remain untouched for that day. Either mode may reopen only after loopback and
public readiness prove the release, dependencies, and exact `3/2/1` values.
Exercise or inspect the rollback path before approval: every rollback must
gate and stop first, retain a committed policy, and prove that the previous
process inherited all three environment values. The initial 1.1.6 rollback
target does not expose the new readiness fields, so absence of all three
fields is a compatibility case only when the process environment check passes.
A partial response or any mismatched value is a rollback failure.

Before policy commit, recovery is allowed only while the captured old KST day
is still current. If the day changes first, or if the day changes while Caddy
is gating or the old service is stopping, keep `503`, keep the backend stopped,
and preserve the transition markers and watchdog for manual recovery. Disarm
the timer and any queued watchdog service, then prove both inactive before a
non-watchdog rollback removes markers. A successful watchdog run exits zero
after cleanup rather than self-stopping. Remove markers only after a
new-release cutover or previous-release rollback has passed its public checks.
Finalize must
atomically write the new `active-prod-release` while still holding the mutation
lock and before timer disarm. A crash after that commit remains recoverable:
the watchdog may roll back and write the previous active marker.

Treat a missing, symlinked, unreadable, or malformed rollback-unit marker as an
unknown live watchdog: retain `503`, stop the backend, and retain every marker.

Do not manually edit or remove the persistent file. The current helper is
pinned to the 3/2/1 triple and deliberately blocks staging over a different
existing policy; a future policy needs a separately reviewed transition and
rollback contract.

This guard assumes the current single production replica.
`WebSocketAdmissionController` is process-local, so do not scale horizontally
until admission is distributed across every replica. Even on one replica, the
disconnect-to-new-session handoff race remains until Redis owns a per-user
pre-show ad-opportunity reservation that survives socket loss.

Apps in Toss bundle `20260720-8` was released on 2026-07-20 at 08:41 KST and is
the current `1.1.1` service baseline. It replaced bundle `20260719-7`, the
`1.1.0` baseline released on 2026-07-19 at 21:35 KST.

1. Current console version: `20260720-8` / deployment ID `019f7af4-a66e-7f94-86a4-890e755921d6`.
2. Keep Toss Login consent limited to the per-app user identifier unless an unlink callback is implemented for broader scopes.
3. Bundle `20260720-8` enables the console-registered `contactsViral` module
   and rewarded-ad group against matching server-side per-user/day grant paths.
4. Keep only the two app-name-derived WebView origins in `WebSocketSecurity__AllowedOrigins`; do not add wildcard origins:
   - `https://leemae-timing.apps.tossmini.com`
   - `https://leemae-timing.private-apps.tossmini.com`
5. The current release adds the once-per-day rewarded-ad ticket, restores share
   claims after the native share screen or reconnect, removes duplicate ticket
   guidance, and replaces the unusable final-ticket retry action with available
   share/ad reward actions.

### Version 1.1.1 release record

The update completed server-first so the `1.1.1` client never went live without
its rewarded-ad claim API. The operator explicitly requested the guarded
midday exception after being warned that the single server restart disconnects
active WebSockets and does not refund an already consumed in-flight ticket.

Completed order:

1. The reviewed server candidate was prepared and smoke-tested with production
   traffic unchanged.
2. At 08:40:52 KST the operator-approved exception cut production over to
   `20260719T160004Z-2b0964046e01-clean`.
3. Public readiness returned `redis+postgres+mtls`,
   `shareRewardEnabled: true`, and `adRewardEnabled: true`; both Toss WebView
   origins returned WebSocket `101`, while an untrusted origin returned `403`.
4. The production service remained active/enabled with `NRestarts=0`, no
   warning-or-higher activation log or failed unit appeared, and all staged,
   in-flight, rollback, and deployment-lock markers were removed.
5. Apps in Toss bundle `20260720-8` was released at 08:41 KST and the console
   showed `현재 출시됨`.

Server evidence:

- Active production: `20260719T160004Z-2b0964046e01-clean`.
- Previous production: `20260719T072132Z-5ceaf1a90e19-clean`.
- Source commit: `2b0964046e0159106a07f100d754db99c36b8606`
  (`sourceDirty=false`).
- Release archive SHA-256:
  `b3995c88fda260a115f32ff2a2b00a3b406a19213842dbf623e4905267553aa9`.
- `Timing.Server.dll` SHA-256:
  `5d4de731348254c2195416c0000f38acef62df5277d854f7739c284f5c327082`.
- Pre-stage backup ID: `20260719T160024Z`.

Client evidence:

- Source commit: `397d22683eb8d44404fcd252e86f4ac7c5085d64`.
- File: `src/client/leemae-timing.ait`.
- Deployment ID: `019f7af4-a66e-7f94-86a4-890e755921d6`.
- SHA-256:
  `d308fe99e06867ce7b83b416257aa0d36be45ea9db39f1734d48f7831865c502`.
- Compressed size: `4,315,902` bytes.
- Expanded entry size: `22,920,311` bytes across 16 entries.
- SDK: `@apps-in-toss/web-framework` `2.10.6`.
- Console bundle/status: `20260720-8` / `현재 출시됨`.
- Released: 2026-07-20 08:41 KST.

### Version 1.1.0 release record

The update completed server-first so the `1.1.0` client never went live against
the incompatible `20260716T081203Z-cc72df383677-clean` server. The two existing
daily-ranking participants were confirmed as operator-controlled test accounts,
so the operator explicitly approved the guarded midday ranking-policy exception.

Completed order:

1. The matching server was prepared with production traffic left unchanged.
2. At 21:32 KST the operator-approved exception cut over production to
   `20260719T072132Z-5ceaf1a90e19-clean`.
3. Public readiness returned `redis+postgres+mtls` and
   `shareRewardEnabled: true`; both Toss WebView origins returned WebSocket
   `101`, while an untrusted origin returned `403`.
4. No warning-or-higher server log appeared after cutover, the rollback timer
   was disarmed, and the previous release remained available through
   `previous-prod`.
5. The already reviewed Apps in Toss bundle `20260719-7` was released at
   21:35 KST and the console showed `현재 출시됨`.

The official event has no signed receipt or callback ID. The accepted production
risk is explicitly limited to one non-transferable ranked attempt per
Toss-authenticated account and Korean day. Set
`ContactsViralReward__Enabled=false` in `/etc/timing/prod-secrets.env`, restart
the production service, and verify `/health/ready` reports
`shareRewardEnabled: false` to stop new grants if abuse or console configuration
drift is observed.

### Version 1.1.0 server production evidence

The matching server is live:

- Active production: `20260719T072132Z-5ceaf1a90e19-clean`.
- Previous production: `20260716T081203Z-cc72df383677-clean`.
- Source commit: `5ceaf1a90e19b17673ff5aef569ad4e346dec8a1`.
- Release archive SHA-256:
  `64af8ca19feb055e2f47d81838ec9078e2620472882bb24cb34720ea006ef9cc`.
- `Timing.Server.dll` SHA-256:
  `76a05059a57358bd13bda88be512cc2b7f11232bf96a169b03de21e2c0ef909b`.
- Pre-stage backup ID: `20260719T072158Z`.
  - PostgreSQL:
    `2c436fb2e64905c84b308c718be72dfd06711f215cf6695a8a04348cf464e797`.
  - Redis:
    `b6efa19760ddbc7825e0196174eff9d3fee4c443abb8c98965620749ae450bec`.

Before cutover, the isolated candidate listened only on `127.0.0.1:5094`, reported
`redis+mtls` readiness with `shareRewardEnabled: true`, accepted both registered
Toss origins, rejected an untrusted origin, and then stopped. The stage marker
matched the release and the then-active production service stayed
active/enabled throughout staging. After the successful cutover, all stage,
in-flight, rollback, and deployment-lock markers were removed.

An earlier pre-stage attempt
`20260719T071909Z-40cf915c0b10-clean` exposed an over-escaped candidate-port
rewrite and failed closed on the occupied live port. Cleanup removed its remote
release, candidate link, stage marker, and deployment lock without changing
`current-prod`. Commit `5ceaf1a` corrected the rewrite and added local
fail-closed assertions before the successful stage. Its off-host backup remains
available as recovery evidence.

### Version 1.1.0 client release evidence

`leemae-timing.prod-20260719-01.ait` is superseded because it intentionally hid
the production share reward and has been moved outside the repository to the
local artifact archive. Do not upload it. The replacement evidence is:

- Source commit: `77e57d72f205d0fec28663155f52619c2ef9dafb`
  (`feat(release): integrate official share ticket reward`).
- File: `src/client/leemae-timing.prod-20260719-02.ait`.
- Deployment ID: `019f793a-11d9-7827-b503-3486bbffefd6`.
- SHA-256: `3d8d649cbafb121aa6118a808cdab7cc83a028a06127137689eaf7cc27d5f839`.
- Compressed size: `4,312,522` bytes.
- Expanded entry size: `22,906,158` bytes across 16 entries.
- SDK: `@apps-in-toss/web-framework` `2.10.6`.
- Console bundle: `20260719-7`.
- Console status: `현재 출시됨`.
- Released: 2026-07-19 21:35 KST.

The AIT web payload contains stable version `1.1.0`, Toss Login,
`contactsViral`, module ID `5cf78f1c-d0ab-45c3-a9b4-60b1069defdd`, amount
`1`, unit `랭킹 티켓`, the production WSS endpoint, and the public share
origin. Its application payload contains no QA endpoint, insecure/local
WebSocket URL, development receipt/auth configuration, certificate, or private
key.

Candidate verification passed client typecheck and production build, 84 client
tests, and both Debug and Release server suites (5 contract tests plus 167
server tests in each configuration). The exact Redis grant Lua passed a
20-request concurrent test with one grant, 19 blocked claims, idempotent retry,
and the post-consumption daily-limit result. NuGet reported no known vulnerable
direct or transitive packages.

The repository-pinned `@apps-in-toss/web-framework` (`2.10.6`) still brings 29 unresolved audit findings through its Granite/React Native build-tool tree (1 critical, 12 high, 3 moderate, 13 low). None of those Fastify/Granite services are exposed as application runtime routes in the Vite bundle. Keep the build runner isolated and re-audit when Toss publishes a patched SDK; do not force incompatible transitive major-version overrides into this reviewed release.

## Verification

Run from the repository root unless noted otherwise.

```bash
dotnet test Timing.sln
cd src/client
npm run typecheck
npm test
npm run build
```

The initial `1.0.0` verification passed 54 client tests, client typecheck and
production build, and both Debug/Release server suites (`3` contract tests plus
`149` server tests each). Its historical reviewed artifact was:

- Console version/status: `20260716-6` / `출시됨`.
- SDK: `2.10.6`.
- File: `src/client/leemae-timing.prod-20260716-04.ait`.
- Deployment ID: `019f694b-bd7c-73aa-ab4f-80b7bf6ef55f`.
- SHA-256: `e6b1fad3d55b922da01bea2e1a72ee1574a885662f19d32842a5b8c6a7482b71`.

Static inspection confirms Toss Login, the production WSS endpoint, and the
corrected legal pages. Do not rebuild v6: `build:ait` is only for the next
reviewed update.

Deploy a tested QA release with a database/Redis backup, isolated candidate
smoke test, atomic symlink cutover, and automatic rollback:

```bash
./scripts/deploy-aws-qa.sh
```

Verify public endpoints:

```bash
curl -i https://13.124.169.109.sslip.io/health/live
curl -i https://13.124.169.109.sslip.io/health/ready
curl -i https://prod.13.124.169.109.sslip.io/health/ready
```

The production request must return `200` with release
`20260719T160004Z-2b0964046e01-clean`, `shareRewardEnabled: true`, and
`adRewardEnabled: true`.

Expected readiness:

```json
{"status":"ready","dependency":"redis+postgres+mtls","releaseId":"<release-id>","shareRewardEnabled":true,"adRewardEnabled":true,"dailyBaseTickets":3,"maximumAdBonusTickets":2,"maximumConnectionsPerUser":1}
```

The QA development service omits the `+mtls` suffix.

After production activation, verify WebSocket upgrade from Apps in Toss origins:

```bash
curl --http1.1 -i -N --max-time 5 \
  -H 'Origin: https://leemae-timing.apps.tossmini.com' \
  -H 'Connection: Upgrade' \
  -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
  -H 'Sec-WebSocket-Version: 13' \
  https://prod.13.124.169.109.sslip.io/ws
```

Repeat with:

```text
https://leemae-timing.private-apps.tossmini.com
```

Both should return `101 Switching Protocols` and the server `hello` message.
The final check returned `101` for both origins and `403` for an untrusted
origin. Public live/ready checks returned the exact production release and
`redis+postgres+mtls`; no activation-time Warning/Error/Critical logs or failed
systemd units were present.

## Launch-day monitoring

Watch these for the first two hours after release:

- `/health/ready` status and latency.
- Server logs for WebSocket close codes: `4401`, `4410`, `4429`, and dependency failures.
- Active WebSocket connection count, admission failures, and global message-rate failures.
- Redis memory, AOF status, CPU, and command latency.
- Postgres connection failures if `Storage__PointLedgerMode=Postgres` is enabled.
- Apps in Toss console user reports.

If the game starts failing for new users:

1. Check `/health/ready`.
2. Check whether Redis is reachable from the server.
3. Check whether the server is still running with `Authentication__Mode=AppsInTossLogin`, and inspect mTLS certificate expiry and Toss API connectivity.
4. Roll back the client bundle from the Apps in Toss console if the failure started after a client release.
5. Restart the server only after checking logs for dependency failure patterns.

## Load test before release

Use an isolated Redis namespace for load tests when possible. Node.js 26.4.0
successfully completed the public 500-round rehearsal on 2026-07-11; keep Node
22 LTS as the reproducible CI/runtime baseline until newer versions are pinned.

```bash
SERVER_WS=wss://13.124.169.109.sslip.io/ws \
CONNECTIONS=100 RAMP_MS=10000 HOLD_MS=10000 \
  node tests/load/websocket-load.mjs
```

For a final rehearsal, increase to the expected launch traffic and include one round per client:

```bash
SERVER_WS=wss://13.124.169.109.sslip.io/ws \
CONNECTIONS=500 RAMP_MS=15000 HOLD_MS=20000 PLAY_ROUNDS=1 \
  node tests/load/websocket-load.mjs
```

The load client uses synthetic development identities and therefore must target the isolated QA/staging endpoint, never the Toss Login production endpoint. Keep QA Redis prefixes separate from production, and do not run a high-volume scenario against production data.

Local release verification on 2026-07-10 completed two 100-connection runs against the Release server with memory storage: all 100 clients opened, authenticated, and bootstrapped with zero errors; the round scenario also completed 100/100 server-authoritative rounds with zero errors.

The public AWS rehearsal completed on 2026-07-11 through Caddy, Redis, and Postgres:

- 1/1 authenticated server-authoritative round, zero errors.
- 100/100 concurrent authenticated rounds, zero errors.
- 500/500 concurrent connections, authentications, bootstraps, and rounds, zero errors.
- Peak observed application memory during the ramp was about 84 MB.
- The QA per-IP limit was temporarily raised only for the single-source load generator and restored to `100` immediately after the run.
