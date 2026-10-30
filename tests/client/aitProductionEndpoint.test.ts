import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const productionEndpoint = "wss://prod.168.107.10.139.sslip.io/ws";
const fixtures: string[] = [];
afterEach(() => { for (const fixture of fixtures.splice(0)) rmSync(fixture, { recursive: true, force: true }); });

function runWrapper(campaign: string, endpoint?: string, action = "build") {
  const root = mkdtempSync(join(tmpdir(), "timing-production-endpoint-"));
  fixtures.push(root);
  mkdirSync(join(root, "scripts"));
  mkdirSync(join(root, "bin"));
  const wrapper = join(root, "scripts", "run-ait-production.sh");
  copyFileSync(new URL("../../src/client/scripts/run-ait-production.sh", import.meta.url), wrapper);
  writeFileSync(join(root, ".env.ait-production.local"), campaign);
  // Stop at the first validation command: no real Node, build or upload is run.
  writeFileSync(join(root, "bin", "node"), '#!/bin/sh\nprintf "%s" "$VITE_SERVER_WS_URL" > "$STUB_TRACE"\nexit 93\n', { mode: 0o755 });
  for (const command of ["npm", "ait"]) {
    writeFileSync(join(root, "bin", command), '#!/bin/sh\nprintf "unexpected_build_or_upload" > "$STUB_TRACE"\nexit 94\n', { mode: 0o755 });
  }
  const trace = join(root, "trace");
  const result = spawnSync("/bin/bash", [wrapper, action], {
    encoding: "utf8", timeout: 10_000,
    env: {
      PATH: `${join(root, "bin")}:/usr/bin:/bin`, STUB_TRACE: trace,
      ...(endpoint === undefined ? {} : { VITE_SERVER_WS_URL: endpoint }),
    },
  });
  return { result, trace: existsSync(trace) ? readFileSync(trace, "utf8") : null };
}

describe("production wrapper endpoint gate", () => {
  it("uses OCI when the production environment has no endpoint override", () => {
    const { result, trace } = runWrapper("VITE_RANKING_PROMOTION_ENABLED=false\n");
    expect(result.status).toBe(93);
    expect(trace).toBe(productionEndpoint);
  });

  it("accepts an explicit OCI endpoint without invoking a build or upload", () => {
    const { result, trace } = runWrapper(`VITE_RANKING_PROMOTION_ENABLED=false\nVITE_SERVER_WS_URL=${productionEndpoint}\n`, undefined, "deploy");
    expect(result.status).toBe(93);
    expect(trace).toBe(productionEndpoint);
  });

  it.each(["wss://prod.3.39.21.210.sslip.io/ws", "wss://prod.13.124.169.109.sslip.io/ws"])(
    "rejects a stale AWS .env override before any validation, build or upload: %s", endpoint => {
      // The local file wins over the caller's OCI value, as in the existing wrapper.
      const { result, trace } = runWrapper(`VITE_SERVER_WS_URL=${endpoint}\nPRIVATE_TEST_VALUE=must-not-be-printed\n`, productionEndpoint, "deploy");
      expect(result.status).toBe(1);
      expect(trace).toBeNull();
      expect(result.stderr).toContain("Production has moved to OCI");
      expect(result.stderr).toContain(".env.ait-production.local");
      expect(result.stderr).not.toContain("must-not-be-printed");
    },
  );

  it("rejects an unapproved caller endpoint without printing its value", () => {
    const { result, trace } = runWrapper("VITE_RANKING_PROMOTION_ENABLED=false\n", "wss://private-token@elsewhere.example/ws");
    expect(result.status).toBe(1);
    expect(trace).toBeNull();
    expect(result.stderr).toContain(productionEndpoint);
    expect(`${result.stdout}${result.stderr}`).not.toContain("private-token");
  });
});
