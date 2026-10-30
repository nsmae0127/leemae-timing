import { readFileSync } from "node:fs";

// Google Mobile Ads iOS quick-start, checked 2026-10-24.
const skAdNetworkIds = JSON.parse(readFileSync(new URL("../ios/admob-skadnetwork-ids.json", import.meta.url), "utf8"));
export const IOS_APP_STORE_URL = "https://apps.apple.com/kr/app/id6825631821";
const testPublisher = "3940256099942544";

export function validateIosAdConfig({ appId = "", rewarded = "", interstitial = "" }, simulator = false) {
  if (!rewarded && !interstitial) return;
  if (!/^ca-app-pub-\d{16}~\d{10}$/.test(appId)) throw new Error("Set IOS_ADMOB_APP_ID to the AdMob application ID (with ~).");
  const publisher = appId.split("~")[0];
  for (const unit of [rewarded, interstitial].filter(Boolean)) {
    if (!/^ca-app-pub-\d{16}\/\d{10}$/.test(unit) || unit.split("/")[0] !== publisher) {
      throw new Error("iOS ad unit IDs must belong to IOS_ADMOB_APP_ID's publisher and use /, not ~.");
    }
    if (!simulator && unit.includes(testPublisher)) throw new Error("Google test ad IDs cannot be shipped.");
  }
  if (rewarded && rewarded === interstitial) throw new Error("Rewarded and interstitial placements require separate ad unit IDs.");
}

export function createIosInfoPlist(base, config, simulator = false) {
  validateIosAdConfig(config, simulator);
  if (!config.rewarded && !config.interstitial) return base;
  if (/GADApplicationIdentifier|SKAdNetworkItems/.test(base) || !/<\/dict>\s*<\/plist>\s*$/.test(base)) {
    throw new Error("The base Info.plist must contain no advertising configuration.");
  }
  const entries = skAdNetworkIds.map(id => `\t\t<dict><key>SKAdNetworkIdentifier</key><string>${id}</string></dict>`).join("\n");
  return base.replace(/<\/dict>\s*<\/plist>\s*$/, `\t<key>GADApplicationIdentifier</key>\n\t<string>${config.appId}</string>\n\t<key>SKAdNetworkItems</key>\n\t<array>\n${entries}\n\t</array>\n</dict>\n</plist>\n`);
}
