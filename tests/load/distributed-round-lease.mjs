const firstUrl = process.env.SERVER_WS_A ?? "ws://127.0.0.1:5088/ws";
const secondUrl = process.env.SERVER_WS_B ?? "ws://127.0.0.1:5089/ws";
const userId = `lease-check-${Date.now()}`;

if (typeof WebSocket !== "function") {
  throw new Error("This check requires Node.js 22 or newer with the global WebSocket API.");
}

class ProtocolClient {
  constructor(url, name) {
    this.url = url;
    this.name = name;
    this.sequence = 0;
    this.pending = new Map();
    this.queued = new Map();
  }

  async connect() {
    this.socket = new WebSocket(this.url);
    this.socket.addEventListener("message", event => this.onMessage(JSON.parse(event.data)));
    await new Promise((resolve, reject) => {
      this.socket.addEventListener("open", resolve, { once: true });
      this.socket.addEventListener("error", reject, { once: true });
    });
    await this.waitFor("hello");
    this.send("authenticate", { token: `dev:${userId}` });
    await this.waitFor("authenticated");
  }

  send(type, payload) {
    this.socket.send(JSON.stringify({
      type,
      requestId: `${this.name}-${++this.sequence}`,
      sentAtUnixMs: Date.now(),
      payload,
    }));
  }

  waitFor(type, timeoutMs = 5_000) {
    const queued = this.queued.get(type);
    if (queued?.length) return Promise.resolve(queued.shift());

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`${this.name} timed out waiting for ${type}`)), timeoutMs);
      const waiters = this.pending.get(type) ?? [];
      waiters.push(message => {
        clearTimeout(timeout);
        resolve(message);
      });
      this.pending.set(type, waiters);
    });
  }

  onMessage(message) {
    if (message.type === "latencyProbe") {
      this.send("latencyProbeAck", { probeId: message.payload.probeId });
      return;
    }

    const waiters = this.pending.get(message.type);
    if (waiters?.length) {
      waiters.shift()(message);
      return;
    }

    const queued = this.queued.get(message.type) ?? [];
    queued.push(message);
    this.queued.set(message.type, queued);
  }

  close() {
    this.socket?.close(1000, "distributed lease check complete");
  }
}

const first = new ProtocolClient(firstUrl, "first");
const second = new ProtocolClient(secondUrl, "second");

try {
  await Promise.all([first.connect(), second.connect()]);

  first.send("startRound", {});
  const firstRound = await first.waitFor("roundStarted");

  second.send("startRound", {});
  const blocked = await second.waitFor("error");
  if (blocked.payload.code !== "roundAlreadyActive") {
    throw new Error(`Expected roundAlreadyActive, received ${blocked.payload.code}`);
  }

  const waitUntilStartMs = Math.max(0, firstRound.payload.startedAtUnixMs - Date.now() + 10);
  await new Promise(resolve => setTimeout(resolve, waitUntilStartMs));
  first.send("stopRound", { roundId: firstRound.payload.roundId });
  await first.waitFor("roundResult");

  second.send("startRound", {});
  const secondRound = await second.waitFor("roundStarted");

  console.log(JSON.stringify({
    userId,
    firstServerAcquired: true,
    secondServerBlocked: true,
    ownershipReleased: true,
    secondRoundId: secondRound.payload.roundId,
  }));
} finally {
  first.close();
  second.close();
}
