# React WebView client

The Apps in Toss WebView client is a React 19, Vite, TypeScript, Tailwind CSS, and Framer Motion application in `src/client`.

## Run locally

Use Node.js 24 or newer (required by the SDK 3 CLI and AIT Devtools). Start Redis and the .NET server first, then run:

```bash
cd src/client
npm ci
npm run dev
```

Open `http://127.0.0.1:5173`. Local development creates a stable `dev:web-*` user in browser local storage and connects to `ws://127.0.0.1:5087/ws` by default.

Copy `.env.example` to `.env.local` to override settings:

```bash
VITE_SERVER_WS_URL=ws://127.0.0.1:5087/ws
VITE_AUTH_MODE=development
VITE_DEV_AUTH_TOKEN=dev:local-player
VITE_SHARE_URL=https://leemae-timing.apps.tossmini.com
VITE_CONTACTS_VIRAL_MODULE_ID=5cf78f1c-d0ab-45c3-a9b4-60b1069defdd
```

During local development only, `?serverWs=` may override the endpoint when it points to localhost or a private LAN address. Production builds ignore this query entirely so a link cannot redirect authentication data to another server.
Share messages append `VITE_SHARE_URL` when it is set. Production AIT builds require the public Apps in Toss origin `https://leemae-timing.apps.tossmini.com`; local development otherwise uses the current HTTP origin and falls back to that public origin for non-HTTP contexts.

## State machine

The UI only transitions through these states:

1. `READY`
2. `STARTING`
3. `PLAYING`
4. `CALCULATING`
5. `RESULT`
6. `RANKING`

Server `roundStarted` and `roundResult` messages control gameplay transitions. The displayed timer is based on `performance.now()` mapped to synchronized server time; client timestamps never determine the authoritative result.

The timer becomes blind at 3 seconds, the entire play surface remains the stop target, and the visible stop panel receives only a small deterministic vertical shuffle. Results within 50 ms trigger reduced-motion-aware confetti.

The ranking board can be opened from non-gameplay screens such as the home screen, stage selection, ready screen, and result screen. It is intentionally blocked during an active round so the player cannot leave the timing interaction mid-play.

Sound feedback is generated with the browser Web Audio API and controlled by the header sound toggle. No external audio asset files are required for the current QA build.

## Apps in Toss

The official `@apps-in-toss/web-framework` package provides Toss Login, native sharing, and the AIT build CLI. SDK 3 uses `src/client/apps-in-toss.config.ts`, `webView`, and `webBundleDir`; app display name/icon and game category remain console-managed. Existing navigation and WebView options are retained.

`npm run dev` enables the official AIT Devtools SDK 3 mock and panel. They are
included only for Vite's `serve` command, never in a build. This is a simulated
native SDK, not evidence of a real Toss login, ad impression, share, or points
payment. In Devtools 3.2.0, the legacy `showFullScreenAd` mock emits `clicked`
and `dismissed` but no `userEarnedReward`; real rewarded-ad completion requires
the production-profile bundle's console QR test. The existing automated
reward-controller tests cover successful/duplicate/invalid reward events.

`npm run build:web` produces only `dist/`. `npm run build` builds the web app
and then packs it with `ait build`. For an uploadable artifact always use the
production/QA wrappers below: an ordinary `build` does not select a production
profile. `timing-build.json` inside the artifact records non-secret build
version/profile information. The artifact checker blocks profile, SDK,
version, endpoint, fallback, and Devtools mismatches before CLI upload.

Set `VITE_AUTH_MODE=toss` for production Apps in Toss builds. In this mode the client calls `appLogin()` inside the WebView and sends its one-time `authorizationCode` and `referrer` in a JSON token with `scheme: "appsInTossLogin"`. The server must run with `Authentication__Mode=AppsInTossLogin`, exchange the code through the Apps in Toss partner API over mTLS, and accept only the `userKey` returned by `login-me`.

Create the ignored `.env.ait-production.local` file with the reviewed campaign
configuration, then build the production artifact:

```bash
cd src/client
VITE_SERVER_WS_URL=wss://prod.3.39.21.210.sslip.io/ws \
VITE_SHARE_URL=https://leemae-timing.apps.tossmini.com \
VITE_CONTACTS_VIRAL_MODULE_ID=5cf78f1c-d0ab-45c3-a9b4-60b1069defdd \
VITE_ENABLE_CLIENT_FALLBACK=false \
VITE_RANKING_PROMOTION_ENABLED=true \
VITE_RANKING_PROMOTION_CODE=<console-live-code> \
npm run build:ait
```

The QA wrapper reads the console test code from the ignored
`.env.ait-qa.local` file and refuses to build this candidate without it:

```bash
cd src/client
npm run build:ait:qa
```

This produces `leemae-timing.qa.ait`, points only to
`wss://3.39.21.210.sslip.io/ws`, and uses a generated `dev:*` identity while
running inside the Toss QA WebView. It disables client fallback while retaining
the development-only share-ticket flow for QA. It does **not** validate Toss
Login or a production-verifiable share reward and must never be promoted or
released as the production artifact. The script preserves the separately built
`leemae-timing.ait` production file.

The AccessToken and RefreshToken stay server-side and are never persisted in the WebView. Each WebSocket connection or reconnect requests a fresh one-time authorization code; replaying a previously exchanged code is rejected. A client-supplied `getUserKeyForGame()` hash is not accepted as authentication because the session server cannot verify its issuer or signature.

Ordinary result-share messages include the configured app access URL so
recipients can open the game. The ticket reward uses a separate path:

- production `VITE_AUTH_MODE=toss` calls the approved `contactsViral` module
  with reward ID `5cf78f1c-d0ab-45c3-a9b4-60b1069defdd`;
- Toss 5.223.0 or newer is required and older versions are rejected before the
  bridge is opened;
- each valid `sendViral` event with amount `1` and unit `랭킹 티켓` counts one
  recipient, up to the user's remaining five-ticket Korean-day allowance; one
  native session batches the first one through five eligible recipients into a
  single claim and caps any later callbacks before the server request;
- the first verified event receives a random claim ID. The latest verified
  recipient count is saved locally under the authenticated user ID and
  authoritative server day until the server acknowledges the claim, so a
  transient reconnect does not force another share or move one account's
  reward to another account/day;
- the native `close` summary can recover a missing `sendViral` callback, while
  a timeout or bridge error still settles any callbacks already verified; the
  SDK cleanup function runs exactly once after the batch resolves or fails;
- the SDK accepts only `moduleId` and does not expose an app-controlled
  per-launch cap or close command. The app therefore cannot suppress a native
  reward toast for a sixth recipient while the same contacts screen remains
  open; the server and local claim still ignore every amount above the five-
  ticket daily allowance;
- invalid or temporarily incompatible server responses retain that pending
  claim for recovery; success, same-claim acknowledgement, or the confirmed
  daily limit clears it;
- development and `toss-qa` continue to use ordinary sharing plus a unique
  `dev-share:*` receipt per completed share, which production rejects.

The official event does not contain a signature, receipt ID, or server callback
ID. The generated claim ID and `contacts-viral:*` compatibility token are
therefore not cryptographic proof of sharing. The production server
limits the accepted client event to a Toss-authenticated user with zero tickets,
one fixed ticket per recipient, at most five tickets per Korean day, and an
atomic idempotent grant. Do not use this trust model for cash or transferable
value.

For local simulated SDK checks, use Vite and the AIT Devtools panel:

```bash
cd src/client
npm run dev
```

To exercise gameplay locally against a development-auth server, the existing
`dev:sandbox` script remains a Vite alias (Granite dev is no longer used):

```bash
cd src/client
AIT_WEB_HOST=<your-lan-ip> npm run dev:sandbox
```

The `dev:sandbox:toss` alias exercises the mocked login call locally, but the
mock authorization code is not accepted by the real Toss partner API. Test
real login using an uploaded production-profile artifact's console QR, with
the existing mTLS-enabled production server. Never enable development
authentication or Devtools in a release to make a mock login succeed.

For a production Apps in Toss artifact build after mTLS activation, use the
same `npm run build:ait` wrapper. It fixes the production profile and Toss
authentication mode before validation.

Use `npm run deploy:ait` only after adding an AIT token and confirming the console app metadata.

`build:ait` and `deploy:ait` intentionally fail when `VITE_SERVER_WS_URL` is
missing, local, or not `wss://`, or when the production `contactsViral` module
ID is missing or differs from the console registration. This prevents a
production bundle from accidentally pointing at local infrastructure or a
different reward.
The QA profile additionally rejects `prod.*` hosts and requires the distinct
`toss-qa` compile-time mode, preventing QA and production authentication from
being mixed in one artifact.

The Apps in Toss sandbox shows an empty contacts-sharing view and does not issue
real rewards. After uploading a production `.ait`, use the console QR code in
Toss 5.223.0 or newer to verify `sendViral -> close -> server +1 ticket`.

### Ranking completion promotion

The ranking promotion is an Apps in Toss **game promotion** and is granted by
the client SDK after an authoritative server result. It is deliberately
independent of score, rank, tier, or win/loss:

- mission: `랭킹전 1회 플레이하기`;
- eligibility: `gameMode === "daily"`, `isRankedAttempt === true`, and
  `leaderboardRecorded === true`;
- benefit: fixed `토스 포인트 10P`;
- frequency: once per authenticated Toss account for the entire campaign;
- budget: `10,000원`, allowing at most 1,000 successful grants.

The promotion SDK requires Toss 5.232.0 or newer. User-facing copy must reserve
`토스 포인트` for the real Toss benefit; the game's own accumulated reward is
shown as `랭킹 점수` with the `점` unit so the two cannot be mistaken for one
another.

The registered move URL is `intoss://leemae-timing`, so the promotion opens
HOME and the user selects the daily ranking card. If the console allows a
future edit, `intoss://leemae-timing/ranking` removes that extra step: the
`/ranking` WebView entry path opens the daily ranking READY screen directly.

Keep the registered Benefits-tab mission `랭킹전 1회 플레이하기`, the payment
amount fixed at `10원`, and the campaign budget at `10,000원`. The initial Biz Wallet
top-up is a separate prerequisite and currently has a 300,000원 minimum; only
the configured 10,000원 campaign budget is available to this promotion.

The UI advertises the benefit only while the campaign is available. The READY
screen exposes the full conditions on demand, and the matching RESULT screen
shows one native-grant status. A stored pending claim is retried after a capped
cooldown for at most five total attempts; non-running, unapproved, ended, and
budget-exhausted campaigns stop immediately. SDK error `4113` is recovered as
an already-completed grant. Pending and unresolved outcomes remain visible on
safe navigation screens so the user always has a result-check path. A
successful grant is shown only on the matching RESULT screen; restored success
stays in local duplicate-protection storage without reopening a completion
card after navigation or app restart. The client
must never start a new promotion claim from a button, score calculation, or
unverified/local result; the status button may only resume a stored eligible
claim.

Keep the code outside source control and pair it with the explicit feature
flag. QA must use the console-issued test prefix:

```bash
VITE_RANKING_PROMOTION_ENABLED=true
VITE_RANKING_PROMOTION_CODE=<console-issued-TEST_-code>
```

The released build must use the reviewed production code:

```bash
VITE_RANKING_PROMOTION_ENABLED=true
VITE_RANKING_PROMOTION_CODE=<console-issued-live-code>
```

The environment validator rejects a missing code, a code left behind while the
feature is disabled, a production code in QA, and a `TEST_` code in production.
Before starting the campaign, complete at least one console test with the QA
bundle and confirm the SDK reports success without spending real points. Do not
start the campaign until the matching production bundle is released; when the
campaign ends, build with the feature flag disabled and the code unset so the
client no longer advertises the benefit.

## Verify

```bash
cd src/client
npm run typecheck
npm test
npm run build:web
```

`tests/client/protocolParity.test.ts` prevents WebSocket message names from drifting from the authoritative C# contracts.

## Dependency note

The SDK 3 candidate pins Web Framework/CLI `3.4.0` and development-only
Devtools `3.2.0`. Vitest is patched to `4.1.11`; compatible PostCSS/nanoid lock
entries are updated. Both full and production-dependency audits reported zero
known advisories on 2026-09-10. This is not a guarantee against future
advisories. See `../operations/sdk3-migration-1.2.2.md` for release gates.
