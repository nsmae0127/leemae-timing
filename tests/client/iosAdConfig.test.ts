import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error Build tooling is executable Node.js.
import { createIosInfoPlist, validateIosAdConfig } from "../../src/client/scripts/ios-ad-config.mjs";
const base = readFileSync(new URL("../../src/client/ios/App/App/Info.plist", import.meta.url), "utf8");
const production = { appId: "ca-app-pub-9406708857321655~1234567890", rewarded: "ca-app-pub-9406708857321655/1234567890", interstitial: "" };

describe("iOS native advertising configuration", () => {
  it("leaves an ad-free binary's plist without advertising or unused tracking permissions", () => {
    const plist = createIosInfoPlist(base, { appId: "", rewarded: "", interstitial: "" });
    expect(plist).toBe(base);
    expect(plist).not.toContain("GADApplicationIdentifier");
    expect(plist).not.toContain("NSUserTrackingUsageDescription");
  });
  it("embeds the matching app ID and conversion network list when rewarded ads are configured", () => {
    const plist = createIosInfoPlist(base, production);
    expect(plist).toContain(`<string>${production.appId}</string>`);
    expect(plist).toContain("cstr6suwn9.skadnetwork");
    expect(plist).not.toContain("NSUserTrackingUsageDescription");
  });
  it.each([
    { appId: "" }, { appId: production.rewarded }, { rewarded: production.appId },
    { rewarded: "ca-app-pub-1111111111111111/1234567890" },
    { interstitial: production.rewarded },
  ])("blocks incomplete or mismatched configuration %j", overrides => {
    expect(() => validateIosAdConfig({ ...production, ...overrides })).toThrow();
  });
  it("permits Google demo IDs only in a simulator profile", () => {
    const demo = { appId: "ca-app-pub-3940256099942544~1458002511", rewarded: "ca-app-pub-3940256099942544/1712485313", interstitial: "" };
    expect(() => createIosInfoPlist(base, demo)).toThrow("test ad IDs");
    expect(createIosInfoPlist(base, demo, true)).toContain(demo.appId);
  });
});
