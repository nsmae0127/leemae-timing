import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const clientRoot = resolve(repositoryRoot, "src/client");
const validatorPath = resolve(repositoryRoot, "src/client/scripts/validate-ait-env.mjs");

function validate(
  overrides: Record<string, string | undefined> = {},
  cwd = clientRoot,
) {
  const env = { ...process.env };
  for (const key of [
    "VITE_SERVER_WS_URL",
    "VITE_AUTH_MODE",
    "AIT_BUILD_PROFILE",
    "VITE_DEV_AUTH_TOKEN",
    "VITE_ENABLE_CLIENT_FALLBACK",
    "VITE_SHARE_URL",
    "VITE_CONTACTS_VIRAL_MODULE_ID",
    "VITE_RANKING_PROMOTION_ENABLED",
    "VITE_RANKING_PROMOTION_CODE",
  ]) {
    delete env[key];
  }

  Object.assign(env, {
    VITE_SERVER_WS_URL: "wss://api.example.com/ws",
    VITE_AUTH_MODE: "toss",
    VITE_SHARE_URL: "https://leemae-timing.apps.tossmini.com",
    VITE_CONTACTS_VIRAL_MODULE_ID: "5cf78f1c-d0ab-45c3-a9b4-60b1069defdd",
  });
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }

  return spawnSync(process.execPath, [validatorPath], {
    cwd,
    env,
    encoding: "utf8",
  });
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
      VITE_CONTACTS_VIRAL_MODULE_ID: undefined,
    }).status).toBe(0);
  });

  it("accepts profile-matched optional ranking promotion codes", () => {
    expect(validate({
      VITE_RANKING_PROMOTION_ENABLED: "true",
      VITE_RANKING_PROMOTION_CODE: "RANKING_PROMOTION_2026",
    }).status).toBe(0);
    expect(validate({
      AIT_BUILD_PROFILE: "qa",
      VITE_AUTH_MODE: "toss-qa",
      VITE_SERVER_WS_URL: "wss://qa.example.com/ws",
      VITE_CONTACTS_VIRAL_MODULE_ID: undefined,
      VITE_RANKING_PROMOTION_ENABLED: "true",
      VITE_RANKING_PROMOTION_CODE: "TEST_RANKING_PROMOTION_2026",
    }).status).toBe(0);
  });

  it("rejects ranking promotion codes from the other build profile", () => {
    expect(validate({
      VITE_RANKING_PROMOTION_ENABLED: "true",
      VITE_RANKING_PROMOTION_CODE: "TEST_RANKING_PROMOTION_2026",
    }).status).not.toBe(0);
    expect(validate({
      AIT_BUILD_PROFILE: "qa",
      VITE_AUTH_MODE: "toss-qa",
      VITE_SERVER_WS_URL: "wss://qa.example.com/ws",
      VITE_CONTACTS_VIRAL_MODULE_ID: undefined,
      VITE_RANKING_PROMOTION_ENABLED: "true",
      VITE_RANKING_PROMOTION_CODE: "RANKING_PROMOTION_2026",
    }).status).not.toBe(0);
  });

  it("requires promotion enablement and code to agree", () => {
    expect(validate({
      VITE_RANKING_PROMOTION_ENABLED: "true",
      VITE_RANKING_PROMOTION_CODE: undefined,
    }).status).not.toBe(0);
    expect(validate({
      VITE_RANKING_PROMOTION_ENABLED: "false",
      VITE_RANKING_PROMOTION_CODE: "RANKING_PROMOTION_2026",
    }).status).not.toBe(0);
    expect(validate({
      VITE_RANKING_PROMOTION_ENABLED: "yes",
    }).status).not.toBe(0);
  });

  it("validates VITE values loaded from the same production env files as Vite", () => {
    const envRoot = mkdtempSync(resolve(tmpdir(), "timing-ait-env-"));
    try {
      writeFileSync(
        resolve(envRoot, ".env.production"),
        [
          "VITE_RANKING_PROMOTION_ENABLED=true",
          "VITE_RANKING_PROMOTION_CODE=TEST_STALE_PRODUCTION_CODE",
          "",
        ].join("\n"),
        "utf8",
      );
      const result = validate({}, envRoot);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        "Production VITE_RANKING_PROMOTION_CODE must not use a TEST_ code.",
      );
    } finally {
      rmSync(envRoot, { force: true, recursive: true });
    }
  });

  it.each<[string, Record<string, string | undefined>]>([
    ["missing production share URL", { VITE_SHARE_URL: undefined }],
    ["unapproved production share URL", { VITE_SHARE_URL: "https://example.com/play" }],
    ["query-bearing share URL", {
      VITE_SHARE_URL: "https://leemae-timing.apps.tossmini.com/?ref=test",
    }],
    ["missing contactsViral module ID", { VITE_CONTACTS_VIRAL_MODULE_ID: undefined }],
    ["invalid contactsViral module ID", { VITE_CONTACTS_VIRAL_MODULE_ID: "not-a-uuid" }],
    ["different contactsViral module ID", {
      VITE_CONTACTS_VIRAL_MODULE_ID: "11111111-1111-4111-8111-111111111111",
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
