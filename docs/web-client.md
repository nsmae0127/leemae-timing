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
```

The page query `?serverWs=wss%3A%2F%2Fhost%2Fws` has precedence over the environment URL.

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

## Apps in Toss

The official `@apps-in-toss/web-framework` package provides game user keys, native sharing, and the AIT build CLI. `src/client/granite.config.ts` is the mini-app entry configuration for Apps in Toss. Keep `appName`, `brand.displayName`, and `brand.icon` aligned with the values registered in the Apps in Toss console before sandbox or production deployment.

Set `VITE_AUTH_MODE=toss` for Apps in Toss builds. In this mode the client calls `getUserKeyForGame()` inside the WebView and sends a short-lived JSON authentication token with `scheme: "appsInTossGameUserKey"` to the WebSocket server. The server must run with `Authentication__Mode=AppsInTossGameUserKey`.

Build deployment artifacts with an explicit production WebSocket URL:

```bash
cd src/client
VITE_SERVER_WS_URL=wss://your-api.example.com/ws npm run build:ait
```

Use `appLogin()` only if the product later needs Toss OAuth scopes or personal user data. That flow requires server-side mTLS partner API calls and should not replace the game user key path for ranking identity.

The current server ticket endpoint requires a verified share receipt. In development mode, the share-ticket button opens the native share sheet when the app runs inside Apps in Toss and then grants a local development receipt. Production share-ticket claims stay disabled until an Apps in Toss server callback or equivalent receipt verifier is implemented.

For local sandbox checks, keep the Vite server on the same host and port configured in `granite.config.ts`:

```bash
cd src/client
npm run dev
```

To test the Apps in Toss game user key flow in sandbox, run the server with `Authentication__Mode=AppsInTossGameUserKey` and start:

```bash
cd src/client
AIT_WEB_HOST=<your-lan-ip> npm run dev:sandbox:toss
```

For an Apps in Toss artifact build:

```bash
cd src/client
VITE_SERVER_WS_URL=wss://your-api.example.com/ws npm run build:ait
```

Use `npm run deploy:ait` only after adding an AIT token and confirming the console app metadata.

`build:ait` and `deploy:ait` intentionally fail when `VITE_SERVER_WS_URL` is missing, local, or not `wss://`. This prevents a production bundle from accidentally pointing at the local development server.

## Verify

```bash
cd src/client
npm run typecheck
npm test
npm run build
```

`tests/client/protocolParity.test.ts` prevents WebSocket message names from drifting from the authoritative C# contracts.

## Dependency note

The current official Apps in Toss Web Framework package includes a large Granite/React Native CLI dependency tree. `npm audit --omit=dev` reports unresolved transitive advisories in that toolchain. They are not application runtime routes in the Vite bundle, but the SDK should be upgraded and audited again before production release; do not expose its development tooling to untrusted networks.
