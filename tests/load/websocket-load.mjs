import { performance } from "node:perf_hooks";

const serverUrl = process.env.SERVER_WS ?? "ws://127.0.0.1:5087/ws";
const connections = Number(process.env.CONNECTIONS ?? 100);
const rampMs = Number(process.env.RAMP_MS ?? 5_000);
const holdMs = Number(process.env.HOLD_MS ?? 10_000);
const playRounds = process.env.PLAY_ROUNDS === "1";
const roundsPerClient = Number(process.env.ROUNDS_PER_CLIENT ?? 1);
const gameMode = process.env.GAME_MODE ?? "daily";
const runId = process.env.RUN_ID ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

if (!Number.isInteger(roundsPerClient) || roundsPerClient < 1 || !["daily", "story"].includes(gameMode)) {
  throw new Error("ROUNDS_PER_CLIENT must be a positive integer; GAME_MODE must be daily or story.");
}

if (typeof WebSocket !== "function") {
  throw new Error("This load test requires Node.js 22 or newer with the global WebSocket API.");
}

const metrics = {
  attempted: 0,
  opened: 0,
  authenticated: 0,
  bootstrapped: 0,
  rounds: 0,
  errors: 0,
  closed: 0,
  received: 0,
  sent: 0,
  bootstrapLatencyMs: [],
  roundStartLatencyMs: [],
  roundResultLatencyMs: [],
  errorsByCode: {},
};

class VirtualClient {
  constructor(index) {
    this.index = index;
    this.sequence = 0;
    this.authenticatedAt = 0;
    this.socket = null;
    this.startedRequestAt = 0;
    this.stoppedRequestAt = 0;
    this.completedRounds = 0;
  }

  connect() {
    metrics.attempted++;
    this.socket = new WebSocket(serverUrl);
    this.socket.addEventListener("open", () => metrics.opened++);
    this.socket.addEventListener("message", event => this.onMessage(JSON.parse(event.data)));
    this.socket.addEventListener("error", () => metrics.errors++);
    this.socket.addEventListener("close", () => metrics.closed++);
  }

  send(type, payload) {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    metrics.sent++;
    this.socket.send(JSON.stringify({
      type,
      requestId: `load-${this.index}-${++this.sequence}`,
      sentAtUnixMs: Date.now(),
      payload,
    }));
  }

  startRound() {
    this.startedRequestAt = performance.now();
    this.send("startRound", { gameMode, ...(gameMode === "story" ? { stageId: 101 } : {}) });
  }

  onMessage(message) {
    metrics.received++;
    switch (message.type) {
      case "hello":
        this.send("authenticate", { token: `dev:load-${runId}-${this.index}` });
        break;
      case "authenticated":
        metrics.authenticated++;
        this.authenticatedAt = performance.now();
        this.send("getBootstrap", {
          leaderboardLimit: Number(process.env.LEADERBOARD_LIMIT ?? 10),
          ...(process.env.LEADERBOARD_ID ? { leaderboardId: process.env.LEADERBOARD_ID } : {}),
        });
        break;
      case "latencyProbe":
        this.send("latencyProbeAck", { probeId: message.payload.probeId });
        break;
      case "bootstrap":
        metrics.bootstrapped++;
        metrics.bootstrapLatencyMs.push(performance.now() - this.authenticatedAt);
        if (playRounds && message.payload.playerState.remainingTickets > 0) {
          this.startRound();
        }
        break;
      case "roundStarted": {
        metrics.roundStartLatencyMs.push(performance.now() - this.startedRequestAt);
        const delayMs = Math.max(
          0,
          message.payload.startedAtUnixMs - Date.now() + message.payload.targetDurationMs,
        );
        setTimeout(
          () => {
            this.stoppedRequestAt = performance.now();
            this.send("stopRound", { roundId: message.payload.roundId });
          },
          delayMs,
        );
        break;
      }
      case "roundResult":
        metrics.rounds++;
        metrics.roundResultLatencyMs.push(performance.now() - this.stoppedRequestAt);
        this.completedRounds++;
        if (playRounds && this.completedRounds < roundsPerClient) this.startRound();
        break;
      case "error":
        metrics.errors++;
        metrics.errorsByCode[message.payload.code] = (metrics.errorsByCode[message.payload.code] ?? 0) + 1;
        break;
    }
  }

  close() {
    this.socket?.close(1000, "load test complete");
  }
}

const percentile = (values, quantile) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * quantile))].toFixed(2));
};
const summarize = values => ({
  count: values.length,
  p50: percentile(values, 0.50),
  p95: percentile(values, 0.95),
  p99: percentile(values, 0.99),
});

const clients = Array.from({ length: connections }, (_, index) => new VirtualClient(index));
const startedAt = performance.now();
for (let index = 0; index < clients.length; index++) {
  setTimeout(() => clients[index].connect(), (index / Math.max(1, connections)) * rampMs);
}

await new Promise(resolve => setTimeout(resolve, rampMs + holdMs));
for (const client of clients) client.close();
await new Promise(resolve => setTimeout(resolve, 1_000));

console.log(JSON.stringify({
  ...metrics,
  durationMs: Number((performance.now() - startedAt).toFixed(2)),
  bootstrapLatencyMs: summarize(metrics.bootstrapLatencyMs),
  roundStartLatencyMs: summarize(metrics.roundStartLatencyMs),
  roundResultLatencyMs: summarize(metrics.roundResultLatencyMs),
}));
if (metrics.errors > 0 || metrics.bootstrapped !== connections ||
    (playRounds && metrics.rounds !== connections * roundsPerClient)) process.exitCode = 1;
