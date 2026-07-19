# React WebView client

The Apps in Toss WebView client is a React 19, Vite, TypeScript, Tailwind CSS, and Framer Motion application in `src/client`.

## Run locally

Use Node.js 22 or newer. Start Redis and the .NET server first, then run:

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

The official `@apps-in-toss/web-framework` package provides Toss Login, native sharing, and the AIT build CLI. `src/client/granite.config.ts` is the mini-app entry configuration for Apps in Toss. Keep `appName`, `brand.displayName`, and `brand.icon` aligned with the values registered in the Apps in Toss console before sandbox or production deployment.

Set `VITE_AUTH_MODE=toss` for production Apps in Toss builds. In this mode the client calls `appLogin()` inside the WebView and sends its one-time `authorizationCode` and `referrer` in a JSON token with `scheme: "appsInTossLogin"`. The server must run with `Authentication__Mode=AppsInTossLogin`, exchange the code through the Apps in Toss partner API over mTLS, and accept only the `userKey` returned by `login-me`.

Build deployment artifacts with an explicit production WebSocket URL:

```bash
cd src/client
AIT_BUILD_PROFILE=production \
VITE_SERVER_WS_URL=wss://prod.13.124.169.109.sslip.io/ws \
VITE_SHARE_URL=https://leemae-timing.apps.tossmini.com \
VITE_ENABLE_CLIENT_FALLBACK=false \
npm run build:ait
```

Before mTLS is issued, build the explicitly isolated gameplay-QA artifact with:

```bash
cd src/client
npm run build:ait:qa
```

This produces `leemae-timing.qa.ait`, points only to
`wss://13.124.169.109.sslip.io/ws`, and uses a generated `dev:*` identity while
running inside the Toss QA WebView. It disables client fallback while retaining
the development-only share-ticket flow for QA. It does **not** validate Toss
Login or a production-verifiable share reward and must never be promoted or
released as the production artifact. The script preserves the separately built
`leemae-timing.ait` production file.

The AccessToken and RefreshToken stay server-side and are never persisted in the WebView. Each WebSocket connection or reconnect requests a fresh one-time authorization code; replaying a previously exchanged code is rejected. A client-supplied `getUserKeyForGame()` hash is not accepted as authentication because the session server cannot verify its issuer or signature.

Share messages include the configured app access URL so recipients can open the game. The current server ticket endpoint still requires a verified share receipt. In development mode, the share-ticket button opens the native share sheet when the app runs inside Apps in Toss and then grants a local development receipt. Production share-ticket claims stay disabled until an Apps in Toss server callback or equivalent receipt verifier is implemented.

For local sandbox checks, keep the Vite server on the same host and port configured in `granite.config.ts`:

```bash
cd src/client
npm run dev
```

To test the Apps in Toss Login flow in sandbox, install the console-issued mTLS certificate/key, run the server with `Authentication__Mode=AppsInTossLogin`, and start:

```bash
cd src/client
AIT_WEB_HOST=<your-lan-ip> npm run dev:sandbox:toss
```

For a production Apps in Toss artifact build after mTLS activation:

```bash
cd src/client
AIT_BUILD_PROFILE=production \
VITE_SERVER_WS_URL=wss://prod.13.124.169.109.sslip.io/ws \
VITE_SHARE_URL=https://leemae-timing.apps.tossmini.com \
VITE_ENABLE_CLIENT_FALLBACK=false \
npm run build:ait
```

Use `npm run deploy:ait` only after adding an AIT token and confirming the console app metadata.

`build:ait` and `deploy:ait` intentionally fail when `VITE_SERVER_WS_URL` is missing, local, or not `wss://`. This prevents a production bundle from accidentally pointing at the local development server.
The QA profile additionally rejects `prod.*` hosts and requires the distinct
`toss-qa` compile-time mode, preventing QA and production authentication from
being mixed in one artifact.

## Verify

```bash
cd src/client
npm run typecheck
npm test
npm run build
```

`tests/client/protocolParity.test.ts` prevents WebSocket message names from drifting from the authoritative C# contracts.

## Dependency note

The client is pinned to the latest verified Apps in Toss Web Framework release (`2.10.6`). Its Granite/React Native build-tool dependency tree still causes `npm audit --omit=dev` to report unresolved upstream advisories, including Fastify middleware packages. Those packages are not shipped as application runtime routes in the Vite bundle. Keep the build runner isolated, never expose Granite development tooling to untrusted networks, and re-audit when Toss publishes a patched SDK.
