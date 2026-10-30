import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeReconnectDelayMs,
  resolveServerWebSocketUrlFrom,
  TimingSocket,
  TimingSocketError,
  validateProductionWebSocketUrl,
} from "../../src/client/src/network/TimingSocket";
import type {
  ClaimAdRewardPayload,
  ClaimShareRewardPayload,
} from "../../src/client/src/protocol";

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
    vi.restoreAllMocks();
    globalThis.WebSocket = originalWebSocket;
    MockWebSocket.reset();
  });

  it("synchronizes using elapsed time even when the device wall clock changes during every probe", async () => {
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    const realNow = Date.now.bind(Date);
    const wallClock = vi.spyOn(Date, "now");
    MockWebSocket.pingHandler = (transport, request) => {
      const serverNow = realNow();
      wallClock.mockReturnValue(Number(request.payload.clientTimeUnixMs) - 60_000);
      transport.respondToPing(request, serverNow);
    };
    const socket = new TimingSocket("ws://127.0.0.1:5087/ws", reconnectTestOptions());
    try {
      await socket.connect("dev:clock-player");
      expect(socket.clockSynchronized).toBe(true);
      expect(Math.abs(socket.estimatedServerUnixMs - realNow())).toBeLessThan(50);
    } finally { socket.disconnect(); }
  });

  it("shares initial synchronization with a concurrent refresh", async () => {
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    const socket = new TimingSocket("ws://127.0.0.1:5087/ws", reconnectTestOptions());
    try {
      const connecting = socket.connect("dev:clock-player");
      await vi.waitFor(() => expect(MockWebSocket.pingRequests.length).toBeGreaterThan(0));
      await expect(socket.refreshClockSync()).resolves.toBe(true);
      await connecting;
      expect(MockWebSocket.pingRequests).toHaveLength(3);
    } finally { socket.disconnect(); }
  });

  it("automatically replaces an OPEN socket that stopped replying to clock probes", async () => {
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    const socket = new TimingSocket("ws://127.0.0.1:5087/ws", { ...reconnectTestOptions(), clockPingTimeoutMs: 20 });
    const onError = vi.fn();
    socket.on("error", onError);
    try {
      await socket.connect("dev:clock-player");
      const stale = MockWebSocket.instances[0];
      MockWebSocket.pingHandler = (transport, request) => {
        if (transport !== stale) transport.respondToPing(request);
      };
      await expect(socket.ensureClockSynchronized()).resolves.toBe(true);
      expect(stale.readyState).toBe(MockWebSocket.CLOSED);
      expect(MockWebSocket.instances).toHaveLength(2);
      expect(socket.connectionState).toBe("connected");
      expect(onError).not.toHaveBeenCalled();
    } finally { socket.disconnect(); }
  });

  it("does not let an abandoned background refresh mark the resumed connection unsynchronized", async () => {
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    const socket = new TimingSocket("ws://127.0.0.1:5087/ws", reconnectTestOptions());
    try {
      await socket.connect("dev:clock-player");
      MockWebSocket.pingHandler = () => undefined;
      const backgroundRefresh = socket.ensureClockSynchronized();
      socket.disconnect();
      MockWebSocket.pingHandler = undefined;
      await socket.retryNow();
      await expect(backgroundRefresh).resolves.toBe(false);
      expect(socket.clockSynchronized).toBe(true);
      expect(MockWebSocket.instances).toHaveLength(2);
    } finally { socket.disconnect(); }
  });

  it("does not permit gameplay when the replacement connection also cannot synchronize", async () => {
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    const socket = new TimingSocket("ws://127.0.0.1:5087/ws", { ...reconnectTestOptions(), clockPingTimeoutMs: 20 });
    try {
      await socket.connect("dev:clock-player");
      MockWebSocket.pingHandler = () => undefined;
      await expect(socket.ensureClockSynchronized()).rejects.toMatchObject({ code: "clockSyncTimeout", retryable: true });
      expect(socket.clockSynchronized).toBe(false);
    } finally { socket.disconnect(); }
  });

  it("times out a start request that receives no correlated response", async () => {
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    const socket = new TimingSocket(
      "ws://127.0.0.1:5087/ws",
      { requestTimeoutMs: 20, clockPingTimeoutMs: 100 },
    );

    await socket.connect(async () => "dev:test-player");
    await expect(socket.startRound("daily")).rejects.toMatchObject({ code: "requestTimeout" });
    socket.disconnect();
  });

  it("waits for the current transport to reconnect before claiming a share reward", async () => {
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    const socket = new TimingSocket(
      "ws://127.0.0.1:5087/ws",
      reconnectTestOptions(),
    );

    await socket.connect(async () => "dev:test-player");
    MockWebSocket.instances[0]?.serverClose();

    const result = await socket.claimShareRewardWhenConnected(shareClaim, { timeoutMs: 2_000 });

    expect(result).toEqual({
      dayId: "20260719",
      remainingTickets: 1,
      ticketsGranted: 1,
      shareBonusTicketsGrantedToday: 1,
    });
    expect(MockWebSocket.instances).toHaveLength(2);
    expect(MockWebSocket.claimRequests).toHaveLength(1);
    expect(MockWebSocket.claimRequests[0]?.payload).toEqual(shareClaim);
    socket.disconnect();
  });

  it("retries the same idempotent claim once when the response is lost with the connection", async () => {
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    MockWebSocket.claimHandler = (transport, request, claimAttempt) => {
      if (claimAttempt === 1) {
        setTimeout(() => transport.serverClose(), 0);
        return;
      }
      transport.respondToClaim(request);
    };
    const socket = new TimingSocket(
      "ws://127.0.0.1:5087/ws",
      reconnectTestOptions(),
    );

    await socket.connect(async () => "dev:test-player");
    await expect(
      socket.claimShareRewardWhenConnected(shareClaim, { timeoutMs: 2_000 }),
    ).resolves.toMatchObject({ remainingTickets: 1 });

    expect(MockWebSocket.claimRequests).toHaveLength(2);
    expect(MockWebSocket.claimRequests.map(request => request.payload))
      .toEqual([shareClaim, shareClaim]);
    socket.disconnect();
  });

  it("does not send a share reward claim more than twice after repeated connection loss", async () => {
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    MockWebSocket.claimHandler = transport => {
      setTimeout(() => transport.serverClose(), 0);
    };
    const socket = new TimingSocket(
      "ws://127.0.0.1:5087/ws",
      reconnectTestOptions(),
    );

    await socket.connect(async () => "dev:test-player");
    await expect(
      socket.claimShareRewardWhenConnected(shareClaim, { timeoutMs: 2_000 }),
    ).rejects.toMatchObject({ code: "connectionClosed", retryable: true });

    expect(MockWebSocket.claimRequests).toHaveLength(2);
    socket.disconnect();
  });

  it("bounds reconnect waiting and leaves the claim available to the caller for a later retry", async () => {
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    const socket = new TimingSocket(
      "ws://127.0.0.1:5087/ws",
      {
        ...reconnectTestOptions(),
        initialReconnectDelayMs: 1_000,
        maximumReconnectDelayMs: 1_000,
      },
    );

    await socket.connect(async () => "dev:test-player");
    MockWebSocket.instances[0]?.serverClose();

    await expect(
      socket.claimShareRewardWhenConnected(shareClaim, { timeoutMs: 20 }),
    ).rejects.toMatchObject({ code: "shareRewardClaimTimeout", retryable: true });
    expect(MockWebSocket.claimRequests).toHaveLength(0);
    expect(shareClaim.claimId).toBe("0123456789abcdef0123456789abcdef");
    socket.disconnect();
  });

  it("waits for the current transport to reconnect before claiming an ad reward", async () => {
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    const socket = new TimingSocket(
      "ws://127.0.0.1:5087/ws",
      reconnectTestOptions(),
    );

    await socket.connect(async () => "dev:test-player");
    MockWebSocket.instances[0]?.serverClose();

    const result = await socket.claimAdRewardWhenConnected(adClaim, { timeoutMs: 2_000 });

    expect(result).toEqual({
      dayId: "20260719",
      remainingTickets: 1,
      adBonusTicketsGrantedToday: 1,
    });
    expect(MockWebSocket.instances).toHaveLength(2);
    expect(MockWebSocket.adClaimRequests).toHaveLength(1);
    expect(MockWebSocket.adClaimRequests[0]?.payload).toEqual(adClaim);
    socket.disconnect();
  });

  it("retries the same idempotent ad claim once when its response is lost", async () => {
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    MockWebSocket.adClaimHandler = (transport, request, claimAttempt) => {
      if (claimAttempt === 1) {
        setTimeout(() => transport.serverClose(), 0);
        return;
      }
      transport.respondToAdClaim(request);
    };
    const socket = new TimingSocket(
      "ws://127.0.0.1:5087/ws",
      reconnectTestOptions(),
    );

    await socket.connect(async () => "dev:test-player");
    await expect(
      socket.claimAdRewardWhenConnected(adClaim, { timeoutMs: 2_000 }),
    ).resolves.toMatchObject({ remainingTickets: 1 });

    expect(MockWebSocket.adClaimRequests).toHaveLength(2);
    expect(MockWebSocket.adClaimRequests.map(request => request.payload))
      .toEqual([adClaim, adClaim]);
    socket.disconnect();
  });

  it("does not send an ad reward claim more than twice after repeated connection loss", async () => {
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    MockWebSocket.adClaimHandler = transport => {
      setTimeout(() => transport.serverClose(), 0);
    };
    const socket = new TimingSocket(
      "ws://127.0.0.1:5087/ws",
      reconnectTestOptions(),
    );

    await socket.connect(async () => "dev:test-player");
    await expect(
      socket.claimAdRewardWhenConnected(adClaim, { timeoutMs: 2_000 }),
    ).rejects.toMatchObject({ code: "connectionClosed", retryable: true });

    expect(MockWebSocket.adClaimRequests).toHaveLength(2);
    socket.disconnect();
  });

  it("uses an ad-specific timeout while preserving the claim for a later retry", async () => {
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    const socket = new TimingSocket(
      "ws://127.0.0.1:5087/ws",
      {
        ...reconnectTestOptions(),
        initialReconnectDelayMs: 1_000,
        maximumReconnectDelayMs: 1_000,
      },
    );

    await socket.connect(async () => "dev:test-player");
    MockWebSocket.instances[0]?.serverClose();

    await expect(
      socket.claimAdRewardWhenConnected(adClaim, { timeoutMs: 20 }),
    ).rejects.toMatchObject({ code: "adRewardClaimTimeout", retryable: true });
    expect(MockWebSocket.adClaimRequests).toHaveLength(0);
    expect(adClaim.claimId).toBe("fedcba9876543210fedcba9876543210");
    socket.disconnect();
  });
});

const shareClaim = {
  source: "contactsViral",
  dayId: "20260719",
  claimId: "0123456789abcdef0123456789abcdef",
  receiptToken: "contacts-viral:0123456789abcdef0123456789abcdef",
  rewardAmount: 1,
  rewardUnit: "랭킹 티켓",
} satisfies ClaimShareRewardPayload;

const adClaim = {
  dayId: "20260719",
  claimId: "fedcba9876543210fedcba9876543210",
  receiptToken: "ait-rewarded-ad:fedcba9876543210fedcba9876543210",
  adGroupId: "ait-ad-test-rewarded-id",
  rewardAmount: 1,
  rewardUnit: "랭킹전 티켓",
} satisfies ClaimAdRewardPayload;

function reconnectTestOptions() {
  return {
    requestTimeoutMs: 500,
    clockPingTimeoutMs: 100,
    initialReconnectDelayMs: 1,
    maximumReconnectDelayMs: 1,
    reconnectJitterRatio: 0,
    random: () => 0.5,
  };
}

interface MockRequest {
  type: string;
  requestId: string;
  payload: Record<string, unknown>;
}

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  static instances: MockWebSocket[] = [];
  static claimRequests: MockRequest[] = [];
  static adClaimRequests: MockRequest[] = [];
  static pingRequests: MockRequest[] = [];
  static pingHandler?: (transport: MockWebSocket, request: MockRequest) => void;
  static claimHandler?: (
    transport: MockWebSocket,
    request: MockRequest,
    claimAttempt: number,
  ) => void;
  static adClaimHandler?: (
    transport: MockWebSocket,
    request: MockRequest,
    claimAttempt: number,
  ) => void;

  readyState = MockWebSocket.OPEN;
  private readonly listeners = new Map<string, Array<(event: any) => void>>();

  constructor(_url: string) {
    MockWebSocket.instances.push(this);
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
    const request = JSON.parse(raw) as MockRequest;
    if (request.type === "authenticate") {
      setTimeout(() => this.emitMessage({
        type: "authenticated",
        requestId: request.requestId,
        sentAtUnixMs: Date.now(),
        payload: { userId: "dev-test", sessionId: "session-test" },
      }), 0);
    } else if (request.type === "ping") {
      MockWebSocket.pingRequests.push(request);
      if (MockWebSocket.pingHandler) MockWebSocket.pingHandler(this, request);
      else this.respondToPing(request);
    } else if (request.type === "claimShareReward") {
      MockWebSocket.claimRequests.push(request);
      if (MockWebSocket.claimHandler) {
        MockWebSocket.claimHandler(this, request, MockWebSocket.claimRequests.length);
      } else {
        this.respondToClaim(request);
      }
    } else if (request.type === "claimAdReward") {
      MockWebSocket.adClaimRequests.push(request);
      if (MockWebSocket.adClaimHandler) {
        MockWebSocket.adClaimHandler(this, request, MockWebSocket.adClaimRequests.length);
      } else {
        this.respondToAdClaim(request);
      }
    }
  }

  close(code = 1000, reason = "") {
    this.readyState = MockWebSocket.CLOSED;
    for (const listener of this.listeners.get("close") ?? []) listener({ code, reason });
  }

  serverClose(code = 1006, reason = "") {
    if (this.readyState === MockWebSocket.CLOSED) return;
    this.readyState = MockWebSocket.CLOSED;
    for (const listener of this.listeners.get("close") ?? []) listener({ code, reason });
  }

  respondToPing(request: MockRequest, serverNow = Date.now()) {
    setTimeout(() => this.emitMessage({
      type: "pong", requestId: request.requestId, sentAtUnixMs: serverNow,
      payload: {
        clientTimeUnixMs: request.payload.clientTimeUnixMs,
        serverReceivedAtUnixMs: serverNow, serverSentAtUnixMs: serverNow,
      },
    }), 0);
  }

  respondToClaim(request: MockRequest) {
    setTimeout(() => this.emitMessage({
      type: "shareRewardGranted",
      requestId: request.requestId,
      sentAtUnixMs: Date.now(),
      payload: {
        dayId: "20260719",
        remainingTickets: 1,
        ticketsGranted: 1,
        shareBonusTicketsGrantedToday: 1,
      },
    }), 0);
  }

  respondToAdClaim(request: MockRequest) {
    setTimeout(() => this.emitMessage({
      type: "adRewardGranted",
      requestId: request.requestId,
      sentAtUnixMs: Date.now(),
      payload: {
        dayId: "20260719",
        remainingTickets: 1,
        adBonusTicketsGrantedToday: 1,
      },
    }), 0);
  }

  static reset() {
    MockWebSocket.instances = [];
    MockWebSocket.claimRequests = [];
    MockWebSocket.adClaimRequests = [];
    MockWebSocket.pingRequests = [];
    MockWebSocket.pingHandler = undefined;
    MockWebSocket.claimHandler = undefined;
    MockWebSocket.adClaimHandler = undefined;
  }

  private emitMessage(message: unknown) {
    const event = { data: JSON.stringify(message) };
    for (const listener of this.listeners.get("message") ?? []) listener(event);
  }
}
