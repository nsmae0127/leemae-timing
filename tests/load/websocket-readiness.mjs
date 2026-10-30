import { monitorEventLoopDelay, performance } from "node:perf_hooks";

// Synthetic users write game data. Run only through a loopback QA endpoint.
const serverUrl = process.env.SERVER_WS ?? "ws://127.0.0.1:5087/ws";
const target = new URL(serverUrl);
if (!["127.0.0.1", "localhost", "[::1]"].includes(target.hostname)) {
  throw new Error("Readiness load requires an isolated loopback endpoint.");
}
const integer = (name, fallback, minimum) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < minimum) throw new Error(`Invalid ${name}`);
  return value;
};
const config = {
  connections: integer("CONNECTIONS", 500, 1),
  rampMs: integer("RAMP_MS", 10_000, 0),
  durationMs: integer("DURATION_MS", 600_000, 1),
  roundsPerClient: integer("ROUNDS_PER_CLIENT", 0, 0),
  leaderboardEvery: integer("LEADERBOARD_EVERY", 3, 0),
  requestTimeoutMs: integer("REQUEST_TIMEOUT_MS", 15_000, 1),
  gameMode: process.env.GAME_MODE ?? "mixed",
  runId: process.env.RUN_ID ?? `ready-${Date.now().toString(36)}`,
};
if (!["daily", "story", "mixed"].includes(config.gameMode)) throw new Error("Invalid GAME_MODE");
const now = () => performance.now();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const startedAt = now();
const endAt = startedAt + config.rampMs + config.durationMs;
const cpuAtStart = process.cpuUsage();
const loopDelay = monitorEventLoopDelay({ resolution: 10 });
loopDelay.enable();
const samples = Object.fromEntries([
  "connect", "bootstrap", "roundStart", "roundResult", "dailyResult", "storyResult",
  "leaderboard", "clientStopTimerLate",
].map(name => [name, []]));
const metrics = {
  attempted: 0, opened: 0, authenticated: 0, bootstrapped: 0, rounds: 0,
  dailyRounds: 0, storyRounds: 0, sent: 0, received: 0, errors: 0,
  unexpectedCloses: 0, closed: 0, active: 0, peakActive: 0,
  errorsByCode: {}, closeCodes: {}, errorExamples: [],
};
const windows = new Map();
function record(name, value) {
  samples[name].push(value);
  if (name !== "roundResult") return;
  const minute = Math.floor((now() - startedAt) / 60_000);
  if (!windows.has(minute)) windows.set(minute, []);
  windows.get(minute).push(value);
}
function failure(code, detail = "") {
  metrics.errors++;
  metrics.errorsByCode[code] = (metrics.errorsByCode[code] ?? 0) + 1;
  if (metrics.errorExamples.length < 10) metrics.errorExamples.push({ code, detail });
}
function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const p = q => sorted.length ? Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))].toFixed(3)) : null;
  return { count: sorted.length, p50: p(.5), p95: p(.95), p99: p(.99), max: p(1) };
}

class Client {
  constructor(index) {
    this.index = index;
    this.sequence = 0;
    this.pending = new Map();
    this.completedRounds = 0;
    this.done = false;
    this.mode = config.gameMode === "mixed" ? (index % 2 ? "story" : "daily") : config.gameMode;
  }

  send(type, payload, requestId = `ready-${this.index}-${++this.sequence}`) {
    if (this.socket.readyState !== WebSocket.OPEN) throw new Error("socketNotOpen");
    this.socket.send(JSON.stringify({ type, requestId, sentAtUnixMs: Date.now(), payload }));
    metrics.sent++;
    return requestId;
  }

  request(type, payload, expected, sample) {
    const at = now();
    const requestId = `ready-${this.index}-${++this.sequence}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`timeout:${type}`));
      }, config.requestTimeoutMs);
      this.pending.set(requestId, { resolve, reject, timer, expected, sample, at });
      try { this.send(type, payload, requestId); }
      catch (error) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(error);
      }
    });
  }

  receive(message) {
    metrics.received++;
    if (message.type === "hello") { this.helloResolve(); return; }
    if (message.type === "latencyProbe") {
      this.send("latencyProbeAck", { probeId: message.payload.probeId });
      return;
    }
    const pending = this.pending.get(message.requestId);
    if (!pending) {
      if (message.type === "error") failure(message.payload.code, `client ${this.index}`);
      return;
    }
    clearTimeout(pending.timer);
    this.pending.delete(message.requestId);
    if (message.type !== pending.expected) {
      pending.reject(new Error(message.type === "error" ? message.payload.code : `unexpected:${message.type}`));
      return;
    }
    const elapsed = now() - pending.at;
    if (pending.sample) record(pending.sample, elapsed);
    if (pending.sample === "roundResult") record(`${this.mode}Result`, elapsed);
    pending.resolve(message.payload);
  }

  async run() {
    await wait(this.index / config.connections * config.rampMs);
    metrics.attempted++;
    const connectedAt = now();
    const hello = new Promise((resolve, reject) => {
      this.helloResolve = resolve;
      this.helloReject = reject;
    });
    const helloTimer = setTimeout(() => this.helloReject(new Error("helloTimeout")), config.requestTimeoutMs);
    this.socket = new WebSocket(serverUrl);
    this.socket.addEventListener("open", () => {
      metrics.opened++;
      this.opened = true;
      metrics.active++;
      metrics.peakActive = Math.max(metrics.peakActive, metrics.active);
    });
    this.socket.addEventListener("message", event => {
      try { this.receive(JSON.parse(event.data)); }
      catch (error) { failure("invalidMessage", error.message); }
    });
    this.socket.addEventListener("error", () => this.helloReject(new Error("socketError")));
    this.socket.addEventListener("close", event => {
      metrics.closed++;
      if (this.opened) metrics.active--;
      metrics.closeCodes[event.code] = (metrics.closeCodes[event.code] ?? 0) + 1;
      if (!this.done) metrics.unexpectedCloses++;
      this.helloReject(new Error(`closed:${event.code}`));
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error(`closed:${event.code}`));
      }
      this.pending.clear();
    });
    try {
      await hello;
      clearTimeout(helloTimer);
      await this.request("authenticate", { token: `dev:load-${config.runId}-${this.index}` }, "authenticated");
      metrics.authenticated++;
      record("connect", now() - connectedAt);
      await this.request("getBootstrap", { leaderboardLimit: 100, leaderboardId: "daily" }, "bootstrap", "bootstrap");
      metrics.bootstrapped++;
      while (config.roundsPerClient ? this.completedRounds < config.roundsPerClient : now() < endAt) {
        const round = await this.request("startRound", {
          gameMode: this.mode, ...(this.mode === "story" ? { stageId: 101 } : {}),
        }, "roundStarted", "roundStart");
        const delay = Math.max(0, round.startedAtUnixMs + round.targetDurationMs - Date.now());
        const scheduled = now() + delay;
        await wait(delay);
        record("clientStopTimerLate", Math.max(0, now() - scheduled));
        const result = await this.request("stopRound", { roundId: round.roundId }, "roundResult", "roundResult");
        if (result.roundId !== round.roundId || !Number.isFinite(result.scoreMs)) throw new Error("invalidRoundResult");
        if (!result.achievementsRecorded) throw new Error("achievementsNotRecorded");
        if (this.mode === "daily" && (!result.isRankedAttempt || !result.leaderboardRecorded || result.leaderboardRank < 1)) {
          throw new Error("rankingNotRecorded");
        }
        if (this.mode === "story" && !result.stageProgress) throw new Error("stageProgressNotRecorded");
        if (this.lastTotalRounds !== undefined && result.totalRoundsPlayed !== this.lastTotalRounds + 1) {
          throw new Error("roundCountMismatch");
        }
        this.lastTotalRounds = result.totalRoundsPlayed;
        metrics.rounds++;
        metrics[`${this.mode}Rounds`]++;
        this.completedRounds++;
        if (config.leaderboardEvery && this.completedRounds % config.leaderboardEvery === 0) {
          await this.request("getLeaderboard", { leaderboardId: "daily", limit: 100 }, "leaderboard", "leaderboard");
        }
      }
    } catch (error) {
      failure(error.message, `client ${this.index}, completed ${this.completedRounds} rounds`);
    } finally {
      clearTimeout(helloTimer);
      this.done = true;
      this.socket.close(1000, "readiness run complete");
    }
  }
}

const clients = Array.from({ length: config.connections }, (_, index) => new Client(index));
const progress = setInterval(() => {
  console.error(JSON.stringify({ elapsedSeconds: Math.round((now() - startedAt) / 1000),
    active: metrics.active, bootstrapped: metrics.bootstrapped, rounds: metrics.rounds, errors: metrics.errors }));
}, 30_000);
await Promise.all(clients.map(client => client.run()));
clearInterval(progress);
await wait(1000);
loopDelay.disable();
const elapsedMs = now() - startedAt;
const cpu = process.cpuUsage(cpuAtStart);
const result = {
  config, ...metrics, durationMs: Math.round(elapsedMs),
  minimumRoundsPerClient: Math.min(...clients.map(client => client.completedRounds)),
  latencyMs: Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, summarize(values)])),
  resultByMinute: [...windows].map(([minute, values]) => ({ minute, ...summarize(values) })),
  client: { cpuPercentOfOneCore: (cpu.user + cpu.system) / elapsedMs / 10,
    rssBytes: process.memoryUsage().rss,
    eventLoopDelayMs: { p99: loopDelay.percentile(99) / 1e6, max: loopDelay.max / 1e6 } },
};
console.log(JSON.stringify(result));
if (metrics.errors || metrics.unexpectedCloses || metrics.bootstrapped !== config.connections ||
    !result.minimumRoundsPerClient || (config.roundsPerClient && metrics.rounds !== config.connections * config.roundsPerClient)) {
  process.exitCode = 1;
}
