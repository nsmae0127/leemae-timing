import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateIosAdConfig } from "./ios-ad-config.mjs";

function secureURL(value, protocol) {
  try {
    const url = new URL(value);
    return url.protocol === protocol && !!url.hostname && !url.username && !url.password;
  } catch { return false; }
}

export function validateIosRelease(metadata, settings) {
  if (metadata.profile !== "ios-release" || metadata.authMode !== "apple" || metadata.clientFallbackEnabled ||
      !secureURL(metadata.serverWsUrl, "wss:") || new URL(metadata.serverWsUrl).pathname !== "/ws") {
    throw new Error("Archive requires npm run build:ios with a secure iOS service. Simulator/Toss bundles cannot ship.");
  }
  if (!/^[A-Z0-9]{10}$/.test(settings.DEVELOPMENT_TEAM ?? "")) throw new Error("Select your Apple Developer team before archiving.");
  if (!secureURL(metadata.privacyUrl, "https:") || !secureURL(metadata.supportUrl, "https:")) {
    throw new Error("Set IOS_PRIVACY_URL and IOS_SUPPORT_URL to the published iOS policy and support pages, then rebuild.");
  }
  if (metadata.iosAdsEnabled) {
    if (!metadata.iosRewardedAdId && !metadata.iosInterstitialAdId) throw new Error("Missing iOS ad unit IDs; rebuild the iOS bundle.");
    validateIosAdConfig({ appId: metadata.iosAdMobAppId, rewarded: metadata.iosRewardedAdId, interstitial: metadata.iosInterstitialAdId });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]) && process.env.CONFIGURATION === "Release") {
  const root = process.env.SRCROOT ?? resolve("ios/App");
  const metadata = JSON.parse(readFileSync(resolve(root, "App/public/timing-build.json"), "utf8"));
  validateIosRelease(metadata, process.env);
  const plist = readFileSync(resolve(root, process.env.INFOPLIST_FILE ?? "App/Info.generated.plist"), "utf8");
  if (metadata.iosAdsEnabled !== plist.includes("GADApplicationIdentifier") ||
      (metadata.iosAdsEnabled && (!plist.includes(`<string>${metadata.iosAdMobAppId}</string>`) || !plist.includes("SKAdNetworkItems")))) {
    throw new Error("Native advertising configuration does not match the bundled game; run npm run build:ios.");
  }
}
