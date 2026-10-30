import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { loadEnv } from "vite";
import { createIosInfoPlist, IOS_APP_STORE_URL, validateIosAdConfig } from "./ios-ad-config.mjs";

const simulator = process.argv.includes("--simulator");
const local = loadEnv("ios", process.cwd(), "IOS_");
const setting = name => process.env[name] ?? local[name] ?? "";
const endpoint = simulator ? "ws://127.0.0.1:5089/ws" : setting("IOS_SERVER_WS_URL");
if (!endpoint || (!simulator && !endpoint.startsWith("wss://"))) throw new Error("Set IOS_SERVER_WS_URL=wss://<iOS service>/ws in .env.ios.local.");
const url = new URL(endpoint);
if (url.username || url.password || url.pathname !== "/ws" || url.search || url.hash) throw new Error("Invalid iOS WebSocket URL.");
const rewarded = setting("IOS_REWARDED_AD_ID");
const interstitial = setting("IOS_INTERSTITIAL_AD_ID");
const appId = setting("IOS_ADMOB_APP_ID");
const adConfig = { appId, rewarded, interstitial };
validateIosAdConfig(adConfig, simulator);
const env = {
  ...process.env, VITE_PLATFORM: "ios", VITE_AUTH_MODE: "apple", VITE_SERVER_WS_URL: endpoint,
  VITE_ENABLE_CLIENT_FALLBACK: "false", VITE_DEV_AUTH_TOKEN: "", VITE_SHARE_URL: setting("IOS_SHARE_URL") || IOS_APP_STORE_URL,
  VITE_CONTACTS_VIRAL_MODULE_ID: "", VITE_RANKING_PROMOTION_ENABLED: "false", VITE_RANKING_PROMOTION_CODE: "",
  VITE_IOS_REWARDED_AD_ID: rewarded, VITE_IOS_INTERSTITIAL_AD_ID: interstitial,
  VITE_IOS_TEST_ADS: simulator ? "true" : "false", AIT_BUILD_PROFILE: simulator ? "ios-simulator" : "ios-release",
  IOS_PRIVACY_URL: setting("IOS_PRIVACY_URL"), IOS_SUPPORT_URL: setting("IOS_SUPPORT_URL"),
  IOS_ADMOB_APP_ID: appId,
};
for (const args of [["run", "typecheck"], ["exec", "--", "vite", "build", "--mode", "ios"], ["exec", "--", "cap", "sync", "ios"]]) {
  const result = spawnSync("npm", args, { stdio: "inherit", env });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const metadata = JSON.parse(readFileSync("dist-ios/timing-build.json", "utf8"));
if (metadata.authMode !== "apple" || metadata.serverWsUrl !== endpoint || metadata.clientFallbackEnabled) throw new Error("Unexpected iOS bundle metadata.");
writeFileSync("ios/App/App/Info.generated.plist", createIosInfoPlist(readFileSync("ios/App/App/Info.plist", "utf8"), adConfig, simulator));
