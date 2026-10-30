import {
  messageTypes,
  parseServerMessageEnvelope,
  protocolVersion,
  type AuthenticatedPayload,
  type AuthenticatePayload,
  type ClaimAdRewardPayload,
  type ClaimShareRewardPayload,
  type ErrorPayload,
  type HelloPayload,
  type LatencyProbePayload,
  type PongPayload,
  type ProtocolEnvelope,
  type ServerMessageEnvelope,
  type ServerMessagePayloads,
  type ServerMessageType,
} from "../protocol";
import { recordClientTelemetry } from "../telemetry";
import { isIosApp } from "../platform/runtime";

type MessageListener = (payload: unknown) => void;
type ConnectionListener = (snapshot: TimingSocketConnectionSnapshot) => void;
type AuthenticationTokenProvider = () => Promise<string>;
type Timer = ReturnType<typeof setTimeout>;

export type TimingSocketConnectionState = "connecting" | "connected" | "reconnecting" | "offline";

export interface TimingSocketConnectionSnapshot {
  state: TimingSocketConnectionState;
  clockSynchronized: boolean;
  reconnectAttempt: number;
}

export interface TimingSocketOptions {
  authenticationTimeoutMs?: number;
  connectionTimeoutMs?: number;
  requestTimeoutMs?: number;
  clockPingTimeoutMs?: number;
  initialReconnectDelayMs?: number;
  maximumReconnectDelayMs?: number;
  reconnectJitterRatio?: number;
  random?: () => number;
}

export interface ShareRewardClaimOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

export type AdRewardClaimOptions = ShareRewardClaimOptions;

interface ResolvedTimingSocketOptions {
  authenticationTimeoutMs: number;
  connectionTimeoutMs: number;
  requestTimeoutMs: number;
  clockPingTimeoutMs: number;
  initialReconnectDelayMs: number;
  maximumReconnectDelayMs: number;
  reconnectJitterRatio: number;
  random: () => number;
}

interface PendingRequest {
  expectedType: ServerMessageType;
  resolve: (payload: unknown) => void;
  reject: (error: Error) => void;
  timeout: Timer;
}

export class TimingSocketError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly retryable: boolean,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "TimingSocketError";
  }
}

const defaultOptions: ResolvedTimingSocketOptions = {
  authenticationTimeoutMs: 20_000,
  connectionTimeoutMs: 10_000,
  requestTimeoutMs: 8_000,
  clockPingTimeoutMs: 1_500,
  initialReconnectDelayMs: 500,
  maximumReconnectDelayMs: 15_000,
  reconnectJitterRatio: 0.25,
  random: Math.random,
};

const terminalCloseCodes = new Set([4400, 4401, 4403, 4409]);
const defaultShareRewardClaimTimeoutMs = 20_000;
const defaultAdRewardClaimTimeoutMs = 20_000;

export class TimingSocket {
  private socket?: WebSocket;
  private requestSequence = 0;
  private readonly listeners = new Map<string, Set<MessageListener>>();
  private readonly connectionListeners = new Set<ConnectionListener>();
  private readonly pendingRequests = new Map<string, PendingRequest>();
  private authenticationTokenProvider?: AuthenticationTokenProvider;
  private connectionStateValue: TimingSocketConnectionState = "offline";
  private clockSynchronizedValue = false;
  private candidateRoundTripMs = Number.POSITIVE_INFINITY;
  private serverUnixMsAtSync = 0;
  private performanceAtSync = 0;
  private fallbackClockOffsetMs = 0;
  private connectionTimer?: Timer;
  private reconnectTimer?: Timer;
  private clockRefreshTimer?: Timer;
  private clockSyncPromise?: Promise<boolean>;
  private clockSyncGeneration = 0;
  private reconnectAttempt = 0;
  private generation = 0;
  private closedGeneration = 0;
  private shouldReconnect = false;
  private initialClockSyncStarted = false;
  private attemptResolve?: () => void;
  private attemptReject?: (error: Error) => void;
  private attemptPromise?: Promise<void>;
  private readonly options: ResolvedTimingSocketOptions;

  constructor(private readonly url: string, options: TimingSocketOptions = {}) {
    this.options = { ...defaultOptions, ...options };
  }

  get estimatedServerUnixMs(): number {
    if (this.serverUnixMsAtSync > 0) {
      return this.serverUnixMsAtSync + (performance.now() - this.performanceAtSync);
    }
    return Date.now() + this.fallbackClockOffsetMs;
  }

  get connectionState(): TimingSocketConnectionState {
    return this.connectionStateValue;
  }

  get clockSynchronized(): boolean {
    return this.clockSynchronizedValue;
  }

  connect(authentication: string | AuthenticationTokenProvider): Promise<void> {
    this.authenticationTokenProvider = typeof authentication === "string"
      ? async () => authentication
      : authentication;
    this.shouldReconnect = true;
    this.reconnectAttempt = 0;
    this.clearReconnectTimer();

    if (this.connectionStateValue === "connected" && this.socket?.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    if (this.attemptPromise) return this.attemptPromise;

    return this.openConnection(false);
  }

  retryNow(): Promise<void> {
    if (!this.authenticationTokenProvider) {
      return Promise.reject(new TimingSocketError(
        "인증 정보가 준비되지 않았습니다.",
        "authenticationUnavailable",
        false,
      ));
    }

    this.shouldReconnect = true;
    this.reconnectAttempt = 0;
    this.clearReconnectTimer();
    this.generation += 1;
    this.clearConnectionTimer();
    const retryError = new TimingSocketError("연결을 다시 시도합니다.", "manualReconnect", true);
    this.rejectAllPending(retryError);
    this.rejectAttempt(retryError);
    if (this.socket) {
      const socket = this.socket;
      this.socket = undefined;
      socket.close(1000, "Manual reconnect");
    }
    return this.openConnection(false);
  }

  disconnect(): void {
    this.shouldReconnect = false;
    this.generation += 1;
    this.clearAllTimers();
    this.rejectAllPending(new TimingSocketError(
      "서버 연결이 종료되었습니다.",
      "connectionClosed",
      false,
    ));
    this.rejectAttempt(new TimingSocketError(
      "서버 연결이 종료되었습니다.",
      "connectionClosed",
      false,
    ));

    const socket = this.socket;
    this.socket = undefined;
    if (socket && socket.readyState < WebSocket.CLOSING) {
      socket.close(1000, "Client unmounted");
    }
    this.setClockSynchronized(false);
    this.setConnectionState("offline");
  }

  onConnectionState(listener: ConnectionListener): () => void {
    this.connectionListeners.add(listener);
    listener(this.connectionSnapshot());
    return () => this.connectionListeners.delete(listener);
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

  startRound(gameMode?: string, stageId?: number): Promise<ServerMessagePayloads["roundStarted"]> {
    return this.request(messageTypes.startRound, { gameMode, stageId }, messageTypes.roundStarted);
  }

  stopRound(roundId: string): Promise<ServerMessagePayloads["roundResult"]> {
    return this.request(messageTypes.stopRound, { roundId }, messageTypes.roundResult);
  }

  getBootstrap(limit = 100, leaderboardId?: string): Promise<ServerMessagePayloads["bootstrap"]> {
    return this.request(
      messageTypes.getBootstrap,
      { leaderboardLimit: limit, leaderboardId },
      messageTypes.bootstrap,
      12_000,
    );
  }

  getLeaderboard(limit = 100, leaderboardId?: string, offset = 0,
    liveOptions?: { live: boolean; previousPeriod?: boolean; knownRevision?: string }): Promise<ServerMessagePayloads["leaderboard"]> {
    return this.request(
      messageTypes.getLeaderboard,
      { limit, leaderboardId, offset, ...liveOptions },
      messageTypes.leaderboard,
      12_000,
    );
  }

  claimShareReward(claim: ClaimShareRewardPayload): Promise<ServerMessagePayloads["shareRewardGranted"]> {
    return this.request(
      messageTypes.claimShareReward,
      claim,
      messageTypes.shareRewardGranted,
    );
  }

  claimAdReward(claim: ClaimAdRewardPayload): Promise<ServerMessagePayloads["adRewardGranted"]> {
    return this.request(
      messageTypes.claimAdReward,
      claim,
      messageTypes.adRewardGranted,
    );
  }

  async claimShareRewardWhenConnected(
    claim: ClaimShareRewardPayload,
    options: ShareRewardClaimOptions = {},
  ): Promise<ServerMessagePayloads["shareRewardGranted"]> {
    const timeoutMs = Math.max(1, options.timeoutMs ?? defaultShareRewardClaimTimeoutMs);
    const deadlineUnixMs = Date.now() + timeoutMs;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await this.waitForConnected(deadlineUnixMs, options.signal);
      throwIfAborted(options.signal);

      const remainingMs = deadlineUnixMs - Date.now();
      if (remainingMs <= 0) throw createShareRewardClaimTimeoutError();

      try {
        return await this.request(
          messageTypes.claimShareReward,
          claim,
          messageTypes.shareRewardGranted,
          Math.min(this.options.requestTimeoutMs, remainingMs),
        );
      } catch (error) {
        if (!(error instanceof TimingSocketError) || !error.retryable || attempt > 0) {
          throw error;
        }
        if (Date.now() >= deadlineUnixMs) throw createShareRewardClaimTimeoutError();
      }
    }

    throw createShareRewardClaimTimeoutError();
  }

  async claimAdRewardWhenConnected(
    claim: ClaimAdRewardPayload,
    options: AdRewardClaimOptions = {},
  ): Promise<ServerMessagePayloads["adRewardGranted"]> {
    const timeoutMs = Math.max(1, options.timeoutMs ?? defaultAdRewardClaimTimeoutMs);
    const deadlineUnixMs = Date.now() + timeoutMs;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await this.waitForConnected(
        deadlineUnixMs,
        options.signal,
        createAdRewardClaimTimeoutError,
        createAdRewardClaimAbortError,
      );
      throwIfAborted(options.signal, createAdRewardClaimAbortError);

      const remainingMs = deadlineUnixMs - Date.now();
      if (remainingMs <= 0) throw createAdRewardClaimTimeoutError();

      try {
        return await this.request(
          messageTypes.claimAdReward,
          claim,
          messageTypes.adRewardGranted,
          Math.min(this.options.requestTimeoutMs, remainingMs),
        );
      } catch (error) {
        if (!(error instanceof TimingSocketError) || !error.retryable || attempt > 0) {
          throw error;
        }
        if (Date.now() >= deadlineUnixMs) throw createAdRewardClaimTimeoutError();
      }
    }

    throw createAdRewardClaimTimeoutError();
  }

  equipTitle(achievementId: string): Promise<ServerMessagePayloads["titleEquipped"]> {
    return this.request(messageTypes.equipTitle, { achievementId }, messageTypes.titleEquipped);
  }

  async refreshClockSync(): Promise<boolean> {
    if (this.clockSyncPromise && this.clockSyncGeneration === this.generation) return this.clockSyncPromise;
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      this.setClockSynchronized(false);
      return false;
    }

    const generation = this.generation;
    const synchronize = async () => {
      const synchronized = await this.collectClockSamples(3, generation);
      if (generation !== this.generation || !this.shouldReconnect) return false;
      this.setClockSynchronized(synchronized);
      this.scheduleClockRefresh(synchronized ? undefined : 5_000);
      return synchronized;
    };
    this.clockSyncGeneration = generation;
    const pending = synchronize().finally(() => {
      if (this.clockSyncPromise === pending) this.clockSyncPromise = undefined;
    });
    this.clockSyncPromise = pending;
    return pending;
  }

  async ensureClockSynchronized(): Promise<boolean> {
    const generation = this.generation;
    if (await this.refreshClockSync()) return true;
    if (generation !== this.generation || !this.shouldReconnect) return false;
    if (this.connectionStateValue !== "connected") return false;

    // iOS can leave a suspended WebSocket looking OPEN even though it no
    // longer receives replies. Establish a fresh authenticated connection
    // instead of asking the player to retry the same dead transport.
    await this.retryNow();
    return this.clockSynchronizedValue;
  }

  private async openConnection(isReconnect: boolean): Promise<void> {
    if (!this.authenticationTokenProvider) {
      throw new TimingSocketError("인증 정보가 준비되지 않았습니다.", "authenticationUnavailable", false);
    }
    if (this.attemptPromise) return this.attemptPromise;

    const generation = ++this.generation;
    this.clearClockRefreshTimer();
    this.closedGeneration = 0;
    this.initialClockSyncStarted = false;
    this.setClockSynchronized(false);
    this.setConnectionState(isReconnect ? "reconnecting" : "connecting");

    this.attemptPromise = new Promise<void>((resolve, reject) => {
      this.attemptResolve = resolve;
      this.attemptReject = reject;
    });
    const attempt = this.attemptPromise;

    let authenticationToken: string;
    try {
      authenticationToken = await withTimeout(
        this.authenticationTokenProvider(),
        this.options.authenticationTimeoutMs,
        new TimingSocketError("로그인 시간이 초과되었습니다.", "authenticationTimeout", true),
      );
      if (!authenticationToken.trim()) {
        throw new TimingSocketError("인증 토큰이 비어 있습니다.", "authenticationUnavailable", false);
      }
    } catch (error) {
      if (generation !== this.generation) return attempt;
      const normalized = normalizeConnectionError(error, "로그인 정보를 가져오지 못했습니다.");
      this.failWithoutSocket(normalized);
      return attempt;
    }

    if (generation !== this.generation || !this.shouldReconnect) return attempt;

    const socket = new WebSocket(this.url);
    this.socket = socket;
    recordClientTelemetry("connection_open", { reconnect: isReconnect, attempt: this.reconnectAttempt });

    this.connectionTimer = setTimeout(() => {
      this.closeTransport(
        generation,
        new TimingSocketError("서버 연결 시간이 초과되었습니다.", "connectionTimeout", true),
        4000,
      );
    }, this.options.connectionTimeoutMs);

    socket.addEventListener("message", event => {
      if (generation === this.generation) this.handleRawMessage(event.data, authenticationToken, generation);
    });
    socket.addEventListener("error", () => {
      if (generation === this.generation) {
        this.closeTransport(
          generation,
          new TimingSocketError("WebSocket 연결에 실패했습니다.", "connectionError", true),
          4001,
        );
      }
    });
    socket.addEventListener("close", event => {
      if (generation === this.generation) this.handleTransportClosed(generation, event.code, event.reason);
    });

    return attempt;
  }

  private handleRawMessage(raw: unknown, authenticationToken: string, generation: number): void {
    if (typeof raw !== "string") {
      this.handleInvalidServerMessage(generation);
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.handleInvalidServerMessage(generation);
      return;
    }

    const message = parseServerMessageEnvelope(parsed);
    if (!message) {
      this.handleInvalidServerMessage(generation);
      return;
    }

    if (message.type === messageTypes.hello) {
      this.handleHello(message as ProtocolEnvelope<HelloPayload>, authenticationToken, generation);
      return;
    }

    if (message.type === messageTypes.latencyProbe) {
      const probe = message as ProtocolEnvelope<LatencyProbePayload>;
      this.sendNotification(messageTypes.latencyProbeAck, { probeId: probe.payload.probeId });
    }

    this.resolvePendingRequest(message);

    if (message.type === messageTypes.authenticated && !this.initialClockSyncStarted) {
      this.initialClockSyncStarted = true;
      void this.completeInitialClockSync(generation);
    }

    this.emit(message.type, message.payload);
  }

  private handleHello(
    message: ProtocolEnvelope<HelloPayload>,
    authenticationToken: string,
    generation: number,
  ): void {
    if (message.payload.protocolVersion !== protocolVersion) {
      this.closeTransport(
        generation,
        new TimingSocketError(
          `지원하지 않는 프로토콜 버전 ${message.payload.protocolVersion}입니다.`,
          "protocolVersionMismatch",
          false,
        ),
        4400,
      );
      return;
    }

    this.fallbackClockOffsetMs = message.payload.serverTimeUnixMs - Date.now();
    void this.request(
      messageTypes.authenticate,
      { token: authenticationToken, ...(isIosApp ? { iosRewardTickets: true } : {}) } satisfies AuthenticatePayload,
      messageTypes.authenticated,
      this.options.connectionTimeoutMs,
    ).catch(error => {
      if (generation !== this.generation) return;
      const normalized = normalizeConnectionError(error, "서버 인증에 실패했습니다.");
      this.closeTransport(generation, normalized, normalized.retryable ? 4002 : 4401);
    });
    this.emit(messageTypes.hello, message.payload);
  }

  private async completeInitialClockSync(generation: number): Promise<void> {
    const synchronized = await this.refreshClockSync();
    if (generation !== this.generation) return;
    if (!synchronized) {
      this.closeTransport(
        generation,
        new TimingSocketError("서버 시간 동기화에 실패했습니다.", "clockSyncTimeout", true),
        4003,
      );
      return;
    }

    this.setClockSynchronized(true);
    this.clearConnectionTimer();
    this.reconnectAttempt = 0;
    this.setConnectionState("connected");
    this.resolveAttempt();
    this.scheduleClockRefresh();
    recordClientTelemetry("connection_ready", { roundTripMs: roundMetric(this.candidateRoundTripMs) });
  }

  private async collectClockSamples(sampleCount: number, generation: number): Promise<boolean> {
    let accepted = 0;
    this.candidateRoundTripMs = Number.POSITIVE_INFINITY;

    for (let index = 0; index < sampleCount; index += 1) {
      if (generation !== this.generation || !this.socket || this.socket.readyState !== WebSocket.OPEN) break;
      const clientTimeUnixMs = Date.now();
      const sentAtPerformanceMs = performance.now();
      try {
        const payload = await this.request(
          messageTypes.ping,
          { clientTimeUnixMs },
          messageTypes.pong,
          this.options.clockPingTimeoutMs,
        ) as PongPayload;
        if (generation !== this.generation) break;
        const receivedAtPerformanceMs = performance.now();
        const serverProcessingMs = payload.serverSentAtUnixMs - payload.serverReceivedAtUnixMs;
        const networkElapsedMs = receivedAtPerformanceMs - sentAtPerformanceMs - serverProcessingMs;
        // Device wall-clock correction must not invalidate every sample.
        // Server timestamps have millisecond precision, so tolerate only
        // their rounding error when subtracting server processing time.
        if (payload.clientTimeUnixMs === clientTimeUnixMs && serverProcessingMs >= 0 &&
          networkElapsedMs >= -1 && networkElapsedMs < 2_000) {
          const roundTripMs = Math.max(0, networkElapsedMs);
          accepted += 1;
          if (roundTripMs < this.candidateRoundTripMs) {
            this.candidateRoundTripMs = roundTripMs;
            this.serverUnixMsAtSync = payload.serverSentAtUnixMs + roundTripMs / 2;
            this.fallbackClockOffsetMs = this.serverUnixMsAtSync - Date.now();
            this.performanceAtSync = receivedAtPerformanceMs;
          }
        }
      } catch {
        // A later sample may still establish a trustworthy clock estimate.
      }

      if (index + 1 < sampleCount) {
        await delay(100);
      }
    }

    recordClientTelemetry("clock_sync", {
      acceptedSamples: accepted,
      requestedSamples: sampleCount,
      roundTripMs: roundMetric(this.candidateRoundTripMs),
    });
    return accepted > 0;
  }

  private request<TResponseType extends ServerMessageType>(
    type: string,
    payload: object,
    expectedType: TResponseType,
    timeoutMs = this.options.requestTimeoutMs,
  ): Promise<ServerMessagePayloads[TResponseType]> {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new TimingSocketError(
        "서버 연결이 준비되지 않았습니다.",
        "connectionUnavailable",
        true,
      ));
    }

    const requestId = `web-${++this.requestSequence}`;
    const envelope: ProtocolEnvelope<object> = {
      type,
      requestId,
      sentAtUnixMs: Date.now(),
      payload,
    };

    return new Promise<ServerMessagePayloads[TResponseType]>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingRequests.delete(requestId);
        reject(new TimingSocketError(
          "서버 응답 시간이 초과되었습니다.",
          "requestTimeout",
          true,
          requestId,
        ));
      }, timeoutMs);

      this.pendingRequests.set(requestId, {
        expectedType,
        resolve: value => resolve(value as ServerMessagePayloads[TResponseType]),
        reject,
        timeout,
      });

      try {
        this.socket?.send(JSON.stringify(envelope));
      } catch (error) {
        clearTimeout(timeout);
        this.pendingRequests.delete(requestId);
        reject(normalizeConnectionError(error, "요청을 전송하지 못했습니다."));
      }
    });
  }

  private sendNotification(type: string, payload: object): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    const envelope: ProtocolEnvelope<object> = {
      type,
      requestId: `web-${++this.requestSequence}`,
      sentAtUnixMs: Date.now(),
      payload,
    };
    this.socket.send(JSON.stringify(envelope));
  }

  private resolvePendingRequest(message: ServerMessageEnvelope): void {
    const requestId = message.requestId ?? undefined;
    if (!requestId) return;
    const pending = this.pendingRequests.get(requestId);
    if (!pending) return;

    clearTimeout(pending.timeout);
    this.pendingRequests.delete(requestId);
    if (message.type === messageTypes.error) {
      const payload = message.payload as ErrorPayload;
      pending.reject(new TimingSocketError(payload.message, payload.code, false, requestId));
      return;
    }
    if (message.type !== pending.expectedType) {
      pending.reject(new TimingSocketError(
        `예상하지 못한 서버 응답(${message.type})을 받았습니다.`,
        "unexpectedResponse",
        false,
        requestId,
      ));
      return;
    }
    pending.resolve(message.payload);
  }

  private handleInvalidServerMessage(generation: number): void {
    const error = new TimingSocketError(
      "서버 메시지 형식이 올바르지 않습니다.",
      "invalidServerMessage",
      false,
    );
    this.emit(messageTypes.error, { code: error.code, message: error.message });
    this.closeTransport(generation, error, 4400);
  }

  private closeTransport(generation: number, error: TimingSocketError, closeCode: number): void {
    if (generation !== this.generation || this.closedGeneration === generation) return;
    const socket = this.socket;
    this.handleTransportFailure(generation, error, closeCode);
    if (socket && socket.readyState < WebSocket.CLOSING) {
      socket.close(closeCode, error.message.slice(0, 120));
    }
  }

  private handleTransportClosed(generation: number, closeCode: number, reason: string): void {
    if (generation !== this.generation || this.closedGeneration === generation) return;
    const retryable = !terminalCloseCodes.has(closeCode) && this.shouldReconnect;
    const message = reason || `서버 연결이 종료됐습니다. (${closeCode})`;
    this.handleTransportFailure(
      generation,
      new TimingSocketError(message, "connectionClosed", retryable),
      closeCode,
    );
  }

  private handleTransportFailure(
    generation: number,
    error: TimingSocketError,
    closeCode: number,
  ): void {
    this.closedGeneration = generation;
    this.socket = undefined;
    this.clearConnectionTimer();
    this.clearClockRefreshTimer();
    this.setClockSynchronized(false);
    this.rejectAllPending(error);
    this.rejectAttempt(error);
    this.emit(messageTypes.error, { code: error.code, message: error.message });
    recordClientTelemetry("connection_closed", { code: closeCode, retryable: error.retryable });

    if (error.retryable && this.shouldReconnect) {
      this.scheduleReconnect();
    } else {
      this.setConnectionState("offline");
    }
  }

  private failWithoutSocket(error: TimingSocketError): void {
    this.rejectAttempt(error);
    this.emit(messageTypes.error, { code: error.code, message: error.message });
    recordClientTelemetry("client_error", { code: error.code, retryable: error.retryable });
    if (error.retryable && this.shouldReconnect) {
      this.scheduleReconnect();
    } else {
      this.setConnectionState("offline");
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    this.reconnectAttempt += 1;
    const delayMs = computeReconnectDelayMs(
      this.reconnectAttempt,
      this.options.random(),
      this.options.initialReconnectDelayMs,
      this.options.maximumReconnectDelayMs,
      this.options.reconnectJitterRatio,
    );
    this.setConnectionState("reconnecting");
    recordClientTelemetry("connection_reconnecting", { attempt: this.reconnectAttempt, delayMs });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.openConnection(true).catch(() => undefined);
    }, delayMs);
  }

  private scheduleClockRefresh(delayMs?: number): void {
    this.clearClockRefreshTimer();
    const refreshDelayMs = delayMs ?? 30_000 + this.options.random() * 10_000;
    this.clockRefreshTimer = setTimeout(() => {
      this.clockRefreshTimer = undefined;
      void this.refreshClockSync();
    }, refreshDelayMs);
  }

  private resolveAttempt(): void {
    this.attemptResolve?.();
    this.attemptResolve = undefined;
    this.attemptReject = undefined;
    this.attemptPromise = undefined;
  }

  private rejectAttempt(error: Error): void {
    this.attemptReject?.(error);
    this.attemptResolve = undefined;
    this.attemptReject = undefined;
    this.attemptPromise = undefined;
  }

  private rejectAllPending(error: Error): void {
    for (const [requestId, pending] of this.pendingRequests) {
      clearTimeout(pending.timeout);
      pending.reject(error instanceof TimingSocketError
        ? new TimingSocketError(error.message, error.code, error.retryable, requestId)
        : error);
    }
    this.pendingRequests.clear();
  }

  private waitForConnected(
    deadlineUnixMs: number,
    signal?: AbortSignal,
    createTimeoutError: () => TimingSocketError = createShareRewardClaimTimeoutError,
    createSignalAbortError: () => TimingSocketError = createAbortError,
  ): Promise<void> {
    if (signal?.aborted) return Promise.reject(createSignalAbortError());
    if (this.isTransportConnected()) return Promise.resolve();

    const remainingMs = deadlineUnixMs - Date.now();
    if (remainingMs <= 0) return Promise.reject(createTimeoutError());

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let unsubscribe: (() => void) | undefined;

      const cleanup = () => {
        clearTimeout(timeout);
        unsubscribe?.();
        signal?.removeEventListener("abort", handleAbort);
      };
      const settleResolve = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const settleReject = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };
      const handleAbort = () => settleReject(createSignalAbortError());
      const timeout = setTimeout(
        () => settleReject(createTimeoutError()),
        remainingMs,
      );

      signal?.addEventListener("abort", handleAbort, { once: true });
      const removeConnectionListener = this.onConnectionState(snapshot => {
        if (snapshot.state === "connected" && this.isTransportConnected()) {
          settleResolve();
          return;
        }
        if (snapshot.state === "offline" && !this.shouldReconnect) {
          settleReject(new TimingSocketError(
            "서버 연결이 종료되었습니다.",
            "connectionClosed",
            false,
          ));
        }
      });
      unsubscribe = removeConnectionListener;
      if (settled) removeConnectionListener();
    });
  }

  private isTransportConnected(): boolean {
    return this.connectionStateValue === "connected" &&
      this.socket?.readyState === WebSocket.OPEN;
  }

  private setConnectionState(state: TimingSocketConnectionState): void {
    if (this.connectionStateValue === state) return;
    this.connectionStateValue = state;
    this.emitConnectionSnapshot();
  }

  private setClockSynchronized(synchronized: boolean): void {
    if (this.clockSynchronizedValue === synchronized) return;
    this.clockSynchronizedValue = synchronized;
    this.emitConnectionSnapshot();
  }

  private emitConnectionSnapshot(): void {
    const snapshot = this.connectionSnapshot();
    for (const listener of this.connectionListeners) listener(snapshot);
  }

  private connectionSnapshot(): TimingSocketConnectionSnapshot {
    return {
      state: this.connectionStateValue,
      clockSynchronized: this.clockSynchronizedValue,
      reconnectAttempt: this.reconnectAttempt,
    };
  }

  private emit(type: string, payload: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener(payload);
  }

  private clearConnectionTimer(): void {
    clearTimeout(this.connectionTimer);
    this.connectionTimer = undefined;
  }

  private clearReconnectTimer(): void {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
  }

  private clearClockRefreshTimer(): void {
    clearTimeout(this.clockRefreshTimer);
    this.clockRefreshTimer = undefined;
  }

  private clearAllTimers(): void {
    this.clearConnectionTimer();
    this.clearReconnectTimer();
    this.clearClockRefreshTimer();
  }
}

export interface ServerWebSocketResolutionInput {
  configuredUrl?: string;
  pageProtocol: string;
  pageHostname: string;
  pageHost: string;
  search: string;
  isDevelopment: boolean;
}

export function resolveServerWebSocketUrl(): string {
  const configuredUrl = import.meta.env.VITE_SERVER_WS_URL?.trim();
  if (typeof __TIMING_IOS_SIMULATOR__ !== "undefined" && __TIMING_IOS_SIMULATOR__ && configuredUrl === "ws://127.0.0.1:5089/ws") return configuredUrl;
  if (!import.meta.env.DEV) {
    return validateProductionWebSocketUrl(configuredUrl);
  }

  return resolveServerWebSocketUrlFrom({
    configuredUrl,
    pageProtocol: window.location.protocol,
    pageHostname: window.location.hostname,
    pageHost: window.location.host,
    search: window.location.search,
    isDevelopment: true,
  });
}

export function validateProductionWebSocketUrl(value: string | undefined): string {
  if (!value) {
    throw new TimingSocketError("운영 서버 주소가 설정되지 않았습니다.", "invalidServerUrl", false);
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new TimingSocketError("운영 서버 주소가 올바르지 않습니다.", "invalidServerUrl", false);
  }

  if (parsed.protocol !== "wss:") {
    throw new TimingSocketError("운영 서버는 보안 WebSocket을 사용해야 합니다.", "invalidServerUrl", false);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== "/ws") {
    throw new TimingSocketError("운영 서버 주소 형식이 올바르지 않습니다.", "invalidServerUrl", false);
  }

  return parsed.toString();
}

export function resolveServerWebSocketUrlFrom(input: ServerWebSocketResolutionInput): string {
  if (input.isDevelopment) {
    const queryUrl = new URLSearchParams(input.search).get("serverWs");
    if (queryUrl && isAllowedDevelopmentOverride(queryUrl)) return queryUrl;
  }

  const configuredUrl = input.configuredUrl?.trim();
  if (configuredUrl) return validateWebSocketUrl(configuredUrl, input.pageProtocol);

  if (isLocalHostname(input.pageHostname)) {
    return "ws://127.0.0.1:5087/ws";
  }
  if (isPrivateIpv4Hostname(input.pageHostname)) {
    return `ws://${input.pageHostname}:5087/ws`;
  }

  const scheme = input.pageProtocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${input.pageHost}/ws`;
}

export function computeReconnectDelayMs(
  attempt: number,
  randomValue: number,
  initialDelayMs = 500,
  maximumDelayMs = 15_000,
  jitterRatio = 0.25,
): number {
  const exponential = Math.min(maximumDelayMs, initialDelayMs * 2 ** Math.max(0, attempt - 1));
  const boundedRandom = Math.min(1, Math.max(0, randomValue));
  const jitterMultiplier = 1 - jitterRatio + boundedRandom * jitterRatio * 2;
  return Math.max(0, Math.round(exponential * jitterMultiplier));
}

function isAllowedDevelopmentOverride(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "ws:" || url.protocol === "wss:") &&
      (isLocalHostname(url.hostname) || isPrivateIpv4Hostname(url.hostname)) &&
      url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

function validateWebSocketUrl(value: string, pageProtocol: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new TimingSocketError("VITE_SERVER_WS_URL이 올바른 URL이 아닙니다.", "invalidServerUrl", false);
  }
  if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    throw new TimingSocketError("서버 주소는 ws:// 또는 wss://여야 합니다.", "invalidServerUrl", false);
  }
  if (pageProtocol === "https:" && parsed.protocol !== "wss:") {
    throw new TimingSocketError("HTTPS 환경에서는 보안 WebSocket(wss://)이 필요합니다.", "invalidServerUrl", false);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== "/ws") {
    throw new TimingSocketError("서버 주소는 인증 정보나 쿼리 없이 /ws 경로를 사용해야 합니다.", "invalidServerUrl", false);
  }
  return parsed.toString();
}

function isLocalHostname(hostname: string): boolean {
  const ipv4 = parseIpv4(hostname);
  return hostname === "localhost" || hostname === "0.0.0.0" || ipv4?.[0] === 127;
}

function isPrivateIpv4Hostname(hostname: string): boolean {
  const ipv4 = parseIpv4(hostname);
  if (!ipv4) return false;
  return ipv4[0] === 10 ||
    (ipv4[0] === 192 && ipv4[1] === 168) ||
    (ipv4[0] === 172 && ipv4[1] >= 16 && ipv4[1] <= 31);
}

function parseIpv4(hostname: string): [number, number, number, number] | undefined {
  const parts = hostname.split(".");
  if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part))) return undefined;
  const values = parts.map(Number);
  if (values.some(value => value < 0 || value > 255)) return undefined;
  return values as [number, number, number, number];
}

function normalizeConnectionError(error: unknown, fallbackMessage: string): TimingSocketError {
  if (error instanceof TimingSocketError) return error;
  const candidate = error as { message?: unknown; retryable?: unknown } | null;
  return new TimingSocketError(
    typeof candidate?.message === "string" ? candidate.message : fallbackMessage,
    "connectionError",
    candidate?.retryable !== false,
  );
}

function roundMetric(value: number): number | undefined {
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : undefined;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutError: Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => reject(timeoutError), timeoutMs);
    promise.then(
      value => {
        clearTimeout(timeout);
        resolve(value);
      },
      error => {
        clearTimeout(timeout);
        reject(error);
      },
    );
  });
}

function createShareRewardClaimTimeoutError(): TimingSocketError {
  return new TimingSocketError(
    "서버 재연결 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.",
    "shareRewardClaimTimeout",
    true,
  );
}

function createAbortError(): TimingSocketError {
  return new TimingSocketError(
    "공유 보상 처리가 취소되었습니다.",
    "shareRewardClaimAborted",
    true,
  );
}

function createAdRewardClaimTimeoutError(): TimingSocketError {
  return new TimingSocketError(
    "서버 재연결 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.",
    "adRewardClaimTimeout",
    true,
  );
}

function createAdRewardClaimAbortError(): TimingSocketError {
  return new TimingSocketError(
    "광고 보상 처리가 취소되었습니다.",
    "adRewardClaimAborted",
    true,
  );
}

function throwIfAborted(
  signal?: AbortSignal,
  createError: () => TimingSocketError = createAbortError,
): void {
  if (signal?.aborted) throw createError();
}

export type { AuthenticatedPayload, ErrorPayload };
