import { afterEach, describe, expect, it } from "vitest";
import {
  computeReconnectDelayMs,
  resolveServerWebSocketUrlFrom,
  TimingSocketError,
  validateProductionWebSocketUrl,
} from "../../src/client/src/network/TimingSocket";

const baseInput = {
  configuredUrl: "wss://api.example.com/ws",
  pageProtocol: "https:",
  pageHostname: "game.example.com",
  pageHost: "game.example.com",
  search: "",
  isDevelopment: false,
};

describe("WebSocket endpoint resolution", () => {
  it("requires one explicit secure endpoint in release builds", () => {
    expect(validateProductionWebSocketUrl("wss://prod.example.com/ws"))
      .toBe("wss://prod.example.com/ws");

    for (const endpoint of [
      undefined,
      "ws://prod.example.com/ws",
      "wss://prod.example.com/other",
      "wss://user:secret@prod.example.com/ws",
      "wss://prod.example.com/ws?debug=true",
    ]) {
      expect(() => validateProductionWebSocketUrl(endpoint)).toThrow(TimingSocketError);
    }
  });

  it("ignores query-string endpoint overrides in production", () => {
    expect(resolveServerWebSocketUrlFrom({
      ...baseInput,
      search: "?serverWs=wss%3A%2F%2Fevil.example%2Fws",
    })).toBe("wss://api.example.com/ws");
  });

  it("allows only local or private development overrides", () => {
    expect(resolveServerWebSocketUrlFrom({
      ...baseInput,
      isDevelopment: true,
      search: "?serverWs=ws%3A%2F%2F192.168.0.20%3A5087%2Fws",
    })).toBe("ws://192.168.0.20:5087/ws");

    expect(resolveServerWebSocketUrlFrom({
      ...baseInput,
      isDevelopment: true,
      search: "?serverWs=wss%3A%2F%2F10.evil.example%2Fws",
    })).toBe("wss://api.example.com/ws");
  });

  it.each([
    "wss://api.example.com/other",
    "wss://api.example.com/ws?redirect=evil",
    "wss://user:pass@api.example.com/ws",
    "https://api.example.com/ws",
  ])("rejects an unsafe configured endpoint: %s", configuredUrl => {
    expect(() => resolveServerWebSocketUrlFrom({ ...baseInput, configuredUrl }))
      .toThrow(TimingSocketError);
  });
});

describe("reconnect backoff", () => {
  it("uses bounded exponential delay with deterministic jitter", () => {
    expect(computeReconnectDelayMs(1, 0.5)).toBe(500);
    expect(computeReconnectDelayMs(2, 0.5)).toBe(1_000);
    expect(computeReconnectDelayMs(10, 0.5)).toBe(15_000);
    expect(computeReconnectDelayMs(1, 0)).toBe(375);
    expect(computeReconnectDelayMs(1, 1)).toBe(625);
  });
});

describe("request lifecycle", () => {
  const originalWebSocket = globalThis.WebSocket;

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
  });

  it("times out a start request that receives no correlated response", async () => {
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    const socket = new (await import("../../src/client/src/network/TimingSocket")).TimingSocket(
      "ws://127.0.0.1:5087/ws",
      { requestTimeoutMs: 20, clockPingTimeoutMs: 100 },
    );

    await socket.connect(async () => "dev:test-player");
    await expect(socket.startRound("daily")).rejects.toMatchObject({ code: "requestTimeout" });
    socket.disconnect();
  });
});

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readyState = MockWebSocket.OPEN;
  private readonly listeners = new Map<string, Array<(event: any) => void>>();

  constructor(_url: string) {
    setTimeout(() => this.emitMessage({
      type: "hello",
      requestId: null,
      sentAtUnixMs: Date.now(),
      payload: { protocolVersion: 2, serverTimeUnixMs: Date.now() },
    }), 0);
  }

  addEventListener(type: string, listener: (event: any) => void) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  send(raw: string) {
    const request = JSON.parse(raw) as {
      type: string;
      requestId: string;
      payload: { clientTimeUnixMs?: number };
    };
    if (request.type === "authenticate") {
      setTimeout(() => this.emitMessage({
        type: "authenticated",
        requestId: request.requestId,
        sentAtUnixMs: Date.now(),
        payload: { userId: "dev-test", sessionId: "session-test" },
      }), 0);
    } else if (request.type === "ping") {
      const now = Date.now();
      setTimeout(() => this.emitMessage({
        type: "pong",
        requestId: request.requestId,
        sentAtUnixMs: now,
        payload: {
          clientTimeUnixMs: request.payload.clientTimeUnixMs,
          serverReceivedAtUnixMs: now,
          serverSentAtUnixMs: now,
        },
      }), 0);
    }
  }

  close(code = 1000, reason = "") {
    this.readyState = MockWebSocket.CLOSED;
    for (const listener of this.listeners.get("close") ?? []) listener({ code, reason });
  }

  private emitMessage(message: unknown) {
    const event = { data: JSON.stringify(message) };
    for (const listener of this.listeners.get("message") ?? []) listener(event);
  }
}
