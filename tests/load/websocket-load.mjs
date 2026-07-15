import { performance } from "node:perf_hooks";

const serverUrl = process.env.SERVER_WS ?? "ws://127.0.0.1:5087/ws";
const connections = Number(process.env.CONNECTIONS ?? 100);
const rampMs = Number(process.env.RAMP_MS ?? 5_000);
const holdMs = Number(process.env.HOLD_MS ?? 10_000);
const playRounds = process.env.PLAY_ROUNDS === "1";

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
};

class VirtualClient {
  constructor(index) {
    this.index = index;
    this.sequence = 0;
    this.authenticatedAt = 0;
    this.socket = null;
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

  onMessage(message) {
    metrics.received++;
    switch (message.type) {
      case "hello":
        this.send("authenticate", { token: `dev:load-${this.index}` });
        break;
      case "authenticated":
        metrics.authenticated++;
        this.authenticatedAt = performance.now();
        this.send("getBootstrap", { leaderboardLimit: 10 });
        break;
      case "latencyProbe":
        this.send("latencyProbeAck", { probeId: message.payload.probeId });
        break;
      case "bootstrap":
        metrics.bootstrapped++;
        metrics.bootstrapLatencyMs.push(performance.now() - this.authenticatedAt);
        if (playRounds && message.payload.playerState.remainingTickets > 0) {
          this.send("startRound", { gameMode: "daily" });
        }
        break;
      case "roundStarted": {
        const delayMs = Math.max(
          0,
          message.payload.startedAtUnixMs - Date.now() + message.payload.targetDurationMs,
        );
        setTimeout(
          () => this.send("stopRound", { roundId: message.payload.roundId }),
          delayMs,
        );
        break;
      }
      case "roundResult":
        metrics.rounds++;
        break;
      case "error":
        metrics.errors++;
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
  bootstrapLatencyMs: {
    p50: percentile(metrics.bootstrapLatencyMs, 0.50),
    p95: percentile(metrics.bootstrapLatencyMs, 0.95),
    p99: percentile(metrics.bootstrapLatencyMs, 0.99),
  },
}));
