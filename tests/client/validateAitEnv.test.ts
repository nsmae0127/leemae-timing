import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const validatorPath = resolve(repositoryRoot, "src/client/scripts/validate-ait-env.mjs");

function validate(overrides: Record<string, string | undefined> = {}) {
  const env = { ...process.env };
  for (const key of [
    "VITE_SERVER_WS_URL",
    "VITE_AUTH_MODE",
    "AIT_BUILD_PROFILE",
    "VITE_DEV_AUTH_TOKEN",
    "VITE_ENABLE_CLIENT_FALLBACK",
    "VITE_SHARE_URL",
  ]) {
    delete env[key];
  }

  Object.assign(env, {
    VITE_SERVER_WS_URL: "wss://api.example.com/ws",
    VITE_AUTH_MODE: "toss",
    VITE_SHARE_URL: "https://leemae-timing.apps.tossmini.com",
  });
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }

  return spawnSync(process.execPath, [validatorPath], { env, encoding: "utf8" });
}

describe("Apps in Toss build environment validator", () => {
  it("accepts a public wss endpoint in Toss auth mode", () => {
    expect(validate().status).toBe(0);
  });

  it("accepts the isolated QA profile with Toss QA auth mode", () => {
    expect(validate({
      AIT_BUILD_PROFILE: "qa",
      VITE_AUTH_MODE: "toss-qa",
      VITE_SERVER_WS_URL: "wss://qa.example.com/ws",
    }).status).toBe(0);
  });

  it.each<[string, Record<string, string | undefined>]>([
    ["missing production share URL", { VITE_SHARE_URL: undefined }],
    ["unapproved production share URL", { VITE_SHARE_URL: "https://example.com/play" }],
    ["query-bearing share URL", {
      VITE_SHARE_URL: "https://leemae-timing.apps.tossmini.com/?ref=test",
    }],
  ])("rejects %s", (_label, environment) => {
    expect(validate(environment).status).not.toBe(0);
  });

  it.each<[string, Record<string, string>]>([
    ["production auth in QA", { AIT_BUILD_PROFILE: "qa", VITE_AUTH_MODE: "toss" }],
    ["QA auth in production", { VITE_AUTH_MODE: "toss-qa" }],
    ["production hostname in QA", {
      AIT_BUILD_PROFILE: "qa",
      VITE_AUTH_MODE: "toss-qa",
      VITE_SERVER_WS_URL: "wss://prod.example.com/ws",
    }],
  ])("rejects %s profile mismatch", (_label, environment) => {
    expect(validate(environment).status).not.toBe(0);
  });

  it.each<[string, Record<string, string>]>([
    ["insecure WebSocket", { VITE_SERVER_WS_URL: "ws://api.example.com/ws" }],
    ["query-bearing endpoint", { VITE_SERVER_WS_URL: "wss://api.example.com/ws?token=x" }],
    ["IPv4 loopback", { VITE_SERVER_WS_URL: "wss://127.0.0.1/ws" }],
    ["IPv6 loopback", { VITE_SERVER_WS_URL: "wss://[::1]/ws" }],
    ["development token", { VITE_DEV_AUTH_TOKEN: "dev:test" }],
    ["client fallback", { VITE_ENABLE_CLIENT_FALLBACK: "true" }],
    ["insecure share URL", { VITE_SHARE_URL: "http://example.com/play" }],
  ])("rejects %s", (_label, environment) => {
    expect(validate(environment).status).not.toBe(0);
  });
});
