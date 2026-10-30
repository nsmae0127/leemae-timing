import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import aitDevtools from "@apps-in-toss/devtools/unplugin";

const connectSourceToken = "__TIMING_CONNECT_SRC__";
const clientPackage = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string; dependencies: Record<string, string> };

export function createConnectSourceDirective(serverWsUrl: string | undefined, developmentServer = false) {
  const sources = ["'self'"];
  const configuredUrl = serverWsUrl?.trim();

  if (configuredUrl) {
    const parsedUrl = new URL(configuredUrl);
    if (parsedUrl.protocol !== "ws:" && parsedUrl.protocol !== "wss:") {
      throw new Error("VITE_SERVER_WS_URL must use ws:// or wss://.");
    }
    if (parsedUrl.username || parsedUrl.password) {
      throw new Error("VITE_SERVER_WS_URL must not contain credentials.");
    }
    sources.push(`${parsedUrl.protocol}//${parsedUrl.host}`);
  }

  if (developmentServer) {
    sources.push("ws:");
  }

  return [...new Set(sources)].join(" ");
}

export default defineConfig(({ command, mode }) => {
  const fileEnvironment = loadEnv(mode, process.cwd(), "VITE_");
  const ios = process.env.VITE_PLATFORM === "ios";
  const serverWsUrl = process.env.VITE_SERVER_WS_URL ?? fileEnvironment.VITE_SERVER_WS_URL;
  const connectSources = createConnectSourceDirective(serverWsUrl, command === "serve");
  const buildMetadata = {
    appVersion: clientPackage.version,
    sdkVersion: clientPackage.dependencies["@apps-in-toss/web-framework"],
    profile: process.env.AIT_BUILD_PROFILE ?? "web",
    authMode: process.env.VITE_AUTH_MODE ?? fileEnvironment.VITE_AUTH_MODE ?? "development",
    serverWsUrl: serverWsUrl ?? "ws://127.0.0.1:5087/ws",
    clientFallbackEnabled: (process.env.VITE_ENABLE_CLIENT_FALLBACK ?? fileEnvironment.VITE_ENABLE_CLIENT_FALLBACK) === "true",
    ...(ios ? {
      iosAdsEnabled: Boolean(process.env.VITE_IOS_REWARDED_AD_ID || process.env.VITE_IOS_INTERSTITIAL_AD_ID),
      iosAdMobAppId: process.env.IOS_ADMOB_APP_ID ?? "",
      iosRewardedAdId: process.env.VITE_IOS_REWARDED_AD_ID ?? "",
      iosInterstitialAdId: process.env.VITE_IOS_INTERSTITIAL_AD_ID ?? "",
      shareUrl: process.env.VITE_SHARE_URL ?? "",
      privacyUrl: process.env.IOS_PRIVACY_URL ?? "", supportUrl: process.env.IOS_SUPPORT_URL ?? "",
    } : {}),
  };

  return {
    ...(ios ? {
      resolve: { alias: [{ find: /^@apps-in-toss\/web-framework$/, replacement: fileURLToPath(new URL("./src/platform/ios/sdk.ts", import.meta.url)) }] },
      build: { outDir: "dist-ios" },
    } : {}),
    define: {
      __TIMING_APP_VERSION__: JSON.stringify(clientPackage.version),
      __TIMING_IOS_SIMULATOR__: JSON.stringify(ios && process.env.AIT_BUILD_PROFILE === "ios-simulator"),
    },
    plugins: [
      // Never alias the real SDK or include the panel in an uploadable bundle.
      ...(command === "serve" && !ios ? [aitDevtools.vite({ sdkVersion: "3" })] : []),
      {
        name: "timing-csp-connect-src",
        generateBundle() {
          this.emitFile({ type: "asset", fileName: "timing-build.json", source: JSON.stringify(buildMetadata) });
        },
        transformIndexHtml(html) {
          const tokenCount = html.split(connectSourceToken).length - 1;
          if (tokenCount !== 1) {
            throw new Error(`Expected exactly one ${connectSourceToken} placeholder in index.html.`);
          }
          return html.replace(connectSourceToken, connectSources);
        },
      },
      react(),
      tailwindcss(),
    ],
    server: {
      host: "0.0.0.0",
      port: 5173,
    },
    preview: {
      host: "0.0.0.0",
      port: 4173,
    },
  };
});
