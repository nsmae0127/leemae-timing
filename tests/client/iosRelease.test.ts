import { describe, expect, it } from "vitest";
// @ts-expect-error The Xcode release guard is executable Node.js tooling.
import { validateIosRelease } from "../../src/client/scripts/verify-ios-release.mjs";

const metadata = { profile: "ios-release", authMode: "apple", clientFallbackEnabled: false,
  serverWsUrl: "wss://ios.example.com/ws", privacyUrl: "https://example.com/privacy",
  supportUrl: "https://example.com/support", iosAdsEnabled: false };
const settings = { DEVELOPMENT_TEAM: "ABCD123456" };

describe("iOS archive guard", () => {
  it("accepts a configured release without advertising", () => {
    expect(() => validateIosRelease(metadata, settings)).not.toThrow();
  });
  it.each([
    { profile: "ios-simulator" }, { profile: "production" }, { authMode: "toss" },
    { authMode: "development" }, { clientFallbackEnabled: true },
    { serverWsUrl: "ws://localhost:5089/ws" }, { serverWsUrl: "wss://secret@host/ws" },
    { privacyUrl: "" }, { supportUrl: "http://example.com" },
  ])("rejects unsafe release metadata: %s", changes => {
    expect(() => validateIosRelease({ ...metadata, ...changes }, settings)).toThrow();
  });
  it("requires a team and production app and placement IDs when ads are enabled", () => {
    expect(() => validateIosRelease(metadata, {})).toThrow("team");
    expect(() => validateIosRelease({ ...metadata, iosAdsEnabled: true }, settings)).toThrow("ad unit");
    expect(() => validateIosRelease({ ...metadata, iosAdsEnabled: true,
      iosAdMobAppId: "ca-app-pub-3940256099942544~1458002511",
      iosRewardedAdId: "ca-app-pub-3940256099942544/1712485313",
    }, settings)).toThrow("test ad IDs");
    expect(() => validateIosRelease({ ...metadata, iosAdsEnabled: true,
      iosAdMobAppId: "ca-app-pub-1234567890123456~1234567890",
      iosRewardedAdId: "ca-app-pub-1234567890123456/1234567890",
    }, settings)).not.toThrow();
  });
});
