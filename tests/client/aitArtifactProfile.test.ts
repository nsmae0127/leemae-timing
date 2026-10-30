import { describe, expect, it } from "vitest";
// @ts-expect-error Release tooling is plain Node.js, exercised here without executing its CLI.
import { validateBuildProfile } from "../../src/client/scripts/validate-ait-artifact.mjs";

const production = {
  appVersion: "1.2.2", sdkVersion: "3.4.0", profile: "production", authMode: "toss",
  serverWsUrl: "wss://prod.168.107.10.139.sslip.io/ws", clientFallbackEnabled: false,
};
describe("SDK 3 artifact upload profile guard", () => {
  it("accepts a matching production artifact", () => {
    expect(() => validateBuildProfile(production, "production", "1.2.2")).not.toThrow();
  });
  it.each([
    { profile: "qa" }, { profile: "web" }, { authMode: "development" },
    { clientFallbackEnabled: true }, { sdkVersion: "2.10.6" }, { appVersion: "1.2.1" },
    { serverWsUrl: "wss://3.39.21.210.sslip.io/ws" },
    { serverWsUrl: "wss://prod.3.39.21.210.sslip.io/ws" },
    { serverWsUrl: "wss://prod.13.124.169.109.sslip.io/ws" },
    { serverWsUrl: "wss://another-production.example/ws" },
  ])("rejects an unsafe or stale production artifact: %s", changes => {
    expect(() => validateBuildProfile({ ...production, ...changes }, "production", "1.2.2")).toThrow();
  });
  it("explains the OCI requirement without exposing the rejected endpoint", () => {
    const rejectedEndpoint = "wss://private-credential@prod.3.39.21.210.sslip.io/ws";
    try {
      validateBuildProfile({ ...production, serverWsUrl: rejectedEndpoint }, "production", "1.2.2");
      throw new Error("Expected endpoint validation to fail.");
    } catch (error) {
      expect(String(error)).toContain("OCI endpoint");
      expect(String(error)).not.toContain("private-credential");
    }
  });
  it("keeps the QA profile separate", () => {
    expect(() => validateBuildProfile({
      ...production, profile: "qa", authMode: "toss-qa", serverWsUrl: "wss://3.39.21.210.sslip.io/ws",
    }, "qa", "1.2.2")).not.toThrow();
  });
});
