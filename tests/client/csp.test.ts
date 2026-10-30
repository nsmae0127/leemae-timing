import { describe, expect, it } from "vitest";
import { createConnectSourceDirective } from "../../src/client/vite.config";

describe("client Content Security Policy", () => {
  it("allows only the configured production WebSocket origin in a release build", () => {
    const directive = createConnectSourceDirective(
      "wss://prod.3.39.21.210.sslip.io/ws",
      false,
    );

    expect(directive).toBe("'self' wss://prod.3.39.21.210.sslip.io");
    expect(directive).not.toContain(" wss://3.39.21.210.sslip.io");
    expect(directive).not.toContain("ws:");
  });

  it("keeps QA and local development policies isolated", () => {
    expect(createConnectSourceDirective(
      "wss://3.39.21.210.sslip.io/ws",
      false,
    )).toBe("'self' wss://3.39.21.210.sslip.io");
    expect(createConnectSourceDirective(undefined, true)).toBe("'self' ws:");
  });

  it("rejects non-WebSocket and credential-bearing endpoints", () => {
    expect(() => createConnectSourceDirective("https://example.com/ws")).toThrow(/ws:\/\/ or wss:\/\//);
    expect(() => createConnectSourceDirective("wss://user:secret@example.com/ws")).toThrow(/credentials/);
  });
});
