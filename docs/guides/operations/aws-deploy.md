# AWS Timing deployment

The current pre-release environment runs on `13.124.169.109` with Caddy, Redis,
and two intentionally separated service slots.

- QA: `13.124.169.109.sslip.io` -> `127.0.0.1:5092`
- Production: `prod.13.124.169.109.sslip.io` -> explicit `503` until mTLS activation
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
`redis+postgres`; the Postgres readiness probe also requires migration
`20260711_003_point_ledger_namespace`. Before and after every QA cutover, the
production guard must confirm either the same healthy production release ID and
WebSocket response or, for an unreleased installation, the same closed `503`
state.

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
`redis+postgres+mtls`; the endpoint also fails if the mTLS certificate loaded by
the running process has expired. Only then does it atomically change the public
route from `503` to `127.0.0.1:5091` for the unreleased Sandbox test window.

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
`/health/ready` response to expose the expected `shareRewardEnabled` and
`adRewardEnabled` booleans. Both expectations default to `true`. Set the same
explicit values on both commands when intentionally staging either server-side
kill switch:

```bash
TIMING_EXPECT_SHARE_REWARD_ENABLED=false \
TIMING_EXPECT_AD_REWARD_ENABLED=false \
  ./scripts/deploy-aws-prod-update.sh prepare

TIMING_EXPECT_SHARE_REWARD_ENABLED=false \
TIMING_EXPECT_AD_REWARD_ENABLED=false \
  ./scripts/deploy-aws-prod-update.sh cutover <release-id> \
    --confirm-release <release-id>
```

A mismatch in either flag fails candidate preparation or triggers binary
rollback during cutover. The expectation variables are deployment assertions;
the actual feature states still come from the root-owned production
environment.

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

Because a server update can change a daily ranking or ticket policy, cutover
may start only from `00:00` through `00:14` Asia/Seoul by default. The
gate uses the production host's KST clock, preventing one Korean ranking day
from spanning two ticket policies. An exceptional midday cutover requires an
explicit incident/change approval and the one-command override:

```bash
TIMING_ALLOW_MIDDAY_RANKING_CUTOVER=true \
  ./scripts/deploy-aws-prod-update.sh cutover <release-id> \
    --confirm-release <release-id>
```

The helper arms a remote rollback timer before the controlled
stop/symlink/start cutover. It verifies the new release ID,
`redis+postgres+mtls` readiness, expected share/ad-reward states,
public/private Toss WebSocket upgrades, and untrusted-origin rejection before
disarming that timer. A failed check, interruption, or lost local connection
restores the previous binary symlink and starts the previous service. Caddy
stays on the production route during both cutover and rollback.

This is a single-instance restart, not a connection-draining rolling update.
Within the permitted KST boundary, use the lowest-traffic short maintenance
window: in-flight WebSockets and rounds are disconnected, and a ticket already
consumed for an interrupted round is not automatically refunded.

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
