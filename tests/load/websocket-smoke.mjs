import { performance } from "node:perf_hooks";

const serverUrl = process.argv[2] ?? process.env.SERVER_WS ?? "ws://127.0.0.1:5087/ws";
const authToken = process.argv[3] ?? process.env.AUTH_TOKEN ?? "dev:deploy-smoke";
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS ?? 10_000);

if (typeof WebSocket !== "function") {
  throw new Error("This smoke test requires Node.js 22 or newer with the global WebSocket API.");
}
if (!Number.isFinite(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 60_000) {
  throw new Error("SMOKE_TIMEOUT_MS must be between 1000 and 60000.");
}

const startedAt = performance.now();
const observed = [];
let sequence = 0;
let activeRoundId = null;

const result = await new Promise((resolve, reject) => {
  const socket = new WebSocket(serverUrl);
  let settled = false;

  const finish = (error, value) => {
    if (settled) return;
    settled = true;
    clearTimeout(timeout);
    if (socket.readyState === WebSocket.OPEN) {
      socket.close(error ? 4000 : 1000, error ? "smoke failed" : "smoke complete");
    }
    if (error) reject(error);
    else resolve(value);
  };

  const send = (type, payload) => {
    socket.send(JSON.stringify({
      type,
      requestId: `smoke-${++sequence}`,
      sentAtUnixMs: Date.now(),
      payload,
    }));
  };

  const timeout = setTimeout(
    () => finish(new Error(`WebSocket smoke test timed out after ${timeoutMs}ms; observed=${observed.join(",")}`)),
    timeoutMs,
  );

  socket.addEventListener("message", event => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      finish(new Error("Server returned a non-JSON WebSocket message."));
      return;
    }

    observed.push(message.type);
    switch (message.type) {
      case "hello":
        if (message.payload?.protocolVersion !== 2) {
          finish(new Error(`Unexpected protocol version: ${message.payload?.protocolVersion}`));
          return;
        }
        send("authenticate", { token: authToken });
        break;
      case "authenticated":
        if (!message.payload?.sessionId) {
          finish(new Error("Authenticated response did not include a sessionId."));
          return;
        }
        send("getBootstrap", { leaderboardLimit: 10 });
        break;
      case "latencyProbe":
        if (!message.payload?.probeId) {
          finish(new Error("Latency probe did not include a probeId."));
          return;
        }
        send("latencyProbeAck", { probeId: message.payload.probeId });
        break;
      case "bootstrap":
        if (!message.payload?.playerState || !message.payload?.stageProgress) {
          finish(new Error("Bootstrap response is missing required player state."));
          return;
        }
        send("startRound", { gameMode: "story", stageId: 101 });
        break;
      case "roundStarted":
        if (!message.payload?.roundId || message.payload?.stageId !== 101) {
          finish(new Error("Round start response is missing the expected story round."));
          return;
        }
        activeRoundId = message.payload.roundId;
        setTimeout(
          () => send("stopRound", { roundId: activeRoundId }),
          Math.max(0, message.payload.startedAtUnixMs - Date.now() + 50),
        );
        break;
      case "roundResult":
        if (!activeRoundId || message.payload?.roundId !== activeRoundId) {
          finish(new Error("Round result did not match the started round."));
          return;
        }
        finish(null, {
          url: serverUrl,
          protocolVersion: 2,
          observed,
          roundId: activeRoundId,
          durationMs: Number((performance.now() - startedAt).toFixed(2)),
        });
        break;
      case "error":
        finish(new Error(`Server rejected smoke flow: ${message.payload?.code ?? "unknown"}`));
        break;
    }
  });

  socket.addEventListener("error", () => {
    finish(new Error(`WebSocket connection failed: ${serverUrl}`));
  });

  socket.addEventListener("close", event => {
    if (!settled) {
      finish(new Error(`WebSocket closed before bootstrap (${event.code} ${event.reason})`));
    }
  });
});

console.log(JSON.stringify(result));
