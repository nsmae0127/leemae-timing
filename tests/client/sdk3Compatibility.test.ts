import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import aitConfig from "../../src/client/apps-in-toss.config";
import { isAppsInTossWebView } from "../../src/client/src/bridge/toss";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe("SDK 3 compatibility", () => {
  it("retains the existing native bridge detection", () => {
    vi.stubEnv("DEV", false);
    vi.stubGlobal("window", { ReactNativeWebView: { postMessage: () => {} } });
    expect(isAppsInTossWebView()).toBe(true);
  });
  it("supports the official mock bridge only in development", () => {
    vi.stubGlobal("window", { __ait: {} });
    vi.stubEnv("DEV", true);
    expect(isAppsInTossWebView()).toBe(true);
    vi.stubEnv("DEV", false);
    expect(isAppsInTossWebView()).toBe(false);
  });
  it("does not mistake an ordinary browser for Toss", () => {
    vi.stubEnv("DEV", true);
    vi.stubGlobal("window", {});
    expect(isAppsInTossWebView()).toBe(false);
  });
  it("uses v3 config fields and preserves existing WebView/navigation behavior", () => {
    expect(aitConfig.appName).toBe("leemae-timing");
    expect(aitConfig.webBundleDir).toBe("dist");
    expect(aitConfig.brand).toEqual({ primaryColor: "#3182F6" });
    expect(aitConfig.webView).toMatchObject({
      bounces: false, pullToRefreshEnabled: false, overScrollMode: "never",
      allowsBackForwardNavigationGestures: false,
    });
    expect(aitConfig.navigationBar).toEqual({
      withBackButton: false, withHomeButton: false, withTitle: true,
      transparentBackground: true, theme: "dark",
    });
    expect(aitConfig).not.toHaveProperty("web");
    expect(aitConfig).not.toHaveProperty("webViewProps");
  });
  it("rebuilds the web client before packing QA and production artifacts", () => {
    const packageJson = JSON.parse(readFileSync(new URL("../../src/client/package.json", import.meta.url), "utf8"));
    expect(packageJson.dependencies["@apps-in-toss/web-framework"]).toBe("3.4.0");
    expect(packageJson.scripts.build).toBe("npm run build:web && ait build");
    for (const name of ["run-ait-production.sh", "build-ait-qa.sh"]) {
      const source = readFileSync(new URL(`../../src/client/scripts/${name}`, import.meta.url), "utf8");
      expect(source).toContain("npm run build");
    }
  });
});
