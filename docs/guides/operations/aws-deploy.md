# AWS Timing deployment — historical reference

**Retired for application deployment on 2026-09-17.** Production now runs on
OCI as the `timing-prod` Docker Compose project. The permanent QA environment
has been removed; use Apps in Toss testing. Follow the
[OCI application update procedure](../../../src/server/deploy/oci/application-update.md)
for current server releases and image rollback.

The remaining AWS EC2 serves only as a compatibility proxy for old client URLs.
Do not execute the QA, activation, update or rollback commands below on that host.
The legacy `deploy-aws-prod.sh`, `deploy-aws-prod-update.sh`, `deploy-aws-qa.sh`,
`deploy-aws-daily-report.sh` and `install-aws-prod-mtls.sh` scripts now exit before
any build, SSH or mutation; there is no environment-variable bypass. Read-only
metrics/backup analysis tools remain available. AWS disaster recovery would require a
new reviewed plan using the current OCI data, not restarting the obsolete stack.
The following host paths, QA slots and `linux-x64` instructions describe the
pre-migration setup and are preserved as history.

Before migration, the production environment ran on `3.39.21.210` with Caddy, Redis,
and two intentionally separated service slots. After the 2026-09-17 EC2
stop/start, its automatically assigned public IP changed from `13.124.169.109`.
The active routing and recovery templates now use the new IP. The deployed
client must also be updated because an IP-based sslip.io name cannot be
redirected to a different IP through this repository's DNS configuration.

- QA: `3.39.21.210.sslip.io` -> `127.0.0.1:5092`
- Production: `prod.3.39.21.210.sslip.io` -> `127.0.0.1:5091` (active, mTLS configured)
- Versioned releases: `/opt/timing/releases/<release-id>`
- Active QA link: `/opt/timing/current-qa`
- Previous QA link: `/opt/timing/previous-qa`
- Root-only connection strings: `/etc/timing/qa-secrets.env`
- Root-only backups: `/var/backups/timing`

The host firewall permits inbound TCP `22`, `80`, and `443` only. The AWS
security group and UFW enforce the same public surface. SSH is key-only; X11,
agent forwarding, root login, and tunnels are disabled, while TCP forwarding is
kept enabled solely for the loopback candidate smoke tunnel used by the deploy
helper. The source settings are in `deploy/aws/sshd-hardening.conf`.

On a replacement host, install and validate that file before reloading SSH, then
enable the matching firewall rules:

```bash
sudo install -m 0644 deploy/aws/sshd-hardening.conf \
  /etc/ssh/sshd_config.d/99-timing-hardening.conf
sudo sshd -t
sudo systemctl reload ssh
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable
```

## QA deployment

Run from the repository root:

```bash
./scripts/deploy-aws-qa.sh
```

The helper performs these gates in order:

1. `git diff --check` and Release tests.
2. Self-contained `linux-x64` publish and artifact SHA-256 manifest.
3. PostgreSQL custom-format dump and Redis persistence backup, followed by an
   off-host copy and SHA-256 verification under `~/timing-backups/<backup-id>`.
4. Root-owned versioned release installation.
5. Isolated candidate startup on `127.0.0.1:5093` with release-specific Redis
   prefixes and Redis point-ledger mode; the candidate never migrates or writes
   the QA/production Postgres ledger.
6. Candidate WebSocket smoke through a temporary local SSH tunnel: `hello ->
   authenticate -> getBootstrap -> startRound -> stopRound -> roundResult`.
   Port `5093` is never opened publicly.
7. Atomic `current-qa` symlink cutover.
8. Internal readiness plus the same authentication/bootstrap smoke through the
   public Caddy `wss` route, both tied to the exact release ID.
9. Automatic rollback to `previous-qa` if a cutover check fails.
10. A production guard that records the production route state before the QA
    deployment and verifies that an active production release ID and WebSocket
    response, or the legacy closed `503` state, remain unchanged afterward.
    The remote installation gate likewise accepts only the expected paired
    service states `active/enabled` or `inactive/disabled`.

Override connection settings only when intentionally targeting another host:

```bash
TIMING_AWS_HOST=<ip> \
TIMING_AWS_USER=<user> \
TIMING_AWS_KEY=/path/to/private-key \
TIMING_QA_READY_URL=https://<qa-host>/health/ready \
TIMING_QA_WS_URL=wss://<qa-host>/ws \
TIMING_PROD_READY_URL=https://<prod-host>/health/ready \
TIMING_PROD_WS_URL=https://<prod-host>/ws \
TIMING_LOCAL_BACKUP_ROOT=/secure/off-host/directory \
  ./scripts/deploy-aws-qa.sh
```

`TIMING_SKIP_TESTS=true` and `TIMING_SKIP_BACKUP=true` exist for controlled
recovery only. They must not be used for a routine release.

Routine deployment rejects a dirty Git worktree so every artifact is
reproducible. `TIMING_ALLOW_DIRTY_DEPLOY=true` is an explicit emergency/review
override; such a release is marked `sourceDirty: true` in its manifest and must
not be promoted to production.

Every deployment embeds a source snapshot limited to the server build inputs
and stores the complete publish artifact, manifest, and SHA-256 file off-host at
`<backup-root>/releases/<release-id>/`. This makes an emergency dirty artifact
recoverable without archiving unrelated workspace files or secrets.

The deploy helper holds a token-owned remote lock, retains the active/previous
releases plus five older versioned releases by default, and keeps the ten newest
remote backup pairs. It never guesses that an old-looking deployment lock is
stale; inspect the owner and running processes before manually removing an
orphaned lock. Override the bounded retention values with
`TIMING_RELEASE_RETENTION` and `TIMING_BACKUP_RETENTION` only when storage
capacity has been reviewed.

The backup helper treats the root-only systemd environment file as data rather
than shell code. PostgreSQL and Redis snapshots are written to temporary files,
validated, atomically renamed, copied off-host, and compared by SHA-256 before
cutover.

The QA unit does not load ad-hoc environment override files. Its checked-in
`qa.env` is the only non-secret runtime configuration, and readiness must report
`redis+postgres` plus the `3/2/1` ticket/admission policy; the Postgres
readiness probe also requires migration
`20260711_003_point_ledger_namespace`. Before and after every QA cutover, the
production guard must confirm either the same healthy production release ID
and WebSocket response or, for an unreleased installation, the same closed
`503` state.

Database migrations must follow an expand/contract strategy and remain backward
compatible with the previous release. The candidate deliberately does not run
Postgres migrations because a failed candidate cannot safely roll back a
forward-incompatible schema change. The real QA cutover verifies
`redis+postgres` readiness and rolls the binary symlink back, but it does not
reverse database DDL.

## First production activation

The server can and should be deployed to QA before the mini-app is released.
Only the public production route and production authentication service stay
disabled until all of these are available:

- Apps in Toss console-issued client certificate and private key.
- `Authentication__Mode=AppsInTossLogin`.
- Exact public and QR-test Toss WebView origins.
- Distinct `timing:prod:*` Redis and Postgres ledger namespaces.
- Candidate health check and a real Toss Sandbox login exchange.

Never activate the legacy `AppsInTossGameUserKey` authenticator. The production
Caddy route must continue returning `503` until the complete activation gate
passes.

### 1. Issue and validate the mTLS pair

Issue the certificate and private key from the selected mini-app's **mTLS
certificate** page in the Apps in Toss console. On the trusted operator machine,
store both only under the repository's Git-ignored `secrets/apps-in-toss/mtls/`
vault (or an equivalently protected external path). The key must be an
unencrypted PEM because the production process has no interactive password
channel. Never force-add files below `secrets/` to Git.

Run the local material and transport preflight:

```bash
./scripts/verify-apps-in-toss-mtls.sh \
  --cert "$PWD/secrets/apps-in-toss/mtls/20260716/client-cert.pem" \
  --key "$PWD/secrets/apps-in-toss/mtls/20260716/client-key.pem"
```

The check verifies PEM parsing, key matching, client-auth purpose, the validity
window with at least 30 days remaining, and one deliberately invalid
`generate-token` request. An expected `invalid_grant`, invalid-parameter, or
`OAUTH_ISSUE_TOKEN_ERROR` envelope proves the mTLS transport without consuming
or logging a real authorization code. Internal-error envelopes fail the gate.
This does not replace the final real Sandbox login test.

### 2. Install the pair on AWS without opening production

The install helper repeats the network check from the AWS host, installs files
as `root:timing-prod` with mode `0440` under a certificate-fingerprint
directory, verifies that the service account can read them, and atomically
updates `/etc/timing/secrets/apps-in-toss/current`. It refuses to touch an
already active production service and never changes Caddy.

```bash
./scripts/install-aws-prod-mtls.sh \
  --cert "$PWD/secrets/apps-in-toss/mtls/20260716/client-cert.pem" \
  --key "$PWD/secrets/apps-in-toss/mtls/20260716/client-key.pem"
```

If SSH times out, first allow the operator's current public IP to reach TCP 22
in the AWS security group. Do not broaden SSH to the entire internet. Login
also needs outbound TCP 443 to `apps-in-toss-api.toss.im`; when egress is
allowlisted, re-check the official guide and permit its current login IPs. The
token exchange itself is outbound. If a broader login scope makes an unlink
callback mandatory, implement and authenticate that callback separately; the
current server has no unlink HTTP endpoint, so keep the console scope limited
to the user identifier required by the game.

The production environment paths are:

```text
/etc/timing/secrets/apps-in-toss/current/client-cert.pem
/etc/timing/secrets/apps-in-toss/current/client-key.pem
```

### 3. Promote and prove the complete login flow

Only promote a clean, hashed release containing `prod.env`; do not promote the
existing dirty QA artifact. Commit and push the reviewed source, then stage it
without opening production:

```bash
./scripts/deploy-aws-prod.sh deploy
```

`deploy` requires a completely clean worktree, runs Release tests and a
self-contained Linux publish, rejects secret-like files in the artifact, backs
up PostgreSQL and Redis with an off-host SHA-256 comparison, installs a
versioned release, and starts it only long enough to prove loopback readiness.
It then leaves the service stopped and disabled while Caddy continues returning
`503`. Record the printed release ID.

When the exact AIT deployment and console login scope are confirmed, open the
guarded Sandbox window:

```bash
./scripts/deploy-aws-prod.sh activate <release-id>
```

Activation requires `/health/ready` to report the same release ID and
`redis+postgres+mtls` plus the `3/2/1` ticket/admission policy; the endpoint
also fails if the mTLS certificate loaded by the running process has expired.
Only then does it atomically change the public route from `503` to
`127.0.0.1:5091` for the unreleased Sandbox test window.

The release gate is a real Apps in Toss Sandbox sequence:

```text
appLogin -> generate-token (mTLS) -> login-me (Bearer) -> WebSocket authenticated
```

Type the exact release ID into the waiting command only after that real flow
succeeds. A timeout, interruption, failed public check, or lost local connection
causes the AWS rollback timer to restore `503`, stop and disable the service,
and restore the previous release link. Both configured Toss WebView origins
must return a WebSocket upgrade while an untrusted origin remains rejected.
An explicit rollback uses the same fail-closed path and refuses a mismatched
release ID:

```bash
./scripts/deploy-aws-prod.sh rollback <release-id>
```

`deploy-aws-prod.sh` is intentionally limited to the first, closed-production
activation flow. It must not be used to update an already active/enabled
production service.

## Subsequent production updates

Use the separate update helper after the first release is live. Start only from
a reviewed, pushed commit with a completely clean worktree:

```bash
./scripts/deploy-aws-prod-update.sh prepare
```

`prepare` leaves the active service, `current-prod` link, and Caddy route
unchanged. It runs Release tests, publishes and hashes a versioned artifact,
backs up PostgreSQL and Redis, verifies the off-host copy, then runs the new
binary on isolated loopback port `5094`. The candidate uses its own Redis
prefixes and Redis point-ledger mode, but the real production authentication
mode and mTLS files. Candidate readiness must report `redis+mtls`, both Toss
origins must upgrade, and an untrusted origin must be rejected. The existing
production process must remain active and its Caddy configuration and
`redis+postgres+mtls` readiness must remain unchanged throughout staging.

The helper also requires the candidate and, after cutover, the public
`/health/ready` response to expose the expected `shareRewardEnabled`,
`adRewardEnabled`, and `storyInterstitialAdEnabled` booleans. It also requires
the effective policy values `dailyBaseTickets: 3`,
`maximumAdBonusTickets: 2`, and `maximumConnectionsPerUser: 1`. Their assertion
variables are
`TIMING_EXPECT_STORY_INTERSTITIAL_AD_ENABLED`,
`TIMING_EXPECT_DAILY_BASE_TICKETS`,
`TIMING_EXPECT_MAXIMUM_AD_BONUS_TICKETS`, and
`TIMING_EXPECT_MAXIMUM_CONNECTIONS_PER_USER`; the defaults are `3`, `2`, and
`1`. They are assertions, not runtime tuning knobs: this rollout helper rejects
any other triple. A future policy must update the reviewed release
configuration, deployment helper, rollback helper, and runbook together.

The share, rewarded-ad, and story-interstitial enablement expectations all
default to `true`. Set the same explicit values on both commands when
intentionally staging any server-side kill switch:

```bash
TIMING_EXPECT_SHARE_REWARD_ENABLED=false \
TIMING_EXPECT_AD_REWARD_ENABLED=false \
TIMING_EXPECT_STORY_INTERSTITIAL_AD_ENABLED=false \
  ./scripts/deploy-aws-prod-update.sh prepare

TIMING_EXPECT_SHARE_REWARD_ENABLED=false \
TIMING_EXPECT_AD_REWARD_ENABLED=false \
TIMING_EXPECT_STORY_INTERSTITIAL_AD_ENABLED=false \
  ./scripts/deploy-aws-prod-update.sh cutover <release-id> \
    --confirm-release <release-id>
```

A mismatch in either flag fails candidate preparation or triggers binary
rollback during cutover. The expectation variables are deployment assertions;
the actual feature states still come from the root-owned production
environment.

During `prepare`, the helper also migrates `timing-server-prod.service` to the
reviewed policy-aware unit without restarting production. It accepts only the
exact new unit or the exact legacy unit obtained by removing the optional
policy `EnvironmentFile` line. The replacement is installed atomically,
systemd is reloaded, and the active main PID must remain unchanged. Staging
does not create the policy override file.

Review the printed release ID and the migration diff before cutover. Every
schema change must be expand/contract compatible with the previous binary.
If the prepared candidate must be replaced, discard only that exact staged
release:

```bash
./scripts/deploy-aws-prod-update.sh discard <release-id> \
  --confirm-release <release-id>
```

`discard` holds the production deployment lock, requires an exact staged
marker and healthy unchanged active release, refuses an in-flight cutover, and
will not remove a release referenced by either `current-prod` or
`previous-prod`. It removes the remote candidate release and marker only;
off-host release artifacts and database/Redis backups remain available for
audit and recovery.

For a reviewed candidate, provide the exact ID twice as the non-interactive
confirmation gate:

```bash
./scripts/deploy-aws-prod-update.sh cutover <release-id> \
  --confirm-release <release-id>
```

The first 3+2 activation is a planned maintenance event. Invoke `cutover` so
the production host reaches the maintenance gate from `23:59:00` through
`23:59:15` Asia/Seoul. The standard path has no implicit or
environment-variable-driven midday override. The 15-second deadline leaves at
least 45 seconds for Caddy reload and the service's 30-second stop timeout
before midnight. The helper checks the KST day and gate window again
immediately before changing traffic, and checks the captured day after the old
service has stopped.

An explicitly reviewed emergency/low-traffic current-day transition may use
the `initial-preserve-day` mode instead of the planned boundary path. This is a
separate, deliberate operator action, not a relaxation of the standard
`initial` mode. Its forward helper must still install and prove the Caddy `503`
gate, stop the old backend, capture and validate the KST day, and complete its
reviewed authoritative ticket-state preflight before committing the policy.
It does not reset, reduce, or rewrite existing Redis ticket balances: users
whose balance was created under the five-ticket policy retain that balance for
the rest of the captured day. The operator therefore consciously accepts both
that carry-over and the risk that a cached old client can follow its former ad
flow during the mixed-client window. Use this path only when the observed
traffic and persisted ticket state make those consequences acceptable.

Before mutating Caddy, the helper records the exact old release, transition
mode, captured KST day, and rollback unit. It arms the watchdog for the seconds
remaining until midnight plus the full rollback timeout, so waiting for the
boundary does not consume rollback time. The corresponding systemd timer must
report active before traffic changes; otherwise live traffic is unchanged and
the transition markers remain for explicit recovery. Immediately before
arming that timer, cutover also proves that the root-owned executable at
`/usr/local/sbin/timing-prod-update-rollback` is byte-identical to the
rollback helper stored in the exact staged release. A missing, symlinked,
non-executable, permission-drifted, or replaced helper aborts before traffic
changes.

Forward cutover, finalize, and rollback all hold the same kernel `flock`
mutation lock. The watchdog uses a distinct lock token; while another mutation
is active it exits nonzero and systemd retries it. Only after acquiring the
kernel lock may it atomically take over the logical deployment-lock owner,
which fences a stale local finalize from making later changes. During
`prepare`, a release-scoped `/run/lock` probe on the production Ubuntu host
must prove inherited-FD re-entry, rejection through a separate file
description, and acquisition after the parent lock closes; staging stops if
the host semantics differ.

The helper then atomically installs the reviewed maintenance route: production
returns HTTP `503`, `Retry-After: 60`, and `Cache-Control: no-store`; QA remains
routed to port `5092`. Before stopping the old backend, it proves the exact
status, headers, and body both through a loopback `--resolve` probe and through
the actual production HTTPS URL.

With public production gated and the backend confirmed stopped, the helper
atomically writes the root-owned `/etc/timing/prod-ticket-policy.env` while the
captured old day is still current:

```dotenv
PlayTickets__DailyBaseTickets="3"
PlayTickets__MaximumAdBonusTickets="2"
WebSocket__MaximumConnectionsPerUser="1"
```

The production unit loads this file after both the secret and release
environment files. The helper keeps Caddy on maintenance and the backend
stopped until it observes the KST day change, then starts the new release and
verifies its release ID, `redis+postgres+mtls` readiness, expected
share/ad-reward states, and exact 3+2/admission policy. Only after loopback
readiness passes does it restore the reviewed production Caddy route. Public
readiness, both Toss WebSocket origins, and untrusted-origin rejection must
also pass before finalize. While still holding the mutation lock, finalize
atomically commits `active-prod-release` to the new release before disarming
the watchdog. If the process crashes in that interval, the still-armed
watchdog may safely roll back and atomically write the previous release back
to the active marker. Transition markers are removed only after the timer and
service are inactive. A rollback invoked outside the watchdog also stops and
proves inactive any watchdog service queued by `Restart=on-failure` before it
removes those markers. A successful watchdog invocation leaves its own service
alone and exits zero after cleanup, so systemd does not restart it.

Every rollback first acquires the mutation lock, reinstalls the reviewed
maintenance route, proves the same loopback and production-URL `503` response,
stops the backend, and then selects the recorded previous release. If the
policy was already committed, rollback preserves it; the previous binary must
inherit `3/2/1`, so it cannot silently return to `5/0/3`. If failure happens
before policy commit on the captured old day, the previous binary and old
policy may be restored. If midnight passed before policy commit, automatic
recovery is unsafe: production remains on `503` with the backend stopped, and
the state markers and watchdog remain for manual diagnosis. A KST-day change
detected during maintenance gating or service stop follows the same
fail-closed path and is logged as a possible boundary race.

For `initial-preserve-day`, rollback still requires a syntactically valid
captured KST-day marker but deliberately skips the boundary wait. Before policy
commit it immediately restores the previous binary with no persistent policy;
after policy commit it immediately restores the previous binary with the
persistent `3/2/1` policy. Existing Redis balances remain untouched in either
case. The standard `initial` boundary checks and `binary-only` behavior are not
changed by this emergency mode.

Rollback also requires a readable, regular timer-unit marker with the reviewed
unit-name format. A missing or unreadable marker could leave an unknown
watchdog running, so rollback retains `503`, stops the backend, and preserves
all markers instead of claiming success.

The first rollback target can predate the three new readiness fields. Rollback
always verifies the exact file and the started process environment. If
readiness exposes all three fields, their values must also match; exposing none
is accepted for that legacy target, while a partial policy response fails
closed.

Do not edit or remove the persistent policy file manually. `prepare`
intentionally rejects an existing file that differs from the reviewed target
triple, so a future ticket-policy migration cannot reuse this 3+2 helper
unchanged. Implement and review an explicit current-policy/target-policy
transition, including rollback compatibility, before staging a different
triple.

Later updates detect the exact persistent `3/2/1` policy and run in
`binary-only` mode. They use the same maintenance gate and verification path
but do not wait for a day boundary; their watchdog delay is the normal rollback
timeout.

This is a single-instance planned outage, not a connection-draining rolling
update. In-flight WebSockets and rounds are disconnected, and a ticket already
consumed for an interrupted round is not automatically refunded. Do not
manually remove the maintenance route, state markers, or watchdog after a
failed transition; inspect the recorded state and use the reviewed rollback
helper.

If the transition is still in flight, an operator can request the same binary
rollback explicitly:

```bash
./scripts/deploy-aws-prod-update.sh rollback <release-id> \
  --confirm-release <release-id>
```

Update rollback never restores PostgreSQL or Redis snapshots. Restoring live
data would discard legitimate writes accepted after cutover, so the backups
are for deliberate disaster recovery only. If the previous binary cannot run
against the forward schema, do not cut over.

`MaximumConnectionsPerUser=1` blocks only simultaneously authenticated sockets
inside the current process because `WebSocketAdmissionController` counts
sessions in memory. It does not reserve an in-flight ad opportunity. If a
socket disconnects while the native ad is showing, a new session can take over
and the claim race remains. Do not add a second production replica under the
3+2 policy. Closing the handoff race requires a Redis-backed per-user pre-show
reservation that survives socket loss; horizontal scaling also requires
distributed admission across every replica.

### Request budget and certificate rotation

Apps in Toss limits the entire mini-app to 3,000 API requests per minute. A
fresh Timing login uses two requests, and production defaults to a sliding
2,800-request budget (at most 1,400 fresh logins per minute on the current
single instance). Reserve the remaining capacity for operational headroom and
future Toss APIs. Divide the local budget across instances before horizontal
scaling, or move it to a shared Redis limiter.

For rotation, issue the replacement while the old console certificate remains
valid, validate and stage it, then use a candidate/rolling production process
before revoking the old certificate. Merely replacing files does not update an
already running `SocketsHttpHandler`, and restarting the only instance would
drop existing WebSocket sessions. The console's multiple-certificate support
provides overlap, not application-side hot reload.

Official references:

- [Apps in Toss mTLS integration](https://developers-apps-in-toss.toss.im/development/integration-process.html)
- [Toss Login server exchange](https://developers-apps-in-toss.toss.im/login/develop.html)
