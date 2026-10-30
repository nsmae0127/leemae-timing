# Endpoint and Apps in Toss release transition

Prepared 2026-09-17; these are staging configurations, not evidence of installation.

## Concrete routing

| Audience | Public endpoint | Route after DB cutover |
| --- | --- | --- |
| Existing released client | `wss://prod.3.39.21.210.sslip.io/ws` | AWS Caddy → verified OCI TLS → OCI Nginx → `127.0.0.1:5091` → Timing Docker app |
| New reviewed client | `wss://prod.168.107.10.139.sslip.io/ws` | OCI Nginx → `127.0.0.1:5091` → the same Timing Docker app |
| Retired QA client | `wss://3.39.21.210.sslip.io/ws` | HTTP 410; no backend/DB access |

The old name encodes the AWS public IP. It cannot be redirected to OCI by editing
a DNS record owned by this project. The production client has its endpoint and CSP
compiled into the `.ait`; production explicitly ignores a `serverWs` query override.
A WebSocket URL redirect is not a replacement for an Apps in Toss bundle release.

This bridge permits the data migration before the client review completes, while
maintaining **one writable backend/database pair**. EC2/IP charges remain until
the bridge is retired; stopping it immediately would strand old clients. A new OCI
IP-based name is cost-free but still depends on retaining that OCI public IP.

## Nginx/certificate staging

1. Inspect the live Nginx configuration and its existing certificate renewal mechanism.
   Existing BitSage/Sonamu uses an IP/default vhost on 80/443. Add a new exact-name
   vhost, without replacing the default vhost or `/sonamu/` route. Confirm
   `ngx_http_realip_module` is available (`nginx -V`) and DNS resolves the new name
   to `168.107.10.139` from outside OCI.
2. Enable only `nginx-timing-http-bootstrap.conf` at first; validate `nginx -t`
   before reload. It serves the existing `/var/www/letsencrypt` ACME webroot and
   returns maintenance for everything else. Obtain a separate server certificate
   for `prod.168.107.10.139.sslip.io` using the host's existing ACME client/webroot.
   Do not replace BitSage's IP certificate. The Toss client mTLS certificate is
   unrelated to this public HTTPS server certificate and must not be used here.
3. Replace that same site with `nginx-timing-production.conf` only after the
   certificate exists and loopback Timing readiness passes. Never enable bootstrap
   and final configurations together. Validate `nginx -t`, reload, and confirm
   existing BitSage/Sonamu URLs still work. Ensure the existing Nginx log rotation
   covers the new Timing logs. Add the domain certificate to the established
   renewal path; test renewal without modifying other certificates.
4. Validate the new TLS chain/SNI, `/health/live`, `/health/ready`, and `/ws`. The
   app must retain both allowed origins:
   `https://leemae-timing.apps.tossmini.com` and
   `https://leemae-timing.private-apps.tossmini.com`. Check protocol-v2 `hello`
   for each origin and HTTP403 for an untrusted origin, then real Toss login/play.
5. After final frozen-data restore and validation, replace the AWS Timing Caddy
   site with `aws-caddy-oci-bridge.caddy`, validate with the host Caddy binary and
   reload. Keep the AWS application/candidate/QA writers stopped. Existing Caddy
   certificate renewal must continue while the bridge remains.

The bridge overwrites `X-Forwarded-For` with its actual remote client address.
Nginx trusts that header only from the exact AWS public transport address
`3.39.21.210`, then passes a single normalized address/proto pair to .NET. Direct
internet requests cannot spoof it. Verify this on the live route: otherwise all
old clients could share one AWS-address connection quota. The Docker app separately
trusts its bridge gateway `172.30.91.1`, not the entire internet/network. Remove the
AWS real-IP exception when the compatibility bridge is retired.

Do not change the client `Origin` on either proxy; the application checks it.
The Nginx site provides HTTP/1.1 Upgrade/Connection handling, disabled buffering and
long-lived WebSocket reads. Existing server keepalives run every 30 seconds.

## Released-client baseline and build traps

The latest Safari console inspection by the migration coordinator shows current
release **`20260917-25`**, created 2026-09-17 10:42 KST and released 10:45 KST,
SDK3.4.0, with the all-ranking-entries release memo. This supersedes the earlier
local release notes: the production baseline is now the **1.2.5 full-ranking app**.
Its retained artifact is `src/client/leemae-timing-v1.2.5-alltime-full-list.ait`,
SHA256 `4bdcbb348122877b45e5521167e2d4af881d69d19bd63c87352361f26d347459`,
embedded deployment ID `01a0ad05-ac73-74ff-b0de-2ad4f448fa5c`.
Match that ID to the current-release test link before upload for the final identity
check. Version1.2.4 was superseded; using an endpoint candidate from 1.2.3 would
revert the already-published ranking improvement and is prohibited.

The server backup's `source-snapshot.tar.gz` contains server build inputs plus
stage/title JSON, **not the complete client source**. It is sufficient for the
exact server migration image, but cannot reproduce an Apps in Toss client build.
The current Desktop checkout contains unrelated pending client/server changes;
running its `npm run build:ait` is not an endpoint-only release.

The Git audit found no committed SDK3/1.2.5 client baseline: even branch
`codex/sdk3-1.2.2` points at `5edc3c0`, whose client package is 1.2.1 with SDK2.10.6.
The server branch `c95c116` retains that old client package too. The retained
`/private/tmp/timing-recovery-sdk3-build.log` confirms the released 1.2.3 artifact
was built from the Desktop working tree and matches its recorded deployment ID
and SHA256. Therefore the preserved `.ait` is authoritative compiled application
content; a reproducible clean TypeScript commit has not been identified.

An **endpoint-only local candidate** was prepared directly from the hash-locked
1.2.5 artifact using the installed public `@apps-in-toss/ait-format` reader/writer:

- Private artifact:
  `/Users/leemae/timing-backups/oci-migration-client-candidate/from-1.2.5-endpoint-only/leemae-timing-v1.2.5-oci-endpoint-candidate.ait`
- SHA256: `e3164c74dee77777aa4266aecaef018c70f17f6fabc54df77a7ce9c84d6a8eb2`
- New deployment ID: `01a0ad5b-7dc0-7f14-a3a6-544875cb94c2`
- App version1.2.5 and SDK3.4.0 retained. Original permissions/package/config
  metadata retained. There was no signature on the source artifact to invalidate.
- All 17 entry names are retained. Thirteen entries are byte-identical; only the
  exact hostname changes in the compiled main JS, HTML CSP and build metadata.
  `bundle.json` changes only its deployment ID and computed source byte length.
  Every entry's recomputed index hash/length and the unchanged original artifact
  were verified. The adjacent `endpoint-diff-proof.json` records the comparison.
- Preparation script: `prepare-client-endpoint.mjs`. It accepts only the known
  source SHA256 and writes exclusively into a new private directory. It performs
  no console upload/release and makes no claim that source TypeScript was rebuilt.

This preserves the published full-ranking application code. Check an already-used
device as well as a fresh test session to verify the new deployment serves the
retargeted assets. If the current release changes again, use its exact preserved
artifact and repeat the comparison. The preliminary 1.2.3 endpoint candidate was
renamed to `.ait.superseded` and its evidence marked **do not upload or release**;
the original retained 1.2.3 release artifact itself remains untouched.

For an isolated, reviewed client build:

- Recover the source corresponding to the confirmed released client, or choose
  the already-reviewed feature baseline explicitly. Preserve SDK3.4.0, real Toss
  authentication, ads/promotions/rewards configuration, no client fallback and the
  unchanged Toss share origin. Assign an unused app version without overwriting
  retained `.ait` artifacts.
- Set `VITE_SERVER_WS_URL=wss://prod.168.107.10.139.sslip.io/ws` in that isolated
  build's production environment. The current wrapper **sources**
  `.env.ait-production.local` first; it can overwrite a shell-supplied endpoint.
- Update the isolated artifact validator's production endpoint assertion as well.
  `src/client/scripts/validate-ait-artifact.mjs` currently hardcodes AWS. Simply
  changing an environment variable will make a correctly retargeted artifact fail
  validation. Keep SDK, profile, authentication and no-fallback checks intact.
- Vite generates CSP `connect-src` and `sources/timing-build.json` from the URL.
  Validate both plus bundled JS; the new production artifact must contain the OCI
  endpoint and no active old/QA endpoint. The production resolver rejects insecure
  protocols, URL credentials/query/fragments and paths other than `/ws`.
- `npm run build:ait` builds and validates. **`npm run deploy:ait` uploads the
  existing `.ait`; it does not build it.** Record its SHA256, deployment ID and
  version before upload, and keep the original production artifact unchanged.
  The installed CLI3.4.0 additionally selects the **first `.ait` in the package
  directory** when `--location` is omitted. The wrapper validates
  `leemae-timing.ait` but does not pass that path to `ait deploy`, so it could
  upload a different retained artifact. Use the console's explicit file picker
  or `ait deploy --location /absolute/path/to/the/verified-candidate.ait`; do not
  use the current wrapper for this migration upload.
- Compare every bundled source against the chosen baseline, allowing only the
  intended endpoint/version/CSP/build metadata and resulting asset-name changes.
  Run the relevant existing endpoint/CSP/profile checks and TypeScript/build.

## Apps in Toss release and AWS retirement gate

Uploading a bundle with `ait deploy` or the console creates a testable version;
it is not proof that the client is publicly released. Use the console test link
for this exact deployment ID and complete at least one test before requesting
review. The documented flow permits one review request at a time. After approval,
perform release and independently verify the current-release deployment ID.

The local CLI3.4.0 inspection found no current-release/list command. Its read-only
deployment endpoint returns `reviewStatus` for a supplied deployment ID, which the
CLI uses to wait for a previously uploaded build. No current-public selector is
present in that client code, and `/Users/leemae/.ait/credentials` did not exist at
inspection time. No authenticated API request or guessed endpoint was used.
Confirm the current public version in the already-authorized browser console.

Use real Toss test sessions to confirm existing-user identity, progress, stars,
ticket balances, rankings, reward behavior and reconnect through OCI. This needs
the production authentication profile with the sandbox/private Toss origin; it
does not need a permanent QA server or separate QA auth credentials.

Keep the old TLS bridge until release has been verified and old active sessions
have drained. Check aggregate old-endpoint traffic before retiring it; do not
assume every existing WebView changes immediately at release. If permanently open
old clients remain, choose a communicated compatibility window rather than
promising both immediate AWS removal and uninterrupted old-IP connectivity.
RDS can be retired after preservation/restore/rollback requirements are satisfied;
the bridge itself needs neither the old app nor RDS/Redis writers.

After OCI has accepted writes, rollback requires preserving those new writes.
Changing the proxy to a stale AWS database is not a valid rollback.

Sources:

- [Nginx WebSocket proxying](https://nginx.org/en/docs/http/websocket.html)
- [Nginx trusted real-client-IP configuration](https://nginx.org/en/docs/http/ngx_http_realip_module.html)
- [Apps in Toss upload and device testing](https://developers-apps-in-toss.toss.im/development/test/toss.html)
- [Apps in Toss review and release](https://developers-apps-in-toss.toss.im/development/deploy.html)
