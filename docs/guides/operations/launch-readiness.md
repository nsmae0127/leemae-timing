# Launch readiness runbook

This runbook tracks the last checks required before releasing Timing through Apps in Toss.

## Current release endpoints

The browser QA endpoint and the Apps in Toss production endpoint are intentionally split so the GRAC/browser review URL can keep using development tokens while the AIT bundle uses server-verified Toss Login.

| Purpose | URL | Auth mode |
| --- | --- | --- |
| Browser/GRAC QA | `wss://13.124.169.109.sslip.io/ws` | `Development` |
| Apps in Toss production | `wss://prod.13.124.169.109.sslip.io/ws` | mTLS installed; pre-release `503`; service inactive/disabled |

Current server services:

- `timing-server-dev.service`: active/enabled, versioned release under `/opt/timing/current-qa`, `ASPNETCORE_ENVIRONMENT=Development`, `Authentication__Mode=Development`, trusted loopback proxy, `127.0.0.1:5092`, Redis/Postgres namespaces under `timing:qa:*`
- `timing-server-prod.service`: inactive/disabled. Caddy returns an explicit `503` for every production HTTP and WebSocket request until a clean release is staged and the real login flow passes.

On 2026-07-16, the console-issued mTLS pair passed local key matching,
Client Authentication purpose, validity, and the Apps in Toss transport probe.
It expires on 2027-08-10. The same pair was installed in the versioned AWS
secret directory, selected through the `current` symlink, and proved readable
by the `timing-prod` service account. A request without the client certificate
cannot complete the TLS exchange, while the installed pair reaches the
expected invalid-authorization-code response. `/etc/timing/prod-secrets.env`
remains `root:root 0600`. Production is still inactive/disabled and publicly
returns exactly `503`; certificate installation did not start the service or
modify Caddy.

The clean production release
`20260716T010001Z-756a0782f450-clean` is staged at
`/opt/timing/current-prod`. During staging it passed the full Release test suite
and loopback readiness with `redis+postgres+mtls`, then the helper stopped and
disabled the service again. Its off-host-verified data backup ID is
`20260716T010044Z`, and the archived release artifact SHA-256 is
`da555d86705c002cdab0d22b505b8c1e73734c2d36877594634d37ff148234b2`.
Independent post-stage checks confirmed that port `5091` is closed and both the
public readiness and WebSocket routes still return `503`.

The active QA release after the 2026-07-11 deployment is
`20260711T110617Z-291f8b8b1597-dirty`. `/health/live` and `/health/ready`
expose this release ID, and the deployed `Timing.Server.dll` SHA-256 is
`594472e2eec10a39091e2270fb3cfc5335eb7878f6ccc0ad5c300b074f03353b`.

That deployment passed candidate and public WebSocket
`hello -> authenticate -> getBootstrap -> startRound -> stopRound ->
roundResult` gates. Its pre-cutover backup is `20260711T110638Z`; the PostgreSQL
and Redis copies under `/Users/leemae/Desktop/timing-backups/20260711T110638Z`
matched the remote SHA-256 hashes. The complete 47 MB publish artifact and its
111-entry source snapshot are stored under
`/Users/leemae/Desktop/timing-backups/releases/20260711T110617Z-291f8b8b1597-dirty/`;
the artifact SHA-256 is
`7553bc9fe543c79b314987669c46cf4eba649868fc226e57918566ffa9acead6`.

The rollback target is the separately archived release
`20260711T104803Z-291f8b8b1597-dirty`, whose distinct DLL SHA-256 is
`32d157b432abbe290dcbe7d843c3f6ab94bd569f873e3b2a5cfdf4fa129991fe`.

The AWS host also passed the post-deployment machine audit: kernel
`7.0.0-1008-aws`, no failed units or reboot requirement, key-only hardened SSH,
UFW plus the AWS security group exposing only `22/80/443`, and loopback-only
Redis/QA ports. Sixteen available OS updates were applied; four non-security
packages remain under Ubuntu phased rollout, with zero pending security updates
and unattended upgrades enabled.

Redis/Postgres namespaces are intentionally separated so browser QA rankings, tickets, achievements, stage progress, active-round leases, and point-ledger idempotency cannot appear in the Apps in Toss production app. On 2026-07-09, prod `daily`, `weekly`, `monthly`, and `alltime` leaderboard responses were verified empty after the split.

The QA endpoint intentionally accepts synthetic development identities for
browser and review testing. It is isolated from production and rate-limited,
but it is not a production authentication boundary. Keep it active only while
QA/review access is needed; stopping `timing-server-dev.service` does not remove
the already installed versioned release.

## Current production blockers

1. Confirm in the Apps in Toss console which reviewed AIT `deploymentId` will be released. The production candidate is `019f50b6-b2df-77ae-8c75-9f21eb378e35`; the QA-only bundle `019f51b7-f26d-7441-8960-25643e0c5f81` uses development authentication and must never be launched.
2. Limit the Toss Login consent scope to the per-app user identifier used by the game, and verify that the registered terms/privacy links are exact. The current server has no unlink callback endpoint; broader scopes can make that callback mandatory.
3. Use the already staged clean release `20260716T010001Z-756a0782f450-clean`; do not promote the deployed `*-dirty` QA release in place. Restage only if the server runtime or balance data changes.
4. Run the guarded `activate 20260716T010001Z-756a0782f450-clean` window and complete a real Toss Sandbox `appLogin -> generate-token -> login-me -> authenticated WebSocket` flow. Only the exact release-ID confirmation may leave production active; otherwise automatic rollback must restore `503`.
5. The share-ticket reward remains disabled in Toss builds until a production share receipt verifier or callback is implemented.
   - The server uses `DisabledShareReceiptVerifier` outside Development.
   - The client hides the share-ticket reward button when `VITE_AUTH_MODE=toss`.
4. Keep only the two app-name-derived WebView origins in `WebSocketSecurity__AllowedOrigins`; do not add wildcard origins:
   - `https://leemae-timing.apps.tossmini.com`
   - `https://leemae-timing.private-apps.tossmini.com`

The repository-pinned `@apps-in-toss/web-framework` (`2.10.5`) still brings 29 unresolved audit findings through its Granite/React Native build-tool tree (1 critical, 12 high, 4 moderate, 12 low). The registry's `2.10.6` release still uses the same Granite `1.0.20` toolchain, so it does not resolve that audit chain. None of those Fastify/Granite services are included as application runtime routes in the Vite bundle. Keep the build runner isolated, never expose Granite development tooling, and re-audit when Toss publishes a patched SDK; do not force incompatible transitive major-version overrides into the release.

## Pre-release verification

Run from the repository root unless noted otherwise.

```bash
dotnet test Timing.sln
cd src/client
npm run typecheck
npm test
npm run build
VITE_SERVER_WS_URL=wss://prod.13.124.169.109.sslip.io/ws npm run build:ait
```

The current local AIT candidate was rebuilt on 2026-07-11 after the server
deployment checks. Its SHA-256 is
`3a3cb29fb7320aa8718f3b5d1b332bf0143fc0f0db68fd3b5378f6891ee5168c`
and its build deployment ID is `019f50b6-b2df-77ae-8c75-9f21eb378e35`. Do not
upload or release this bundle while the production server intentionally returns
`503`. Static inspection also found that this already-built artifact still
contains the older legal pages that say Toss Login is not required and name
Vercel/Oracle as the operating infrastructure. The source pages were corrected
on 2026-07-16, but rebuilding or uploading a corrected AIT can require another
review. Confirm the console's reviewed deployment and legal-link configuration
before choosing between the reviewed artifact and a corrected resubmission.

For Toss gameplay QA before mTLS activation, upload
`src/client/leemae-timing.qa.ait` instead. Its SHA-256 is
`e3308033c3b91895f1fdb1a45cd95312c72e636f986d912ec3c70048ec416e55`
and its build deployment ID is `019f51b7-f26d-7441-8960-25643e0c5f81`. Static
artifact inspection confirms that its runtime bundle contains the QA WSS URL,
does not contain the production WSS URL, and compiles the `dev:*` QA identity
path rather than `appsInTossLogin`. This artifact is for gameplay review only;
real Toss Login still requires the console-issued mTLS certificate and a
Sandbox token-exchange test.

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

Before production activation, the third request is expected to return `503`.
After mTLS activation it must return `200` with the production release ID.

Expected readiness:

```json
{"status":"ready","dependency":"redis+postgres+mtls"}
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
