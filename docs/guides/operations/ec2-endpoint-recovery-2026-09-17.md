# EC2 public IP recovery — 2026-09-17

EC2 `i-05cd54fbe7eb33a27` (timing) resumed after the account plan upgrade.
The public IP changed from `13.124.169.109` to `3.39.21.210`; the private IP
remains `172.31.46.190`. The old sslip.io endpoint continues to resolve to the
old public IP, so a running server alone cannot restore the released client.

## Server recovery

- Production: `https://prod.3.39.21.210.sslip.io/health/ready` → `200`,
  `redis+postgres+mtls`, release `20260731T074141Z-16dd4e34ed42-clean`.
- QA: `https://3.39.21.210.sslip.io/health/ready` → `200`,
  `redis+postgres`, release `20260731T033134Z-71127c1f1035-clean`.
- Both Toss origins upgrade to WebSocket `101` and receive protocol v2
  `hello`; an untrusted origin is rejected with `403`.
- QA smoke completed `hello → authenticate → bootstrap → startRound →
  stopRound → roundResult` against the new public address.
- Caddy, Redis, production, QA, and the daily report timer are active and
  enabled. The game services recovered automatically from one boot-time DNS
  lookup failure each. The mTLS certificate expires 2027-08-10 UTC.
- Only Caddy was reloaded. No server binary cutover, DB migration, balance
  reset, ticket reset, or manual report send was performed.

Changed the active Caddy site, `/etc/timing/caddy/*.caddy` recovery templates,
and `/usr/local/sbin/timing-prod-update-rollback` to the new address. Validated
the configuration before reload; Caddy issued certificates for the new names.
Previous configurations are in the root-only remote backup directory:

`/var/backups/timing/endpoint-recovery-20260917T005626Z`

The existing SSH host keys were verified at the new IP using the known old
host identity, then added to local known_hosts. Repository deployment/report
defaults, Caddy templates, client build wrappers, production environment,
artifact validation, CSP fixtures, and current operational instructions now
use the new address. Historical release records retain their original URLs.

## Confirmed released baseline

The local release note was stale. The Apps in Toss console explicitly showed:

- App version `1.2.2`, SDK `3.4.0`.
- Console version `20260910-22`, currently released, 2026-09-10 10:05 KST.
- Deployment ID `01a088c8-874c-7a5b-b53f-99ba3149c816` (current release test link).
- Local matching original: `Local/AppsInToss/Releases/leemae-timing-v1.2.2-sdk3.4.0.ait`.
- Original SHA-256: `e9325987f0e1de5f1fb5e76cb460abaaec319e21fbe61a398eaa385c53f21a71`.

An initial SDK 2 recovery build was made in an isolated worktree based on the
stale record. It was never uploaded and must not be released. Recovery uses
the confirmed SDK 3 baseline below.

## Recovery artifact

- App version `1.2.3`, SDK `3.4.0` unchanged.
- File: `Local/AppsInToss/Releases/leemae-timing-v1.2.3-endpoint-recovery.ait`.
- Deployment ID: `01a0ace3-c7db-7d60-8ae9-e76621564bd0`.
- SHA-256: `ad44660e3ef0d6cf07158ea62fafaaf8cfc05034c5c9e0d882d5fbbb11dac93a`.
- Size: 620,703 bytes, 17 entries.
- Production WebSocket: `wss://prod.3.39.21.210.sslip.io/ws`.
- Client tests: 36 files / 300 passed; TypeScript and production build passed.
- Artifact profile, SDK, authentication, endpoint, CSP, and fallback validated.
- Compared every `sources/` entry against the released 1.2.2 artifact:
  contents are identical after normalizing only the IP, version string, and
  generated JS/CSS asset hashes. No gameplay or SDK code was changed.

## Release verification

The user completed review/release, and the console was independently checked:
`20260917-23` is **currently released**, SDK `3.4.0`, released
**2026-09-17 10:10 KST**. Its current-release test URL contains deployment ID
`01a0ace3-c7db-7d60-8ae9-e76621564bd0`, matching the verified recovery artifact.

After release, both public readiness endpoints returned `200`; both production
Toss origins completed WebSocket upgrade and protocol v2 `hello` with `101`.
No systemd units were failed, and the game services had no additional restarts.
Real-device gameplay was not independently repeated by the agent after release.

QA version `1.2.3` was also rebuilt for the new endpoint (deployment ID
`01a0ace9-22e0-73bd-a961-4fd9fa8bc93d`, SHA-256
`062ca1214226aee4470803e02dd222af4cf15e65fd57ed10d119d4c8ff18265f`).
Its profile validation passed and the production artifact remained unchanged.

The current EC2 address is auto-assigned, so a future stop/start may require
another address update. A separately planned stable endpoint would prevent
repeating an app release solely because the instance IP changed.
