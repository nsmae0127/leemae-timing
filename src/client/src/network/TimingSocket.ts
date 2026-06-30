import {
  isProtocolEnvelope,
  messageTypes,
  protocolVersion,
  type ErrorPayload,
  type HelloPayload,
  type LatencyProbePayload,
  type PongPayload,
  type ProtocolEnvelope,
  type ServerMessagePayloads,
  type ServerMessageType,
} from "../protocol";

type MessageListener = (payload: unknown) => void;

export class TimingSocket {
  private socket?: WebSocket;
  private requestSequence = 0;
  private readonly listeners = new Map<string, Set<MessageListener>>();
  private authenticationToken = "";
  private connectResolve?: () => void;
  private connectReject?: (error: Error) => void;
  private clockTimer?: number;
  private clockSamplesRemaining = 0;
  private clockPingOutstanding = false;
  private candidateRoundTripMs = Number.POSITIVE_INFINITY;
  private serverUnixMsAtSync = 0;
  private performanceAtSync = 0;
  private fallbackClockOffsetMs = 0;
  private readonly messageQueue: string[] = [];
  private isClosingIntentionally = false;

  constructor(private readonly url: string) {}

  get estimatedServerUnixMs(): number {
    if (this.serverUnixMsAtSync > 0) {
      return this.serverUnixMsAtSync + (performance.now() - this.performanceAtSync);
    }

    return Date.now() + this.fallbackClockOffsetMs;
  }

  async connect(authenticationToken: string): Promise<void> {
    if (this.socket?.readyState === WebSocket.OPEN) return;

    this.authenticationToken = authenticationToken;
    this.messageQueue.length = 0;
    this.isClosingIntentionally = false;
    this.socket = new WebSocket(this.url);
    this.socket.addEventListener("open", () => {
      while (this.messageQueue.length > 0) {
        const msg = this.messageQueue.shift();
        if (msg) {
          this.socket?.send(msg);
        }
      }
    });
    this.socket.addEventListener("message", event => this.handleRawMessage(event.data));
    this.socket.addEventListener("error", () => {
      this.connectReject?.(new Error("WebSocket 연결에 실패했습니다."));
    });
    this.socket.addEventListener("close", event => {
      window.clearTimeout(this.clockTimer);
      if (this.isClosingIntentionally) {
        return;
      }
      const error = new Error(`서버 연결이 종료됐습니다. (${event.code})`);
      this.connectReject?.(error);
      this.emit(messageTypes.error, { code: "connectionClosed", message: error.message });
    });

    return new Promise<void>((resolve, reject) => {
      this.connectResolve = resolve;
      this.connectReject = reject;
    });
  }

  disconnect(): void {
    window.clearTimeout(this.clockTimer);
    if (this.socket) {
      this.isClosingIntentionally = true;
      this.socket.close(1000, "Client unmounted");
      this.socket = undefined;
    }
  }

  on<TType extends ServerMessageType>(
    type: TType,
    listener: (payload: ServerMessagePayloads[TType]) => void,
  ): () => void {
    const wrapped: MessageListener = payload => listener(payload as ServerMessagePayloads[TType]);
    const listeners = this.listeners.get(type) ?? new Set<MessageListener>();
    listeners.add(wrapped);
    this.listeners.set(type, listeners);
    return () => listeners.delete(wrapped);
  }

  startRound(gameMode?: string, stageId?: number): void {
    this.send(messageTypes.startRound, { gameMode, stageId });
  }

  stopRound(roundId: string): void {
    this.send(messageTypes.stopRound, { roundId });
  }

  getBootstrap(limit = 100, leaderboardId?: string): void {
    this.send(messageTypes.getBootstrap, { leaderboardLimit: limit, leaderboardId });
  }

  getLeaderboard(limit = 100, leaderboardId?: string): void {
    this.send(messageTypes.getLeaderboard, { limit, leaderboardId });
  }

  claimShareReward(receiptToken: string): void {
    this.send(messageTypes.claimShareReward, { receiptToken });
  }

  equipTitle(achievementId: string): void {
    this.send(messageTypes.equipTitle, { achievementId });
  }

  private handleRawMessage(raw: unknown): void {
    if (typeof raw !== "string") return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.emit(messageTypes.error, {
        code: "invalidServerMessage",
        message: "서버 메시지를 해석하지 못했습니다.",
      });
      return;
    }

    if (!isProtocolEnvelope(parsed)) return;

    if (parsed.type === messageTypes.hello) {
      this.handleHello(parsed as ProtocolEnvelope<HelloPayload>);
      return;
    }

    if (parsed.type === messageTypes.authenticated) {
      this.connectResolve?.();
      this.connectResolve = undefined;
      this.connectReject = undefined;
      this.beginClockSync(7);
    } else if (parsed.type === messageTypes.latencyProbe) {
      const probe = parsed as ProtocolEnvelope<LatencyProbePayload>;
      this.send(messageTypes.latencyProbeAck, { probeId: probe.payload.probeId });
    } else if (parsed.type === messageTypes.pong) {
      this.handlePong((parsed as ProtocolEnvelope<PongPayload>).payload);
    }

    this.emit(parsed.type, parsed.payload);
  }

  private handleHello(message: ProtocolEnvelope<HelloPayload>): void {
    if (message.payload.protocolVersion !== protocolVersion) {
      const error = new Error(`지원하지 않는 프로토콜 버전 ${message.payload.protocolVersion}입니다.`);
      this.connectReject?.(error);
      this.socket?.close(4400, error.message);
      return;
    }

    this.fallbackClockOffsetMs = message.payload.serverTimeUnixMs - Date.now();
    this.send(messageTypes.authenticate, { token: this.authenticationToken });
    this.emit(messageTypes.hello, message.payload);
  }

  private beginClockSync(samples: number): void {
    window.clearTimeout(this.clockTimer);
    this.clockSamplesRemaining = samples;
    this.clockPingOutstanding = false;
    this.candidateRoundTripMs = Number.POSITIVE_INFINITY;
    this.sendClockPing();
  }

  private sendClockPing(): void {
    if (this.clockSamplesRemaining <= 0 || this.clockPingOutstanding) return;
    this.clockPingOutstanding = true;
    this.send(messageTypes.ping, { clientTimeUnixMs: Date.now() });
  }

  private handlePong(payload: PongPayload): void {
    if (!this.clockPingOutstanding) return;
    this.clockPingOutstanding = false;

    const receivedAtUnixMs = Date.now();
    const roundTripMs =
      receivedAtUnixMs - payload.clientTimeUnixMs -
      (payload.serverSentAtUnixMs - payload.serverReceivedAtUnixMs);
    const offsetMs =
      (payload.serverReceivedAtUnixMs - payload.clientTimeUnixMs +
        payload.serverSentAtUnixMs - receivedAtUnixMs) / 2;

    if (roundTripMs >= 0 && roundTripMs < 2_000 && roundTripMs < this.candidateRoundTripMs) {
      this.candidateRoundTripMs = roundTripMs;
      this.fallbackClockOffsetMs = offsetMs;
      this.serverUnixMsAtSync = receivedAtUnixMs + offsetMs;
      this.performanceAtSync = performance.now();
    }

    this.clockSamplesRemaining -= 1;
    if (this.clockSamplesRemaining > 0) {
      this.clockTimer = window.setTimeout(() => this.sendClockPing(), 100);
      return;
    }

    const refreshDelayMs = 30_000 + Math.random() * 10_000;
    this.clockTimer = window.setTimeout(() => this.beginClockSync(3), refreshDelayMs);
  }

  private send(type: string, payload: object): void {
    if (!this.socket) {
      throw new Error("서버 연결이 준비되지 않았습니다.");
    }

    const envelope: ProtocolEnvelope<object> = {
      type,
      requestId: `web-${++this.requestSequence}`,
      sentAtUnixMs: Date.now(),
      payload,
    };
    const serialized = JSON.stringify(envelope);

    if (this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(serialized);
    } else if (this.socket.readyState === WebSocket.CONNECTING) {
      this.messageQueue.push(serialized);
    } else {
      throw new Error("서버 연결이 준비되지 않았습니다.");
    }
  }

  private emit(type: string, payload: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener(payload);
  }
}

export function resolveServerWebSocketUrl(): string {
  const queryUrl = new URLSearchParams(window.location.search).get("serverWs");
  if (queryUrl) return queryUrl;

  const envUrl = import.meta.env.VITE_SERVER_WS_URL;
  if (envUrl) {
    if (window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1") {
      return envUrl.replace("127.0.0.1", window.location.hostname).replace("localhost", window.location.hostname);
    }
    return envUrl;
  }

  if (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") {
    return "ws://127.0.0.1:5087/ws";
  }

  const isLocalIp =
    window.location.hostname.startsWith("192.168.") ||
    window.location.hostname.startsWith("10.") ||
    window.location.hostname.startsWith("172.");

  if (isLocalIp) {
    return `ws://${window.location.hostname}:5087/ws`;
  }

  const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${window.location.host}/ws`;
}

export type { ErrorPayload };
