import type { CapacitorConfig } from "@capacitor/cli";
import { existsSync, readFileSync } from "node:fs";

// Keep the advertising SDK out of binaries whose bundled game has ads disabled.
const metadataPath = "dist-ios/timing-build.json";
const adsEnabled = existsSync(metadataPath) &&
  JSON.parse(readFileSync(metadataPath, "utf8")).iosAdsEnabled === true;

const config: CapacitorConfig = {
  appId: "com.leemae.timing",
  appName: "타이밍",
  webDir: "dist-ios",
  includePlugins: ["@capacitor/app", "@capacitor/share", ...(adsEnabled ? ["@capacitor-community/admob"] : [])],
  server: { iosScheme: "capacitor", hostname: "localhost" },
  ios: { contentInset: "never", scrollEnabled: false, backgroundColor: "#0d0e15" },
};
export default config;
