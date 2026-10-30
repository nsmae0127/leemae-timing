# Version management

`version.json` is the source of truth for the service version. The client
`package.json` and `.NET` `Directory.Build.props` must carry the same value;
`npm run version:check` fails when they drift in a full repository checkout.
The same command also runs in Vercel's client-only upload context, where it
validates the deployable client version without requiring parent directories.

## Prepared 1.2.5 all-time full-list patch (2026-09-17)

- Client remains released at `1.2.3`; `1.2.4` / `20260917-24` was uploaded for
  manual testing but not released. It is superseded by `1.2.5`.
- Artifact: `Local/AppsInToss/Releases/leemae-timing-v1.2.5-alltime-full-list.ait`, SDK `3.4.0`.
- Production server: `20260917T012725Z-c95c1162895e-clean`; no additional server
  update is needed for 1.2.5.
- The all-time tab fetches every page before displaying the complete list.
  Browser verification confirms all 132 fixture rankers appear before scrolling
  and after reconnect/refresh. Client tests: 311 passed.
- Details: [All-time full-list patch](alltime-ranking-1.2.5.md).

## Current production and endpoint recovery (2026-09-17)

- Released version: `1.2.3`, console bundle `20260917-23`
- Apps in Toss Web Framework/CLI: `3.4.0`
- Released at: 2026-09-17 10:10 KST; user-confirmed and verified in the console
- Deployment ID: `01a0ace3-c7db-7d60-8ae9-e76621564bd0`
- Released artifact SHA-256: `ad44660e3ef0d6cf07158ea62fafaaf8cfc05034c5c9e0d882d5fbbb11dac93a`
- Recovery baseline: released `1.2.2` / `20260910-22`, retaining SDK `3.4.0`
- Scope: change the server endpoint after EC2 public IP reassignment;
  game rules, rewards, stored data, and server binaries remain unchanged
- New production endpoint: `wss://prod.3.39.21.210.sslip.io/ws`
- Both production and QA readiness returned `200` after release; production
  WebSocket checks from both Toss origins returned `101`. No failed units.
- Older releases embed `13.124.169.109`; do not roll back to them without
  rebuilding for the current endpoint.
- Details: [SDK 3 migration](sdk3-migration-1.2.2.md)
- Recovery evidence: [EC2 endpoint recovery](ec2-endpoint-recovery-2026-09-17.md)

## Historical 1.2.1 release

- Released version: `1.2.1`
- Source QA: `1.2.1-qa.1`
- Channel: Apps in Toss live
- Feature: frequency-capped story transition interstitial ads
- Initial policy: fourth successful clear, then every four clears, at most two
  impressions per Korean day, five-minute cooldown, and ten-minute quiet
  period after a rewarded-ad impression
- Safety exclusions: tutorial stages 101–103, boss stages, title unlocks, star
  milestone rewards, failed rounds, retries, and active gameplay
- Compatibility: full-screen ad loads are serialized for Android Toss 5.266.0;
  Android 5.255.0's missing `dismissed` event falls back to a confirmed
  presentation plus WebView foreground return; an unconfirmed presentation
  fails open after ten seconds
- Activation: the dedicated live interstitial group, compatible production
  server, and released `1.2.1` client are active

The initial frequency state is stored per authenticated user and server KST
day in that device's WebView storage. This is intentionally conservative for
the current low-traffic rollout, but it is not an authoritative account-wide
cap across reinstalls or multiple devices. Before a larger acquisition
campaign, replace it with an idempotent server-side reservation made
immediately before showing the ad; a failed reservation must skip the ad and
continue the stage transition.

QA evidence:

- QA server release: `20260731T033134Z-71127c1f1035-clean`
- QA server artifact SHA-256:
  `48bb06f3238d1b6b2208ca76987bcc455baab24b539afd5a12c1a89d81a17332`
- QA `.ait`: `src/client/leemae-timing.qa.ait`
- QA deployment ID: `019fb64c-5810-7dbc-a049-d47d9daba6be`
- QA artifact SHA-256:
  `6f94ccaf27fb7aff50de1fd976d18456b0604b6ad5e0332f2757b96536cd00b1`
- QA source commit: `ec1c75d`
- QA server readiness and public WebSocket smoke: passed
- Client validation: 33 test files / 268 tests, typecheck, production build,
  and Apps in Toss artifact build passed

Production release artifact:

- Production `.ait`: `src/client/leemae-timing.ait`
- Production deployment ID: `019fb65e-5662-799f-9a29-1b27fc2edffc`
- Production artifact SHA-256:
  `3854329cd98f4580d8d52bc0f20beec89516bd02b919b2f8857846c82444cec8`
- Production artifact size: 4,346,093 bytes (22 entries)
- Generated: 2026-07-31 13:11:09 KST
- Production source commit: `78cf064`
- Active compatible production server:
  `20260731T074141Z-16dd4e34ed42-clean`
- Apps in Toss release status: released (operator-confirmed 2026-07-31
  16:27 KST)

The production artifact uses Toss authentication, the live
`wss://prod.13.124.169.109.sslip.io/ws` endpoint, the registered production
share origin and contacts module, and a non-test ranking-promotion profile.
Static inspection found no QA WebSocket endpoint, QA version, test
interstitial group ID, test promotion code, development token, or client
fallback marker. The compatible story-interstitial server is active with the
dedicated live group; released `1.2.0` clients ignore the optional policy,
while released `1.2.1` clients use it.

## Historical production verification (2026-07-31)

- Service version: `1.2.1`
- Channel: Apps in Toss live
- Release confirmed by operator: 2026-07-31 16:27 KST
- Released source commit: `78cf064`
- Production deployment ID: `019fb65e-5662-799f-9a29-1b27fc2edffc`
- Released client artifact SHA-256:
  `3854329cd98f4580d8d52bc0f20beec89516bd02b919b2f8857846c82444cec8`
- Production server release: `20260731T074141Z-16dd4e34ed42-clean`
- Live ticket policy: three base tickets plus at most two rewarded-ad tickets
- Story interstitial policy: enabled with the dedicated live group
- Per-account authenticated WebSockets: one
- Server rollout status: active and verified

The operator confirmed release of the production deployment above. The exact
console-generated bundle label was not independently observed in the
automation session. The Apps in Toss deployment selector returned `200`, and
the served HTML, JavaScript, and CSS hashes exactly matched the official
`1.2.1` `.ait`. Public readiness reports `redis+postgres+mtls`, the exact
`3/2/1` policy, and `storyInterstitialAdEnabled: true`. Both registered Toss
origins return WebSocket `101`, the untrusted origin returns `403`, the active
service has zero restarts, and no failed unit or warning-or-higher activation
log remains.

The latest binary-only server update was activated at 2026-07-31 16:43 KST
from commit `16dd4e3`. Ranking results now repeat the server-authoritative
remaining-ticket count so the released client immediately replaces any stale
result-screen retry action after the final ticket is consumed. Release
`20260731T074141Z-16dd4e34ed42-clean` uses server artifact SHA-256
`b8663bed32a880663247dc870f54c56f3e2f69c42a8b19ce36010fb54dd4c8d3`;
backup `20260731T074235Z` is the rollback snapshot. The cutover began with
zero active connections. Existing ticket and database state were not reset or
migrated.

## Released 3+2 client and active server policy

- Candidate version: `1.2.0`
- Candidate source commit: `8d58be2`
- Release-engineering follow-up commits: `be614e4`, `fb71200`
- Channel: Apps in Toss production
- Console bundle: `20260730-19`
- Review status: approved
- Released: 2026-07-30 11:39 KST
- Production `.ait`: `src/client/leemae-timing.ait`
- Production deployment ID: `019fad1a-46cd-7d95-8f2f-e5f7fba79cb7`
- Production artifact SHA-256:
  `99643a0a42359051637daa97669b0ae9776ce935bfc7509644641aaa192071c5`
- Production artifact size: 4,342,998 bytes (22 entries)
- Generated: 2026-07-29 18:00:13 KST
- Active production server: `20260730T032915Z-fb7120025978-clean`
- Server artifact SHA-256:
  `34a80dcca0654298d2f89d6e9c23449b609309be23d4eca44d66db4e50f25643`
- Server backup ID: `20260730T033000Z`
- Server activated: 2026-07-30 12:30:23 KST
- Apps in Toss release status: released

This release contains the capped 3+2 ticket policy client, direct
rewarded-ad CTA after ticket exhaustion, reward-loss guards, and ad-funnel
telemetry. The server policy is now active.

The 2026-07-30 11:41 KST production snapshot reported three daily active
users, six ranked rounds, and two daily leaderboard participants. Zero
connected sockets did not make that Korean calendar day unused, so the
operator-approved `initial-preserve-day` path retained the existing balances.
With public traffic gated and the old backend stopped, the authoritative Redis
audit found two matching `remaining`/`ranked-remaining` pairs, no orphan,
mismatch, or malformed values, balance distribution `0:1,7:1`, and zero
`ad-count` or `ad-receipt` keys. It then committed the persistent `3/2/1`
policy without writing any ticket key.

The first activation attempt against
`20260730T031944Z-be614e4ab5a1-clean` rejected the standalone Redis primary
because GNU `grep` did not treat `\r` as a CR escape. This occurred before
policy commit; the watchdog path restored
`20260721T050243Z-ccf00cd9cd14-clean`, reopened traffic, and left tickets and
policy unchanged. Commit `fb71200` normalizes the `redis-cli` CRLF output and
adds a regression test. The corrected candidate passed the same audit and
cutover.

Final public readiness reported the new release, `redis+postgres+mtls`,
`dailyBaseTickets: 3`, `maximumAdBonusTickets: 2`, and
`maximumConnectionsPerUser: 1`. Both registered Toss origins returned
WebSocket `101`, an untrusted origin returned `403`, the service stayed
active/enabled with `NRestarts=0`, and no failed unit, warning-or-higher
activation log, transition marker, or active rollback unit remained. Existing
balances `0` and `7` remain valid for 2026-07-30; users without a key use the
new base value, and the next KST day starts from the three-ticket base.

## QA candidate

- Candidate version: `1.2.0-qa.2`
- Channel: Vercel QA client
- Candidate source commit: `8f20f6b`
- QA server: `20260728T054743Z-cb58cf1062f6-clean` (matching 140-stage catalog)
- Vercel deployment: `dpl_9hivEpETmKUxuASsJLZX7ufgopwx`
- QA URL: `https://client-five-sepia-27.vercel.app`
- Deployed: 2026-07-28 14:30:38 KST
- QA server deployed: 2026-07-28 14:47:43 KST
- Apps in Toss QA artifact: not built or changed

This candidate adds World 4 `시간의 균열`, stages 131 through 140, four
persistent titles, a 120-star ceiling, and client-side guards that prevent
entering a stage the active server has not unlocked. It also marks the new
world on the home stage card and the four new titles in the collection without
changing either card's dimensions. Client tests (204), the production client
build, OpenDesign/mobile layout inspection, Vercel alias/CSP inspection, the
compiled `1.2.0-qa.2` version marker, 40 deployed stages, and 34 deployed titles
passed.

The matching QA server completed Release tests, isolated candidate smoke,
backup verification, public readiness, and authenticated WebSocket bootstrap
and round smoke. The released Apps in Toss client and production server remain
unchanged.

### Previous QA candidate (`1.2.0-qa.1`)

- Candidate version: `1.2.0-qa.1`
- Channel: Vercel QA client
- Candidate source commit: `b0f47e6`
- QA server: `20260723T055657Z-9b9ad2419a4c-clean` (previous 130-stage catalog)
- Vercel deployment: `dpl_2Eo7qLdjV55VM5VEW8DeqUaHkVx4`
- QA URL: `https://client-five-sepia-27.vercel.app`
- Deployed: 2026-07-28 10:19:57 KST
- Apps in Toss QA artifact: not built or changed

This candidate introduced World 4, stages 131 through 140, and four persistent
titles before the explicit new-content markers were added.

### Previous QA candidate (`1.1.7-qa.1`)

- Candidate version: `1.1.7-qa.1`
- Channel: Vercel QA only
- Candidate source commit: `9b9ad24`
- QA server: `20260723T055657Z-9b9ad2419a4c-clean`
- Vercel deployment: `dpl_Dpvi3aUoVADzmyt14oU4554kVFAn`
- QA URL: `https://client-five-sepia-27.vercel.app`
- Deployed: 2026-07-23 14:57:57 KST
- Apps in Toss QA artifact: not built or changed

This candidate records the stop input before sound, UI state, and analytics,
freezes the visible timer at that input instant, and keeps each active round on
one monotonic local clock. The server records the WebSocket final-frame receipt
instant before JSON processing and uses it for stop scoring, expiry, and RTT
samples, so parsing or handler delay cannot inflate a result. The stop payload,
score formula, leaderboard, ticket, ad, share, and promotion contracts remain
unchanged. Client tests (196), server tests (237), contract tests (7), type
checking, the production client build, isolated QA deployment backup/candidate
checks, public WebSocket gameplay smoke, Vercel alias/CSP inspection, and
compiled-bundle profile inspection passed.

### Previous QA candidate (`1.1.6-qa.1`)

- Candidate version: `1.1.6-qa.1`
- Channel: Vercel QA only
- Candidate source commit: `69583d2`
- QA server: `20260721T045222Z-b95409ac8459-clean`
- Vercel deployment: `dpl_5JeCkw6B625a2yeVW9jPg8jS58kD`
- QA URL: `https://client-five-sepia-27.vercel.app`
- Deployed: 2026-07-22 10:02:30 KST
- Apps in Toss QA artifact: not built or changed
- OpenDesign project: `timing-retry-transition-20260722`

This candidate displays daily ranking targets with fixed millisecond precision,
such as `8.000초`, and keeps retry transitions on the result screen until the
server-authoritative start time. Client tests (192), server tests (234),
contract tests (7), type checking, the production build, Vercel alias/CSP
checks, and a browser RESULT/pending/PLAYING smoke test passed.

### Previous QA candidate (`1.1.5-qa.1`)

- Candidate version: `1.1.5-qa.1`
- Channel: Vercel QA only
- Candidate source commit: `91707cb`
- QA server: `20260721T045222Z-b95409ac8459-clean`
- Vercel deployment: `dpl_E7z6YGd3g5a7uU2381DCFRJL2Bc1`
- QA URL: `https://client-five-sepia-27.vercel.app`
- Deployed: 2026-07-21 17:55 KST

This candidate isolated the live millisecond display from top-level React
state, lazy-loaded secondary screens and rare confetti, reused one title
catalog request, skipped the story-mode ranking request, served an AVIF home
logo, and reduced expensive compositing only while a round was playing.

### Previous QA candidate (`1.1.4-qa.1`)

- Candidate version: `1.1.4-qa.1`
- Channel: Vercel and Apps in Toss QA only
- Candidate source commit: `b95409a`
- QA server: `20260721T045222Z-b95409ac8459-clean`
- Vercel deployment: `dpl_FXbsZjZYLAtaBbXr9XDo6m22LfSN`
- QA URL: `https://client-five-sepia-27.vercel.app`
- QA `.ait` deployment ID: `019f8306-eb91-70c7-a3fa-8e53273428f2`
- QA `.ait` SHA-256:
  `5950dfa2f25752a5155681f5164c61698badfdbc2f2c57f782559f708f9bdbda`
- QA artifact generated: 2026-07-21 13:55 KST
- OpenDesign project: `timing-ticket-reward-picker-20260721`

This candidate replaced the competing zero-ticket actions with one compact
`티켓 받기` CTA. Its bottom sheet presents rewarded ads first and contacts
sharing second, shows the real `오늘 n/5장 받음` share progress, and disables
sharing after five granted tickets. Verified rewarded ads have no application
daily count cap, but both client and server still require zero remaining
tickets before every grant. Each native reward receipt remains idempotent, and
simultaneous claims can grant only one ticket because the first atomic grant
makes the remaining count positive.

### Previous QA candidate (`1.1.3-qa.6`)

- Candidate version: `1.1.3-qa.6`
- Channel: Vercel and Apps in Toss QA only
- Candidate source commit: `1bf7316`
- QA server: `20260721T015349Z-144b8f4774b7-clean`
- Vercel deployment: `dpl_3EGsr3sNrmCMESJG5QJyJ1xABWBq`
- QA URL: `https://client-five-sepia-27.vercel.app`
- QA `.ait` deployment ID: `019f82e3-5b87-721f-a3e4-15cf50cc8b66`
- QA `.ait` SHA-256:
  `f9f5362e6eb83f99be3c148af4b2ce0b4c2a16a1108ea4498449ea6ba503fc09`
- QA verified: 2026-07-21 13:18 KST
- Production compatibility server:
  `20260721T014144Z-b79718dec6e0-clean`
- Server source commit: `b79718d`
- Production compatibility cutover: 2026-07-21 10:42 KST
- Apps in Toss production client: unchanged at `1.1.2`

The compatibility server accepts one through five verified contacts-share
recipients in one atomic claim, so the released 1.1.2 client's one- or
two-recipient requests remain valid. It also preserves the active 2026-07-21
daily target and activates whole-second daily targets only at the 2026-07-22
Korean date boundary.

The QA server remains on the compatible `qa.1` release because `qa.6` changes
only client presentation. This candidate removes the gift/10P secondary action
from the ranking start button and removes promotion-delivery status cards from
both RESULT and safe shell screens while retaining the background claim,
duplicate protection, and scheduled retry paths. The diagonal `P 10` label on
the home ranking card remains unchanged. OpenDesign verified a single fixed
primary action and no residual status-card spacing. The aliased Vercel build
reported `QA v1.1.3-qa.6`, connected to the QA server, and showed no promotion
status card after bootstrap. Its compiled bundle contains only the QA WebSocket
endpoint and test promotion code. The Apps in Toss QA artifact uses the test
promotion profile and is not a production artifact.

## Released pre-3+2 artifact (replacement pending)

- Candidate version: `1.2.0`
- Source QA: `1.2.0-qa.2`
- Candidate source commit: `cb58cf1`
- Channel: Apps in Toss live
- Console bundle: `20260728-18`
- Matching QA server: `20260728T054743Z-cb58cf1062f6-clean`
- Active production server: `20260721T050243Z-ccf00cd9cd14-clean`
- Discarded production server candidate:
  `20260728T055553Z-cb58cf1062f6-clean`
- Prepared server artifact SHA-256:
  `182054bad0fe6f407f9020521da7f251e1a0c836ba6e96f183b45c76a067c2be`
- Prepared server backup ID: `20260728T055646Z`
- Server update required: yes
- Production `.ait` path at build time: `src/client/leemae-timing.ait`
- Production deployment ID: `019fa740-2229-7ac3-b1b3-bed4afb85ca6`
- Production artifact SHA-256:
  `97bf4b1df583f9f190ed63269d0691836a6feabc4cf270346b1e53d6fecc4a33`
- Production artifact size: 4,340,510 bytes (22 entries)
- Generated: 2026-07-28 14:43:52 KST
- Released: 2026-07-28 18:22 KST
- Apps in Toss release status: released; replacement bundle `20260730-19`
  is under review

The earlier local record incorrectly described this artifact as superseded
before submission. The Apps in Toss console confirms that it was released as
bundle `20260728-18`. The packaging output path now contains the replacement,
so identify this released artifact by its deployment ID and SHA-256 rather
than by the mutable local filename.

This released client and its discarded server candidate predate the 3+2 ticket
policy and direct rewarded-ad CTA. The active production server therefore
remains on the existing five-base/unlimited-ad policy. Do not reactivate the
discarded candidate or treat the new review submission as a client release.

This candidate promotes the timing path verified as `1.1.7-qa.1` together with
World 4 `시간의 균열`, stages 131 through 140, four persistent titles, a
120-star ceiling, server-authoritative progression guards, and explicit new
content markers. Existing 101 through 130 progress, title IDs, score and reward
contracts remain compatible.

The artifact uses Toss authentication, the live WebSocket endpoint, registered
contacts-share module, and live non-test ranking promotion. Static inspection
found no QA endpoint, Vercel URL, test promotion code, development/Vercel
credential name, certificate, private key, or mTLS credential filename. The
client contains four worlds, 40 sequential stages, 34 titles, and the four
intended new-title flags. Client tests (204), server tests (240), contract tests
(7), production build, QA deployment, artifact inspection, and isolated
production-candidate smoke passed. The new server is installed only as an
inactive staged candidate and was later explicitly discarded; the active
production server and live traffic are unchanged. After Apps in Toss approval,
explicitly release bundle `20260730-19` while the old server policy remains
active, wait at least one full KST day, and only then prepare its matching
server. Activate that server through the 23:59:00-23:59:15 KST maintenance
gate, keep production closed until the captured day changes, and verify public
readiness before reopening.

### Superseded production candidate (`1.1.7`)

The unshipped `1.1.7` candidate and staged server
`20260723T060053Z-b587538bdf57-clean` were superseded by `1.2.0`. The remote
candidate was explicitly discarded before staging `1.2.0`; off-host artifacts
and data backups were retained.

## Previous production release (`1.1.6`)

- Candidate version: `1.1.6`
- Source QA: `1.1.6-qa.1`
- Candidate source commit: `3fe3ef2`
- Channel: Apps in Toss production review
- Active compatible production server: `20260721T050243Z-ccf00cd9cd14-clean`
- Server update required: no
- Production `.ait`: `src/client/leemae-timing.ait`
- Production deployment ID: `019f8763-746f-748d-a2b8-69562fc9d35b`
- Production artifact SHA-256:
  `08d4d1833140086a8643773d71f08aa6aa36381e77583b89abd72babab76b91a`
- Generated: 2026-07-22 10:14:35 KST
- Apps in Toss release status: released (user-confirmed; exact console
  timestamp not recorded)

This release promotes the exact behavior verified on Vercel as
`1.1.6-qa.1`: fixed three-decimal daily target presentation and a RESULT to
pending to PLAYING retry transition without a READY-screen flash. The artifact
uses Toss authentication, the live WebSocket endpoint, the registered
contacts-share module, and the live non-test ranking-promotion code. Static
inspection found no QA endpoint, QA version, test promotion code, development
token, Vercel credential, certificate, or private-key material. The active
production server remains compatible, so no server cutover is required.

## Previous production release (`1.1.5`)

- Candidate version: `1.1.5`
- Source QA: `1.1.5-qa.1`
- Candidate source commit: `71bfc04`
- Channel: Apps in Toss production review
- Active compatible production server: `20260721T050243Z-ccf00cd9cd14-clean`
- Server update required: no
- Production `.ait`: `src/client/leemae-timing.ait`
- Production deployment ID: `019f84ae-26c3-7239-bb02-1e2d8990c6a1`
- Production artifact SHA-256:
  `f965183e1c933473c3cbe859eb36c8ace994b3cce2ebf573336c2b99a887c423`
- Generated: 2026-07-21 21:37:19 KST
- Apps in Toss release status: released (user-confirmed; exact console
  timestamp not recorded)

This release promotes the exact gameplay behavior verified on Vercel as
`1.1.5-qa.1`. Only the semantic version and production build profile differ:
the artifact uses Toss authentication, the live WebSocket endpoint, the
registered contacts-share module, and the live ranking-promotion code. It
contains no QA endpoint, QA version, test promotion code, development token,
or Vercel credential. The active production server remains compatible,
so no server cutover is required for this client-only performance patch.

## Previous production release (`1.1.4`)

- Candidate version: `1.1.4`
- Source QA: `1.1.4-qa.1`
- Candidate source commit: `ccf00cd`
- Channel: Apps in Toss production review
- Active production server: `20260721T050243Z-ccf00cd9cd14-clean`
- Production server activated: 2026-07-21 14:07 KST
- Production `.ait`: `src/client/leemae-timing.ait`
- Production deployment ID: `019f830f-16d1-71f6-8b98-1813c974302b`
- Production artifact SHA-256:
  `a989593a1070563e7bab9bc96fa155cd6ce74fcd049dc92e36c8a64a928fadc3`
- Generated: 2026-07-21 14:03 KST
- Apps in Toss release status: released (user-confirmed)

The production candidate promotes the exact application behavior verified in
`1.1.4-qa.1`. Only repository version metadata and the build profile changed:
the production artifact uses Toss authentication, the live WebSocket endpoint,
the registered contacts-share module, and the live ranking-promotion code. It
contains no QA WebSocket endpoint or test promotion code. The previous 1.1.3
review candidate is superseded before release and must not be submitted or
released.

The compatible 1.1.4 production server is active with the released 1.1.4
client. Post-cutover readiness reported `redis+postgres+mtls`, both reward
flags were enabled, the registered public/private Toss origins returned
WebSocket 101, and an untrusted origin returned 403. The QA server remained on
its isolated QA release.

The `1.1.2` release promotes the verified `qa.3` behavior. It keeps
the successful grant confirmation on the matching
RESULT screen only. Its persisted grant marker still prevents duplicate
payment, while navigation and app restart no longer reopen a completed
promotion card. Pending and unresolved outcomes retain their recovery path.

The `qa.2` candidate added the registered ranking-completion promotion with a
fixed 10원 Toss Points reward, profile-separated test/live codes, and
account-wide duplicate protection. It also replaces the ticket-button toast's
repeated count with the stable label `데일리 랭킹전 티켓`. Its Apps in Toss QR
promotion grant test passed; `qa.3` is the follow-up visibility fix.

The released 1.1.2 client gives the rewarded ad a single primary CTA when ranking tickets
first reach zero, then reveals the contacts-share reward only after the ad
ticket is consumed, or immediately when the native ad cannot be loaded or
shown. That client can batch up to two recipients. The compatibility server
now accepts up to five recipients per authenticated user and Korean day for
the 1.1.3 client while preserving the smaller released-client requests.

The ranking screen now uses the clearer `실시간 랭킹` title, moves the daily
point policy into a help button next to refresh, and compresses tomorrow's
challenge preview without removing its target or gimmick. The header ticket
control and its existing behavior are intentionally unchanged.

The isolated QA server candidate and public WebSocket smoke passed before the
Vercel cutover. Vercel then passed server connection, the final-ticket result
CTA, ranking point-sheet interaction, 320/360 px layout checks, and a
warning/error console-log check. Contrary to the original release note, the
live server still accepted exactly one contacts-share ticket while the 1.1.2
client could batch two. The resulting rejected claims were corrected by the
2026-07-21 compatibility cutover above. Public readiness, mTLS dependencies,
the share/ad flags, both trusted WebSocket origins, and untrusted-origin
rejection passed after that cutover.

## Older release (`1.1.1`)

- Version: `1.1.1`
- Console bundle: `20260720-8`
- SDK: `2.10.6`
- Status: `이전 출시`
- Released: 2026-07-20 08:41 KST

This release aligns the registered unit for the Apps in Toss contacts-share
reward and restores reward claims after returning from the native share screen
or reconnecting to the server. It also removes duplicate guidance from the
ranking `READY` screen and adds one rewarded-ad ticket per Korean date after
the daily ranking tickets are exhausted. After the final ranking ticket is
consumed, the result screen now replaces the unusable retry action with the
same share/ad reward actions shown on the `READY` screen.

The console-issued live rewarded-ad group ID is configured only in the
root-owned production server environment. QA continues to use the official
Apps in Toss rewarded test ID. Production was cut over server-first at
08:40 KST, and public readiness then exposed `shareRewardEnabled: true` and
`adRewardEnabled: true`. The reviewed client bundle was released one minute
later.

The production server also introduces analytics schema v2 and the privacy-safe
daily email report infrastructure without changing the client protocol. The
2026-07-20 report day is partial because the server changed at 08:40 KST. The
first authoritative full-day v2 metrics are for 2026-07-21 and are mailed on
2026-07-22. SMTP and the deduplicating systemd timer are enabled.

## Numbering

Use Semantic Versioning:

- `MAJOR`: incompatible protocol, account, or saved-data changes
- `MINOR`: backward-compatible gameplay or feature additions
- `PATCH`: backward-compatible fixes
- `-qa.N`: Vercel QA candidate; increment `N` for each QA rebuild of the same
  intended release

The Vercel-approved gameplay/UI candidate `1.1.0-qa.3` was promoted to the Apps
in Toss update line `1.1.0` on 2026-07-19. The subsequently registered official
`contactsViral` reward changed the production bridge and server contract, so
the final `.ait` is not byte-identical to `qa.3`. The separately reviewed bundle
`20260719-7` was released on 2026-07-19 at 21:35 KST after the matching server
cutover.

Tag `v1.1.0` at `5ceaf1a`. The client artifact was built at `77e57d7`, and the
only changes through `5ceaf1a` are release documentation and the production
deployment helper; client and server application sources are identical across
that range. Later commits contain game analytics work that was not part of the
released client or server and must not be included in the tag.

Tag `v1.1.1` at `2b09640`. The reviewed client artifact was built at
`397d226`; client application sources are unchanged from that commit through
`2b09640`. The later commit is the exact source of the live production server
and includes the privacy-safe analytics and daily report infrastructure shipped
with this service release.

For every version change:

1. update `version.json`;
2. update the client and `.NET` versions;
3. add a `CHANGELOG.md` entry;
4. run `npm run version:check`, client tests/build, and server tests;
5. tag the exact released commit as `v<version>` only after the Apps in Toss
   update is actually released.
