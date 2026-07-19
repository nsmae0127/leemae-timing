import { describe, expect, it } from "vitest";
import {
  parseServerMessageEnvelope,
  protocolVersion,
} from "../../src/client/src/protocol";
import {
  createFallbackBootstrap,
  createFallbackLeaderboard,
} from "../../src/client/src/game/fallbackData";

describe("server message runtime validation", () => {
  it("accepts a complete hello envelope", () => {
    expect(parseServerMessageEnvelope({
      type: "hello",
      requestId: null,
      sentAtUnixMs: 1_710_000_000_000,
      payload: {
        protocolVersion,
        serverTimeUnixMs: 1_710_000_000_000,
      },
    })?.type).toBe("hello");
  });

  it.each([
    { type: "hello", sentAtUnixMs: 1, payload: { protocolVersion } },
    { type: "hello", sentAtUnixMs: Number.NaN, payload: { protocolVersion, serverTimeUnixMs: 1 } },
    { type: "unknown", sentAtUnixMs: 1, payload: {} },
    {
      type: "leaderboard",
      sentAtUnixMs: 1,
      payload: { entries: [{ rank: 1, userId: "public", scoreMs: 1 }], generatedAtUnixMs: 1, seasonId: "daily", seasonEndsAtUnixMs: 2 },
    },
  ])("rejects malformed or unknown envelopes", envelope => {
    expect(parseServerMessageEnvelope(envelope)).toBeUndefined();
  });

  it("accepts the server-owned daily ranking point policy in bootstrap", () => {
    const leaderboard = createFallbackLeaderboard("daily", "첫 발걸음", 0);
    const payload = createFallbackBootstrap({
      tickets: 5,
      leaderboard,
      equippedTitle: "첫 발걸음",
      points: 0,
    });

    const parsed = parseServerMessageEnvelope({
      type: "bootstrap",
      requestId: "bootstrap-policy",
      sentAtUnixMs: 1_710_000_000_000,
      payload,
    });

    expect(parsed?.type).toBe("bootstrap");
    if (parsed?.type !== "bootstrap") throw new Error("Expected bootstrap payload");
    expect(parsed.payload.dailyRankingPointPolicy?.topEligibleRank).toBe(100);
    expect(parsed.payload.dailyRankingPointPolicy?.bands).toHaveLength(6);
    expect(parsed.payload.nextDailyChallenge?.targetDurationMs).toBe(8_000);
  });

  it("accepts a legacy bootstrap without the additive ranking point policy", () => {
    const leaderboard = createFallbackLeaderboard("daily", "첫 발걸음", 0);
    const payload = createFallbackBootstrap({
      tickets: 5,
      leaderboard,
      equippedTitle: "첫 발걸음",
      points: 0,
    });
    delete payload.dailyRankingPointPolicy;

    expect(parseServerMessageEnvelope({
      type: "bootstrap",
      requestId: "bootstrap-policy-rollback",
      sentAtUnixMs: 1_710_000_000_000,
      payload,
    })?.type).toBe("bootstrap");
  });

  it("accepts a legacy bootstrap without the additive next-day preview", () => {
    const leaderboard = createFallbackLeaderboard("daily", "첫 발걸음", 0);
    const payload = createFallbackBootstrap({
      tickets: 5,
      leaderboard,
      equippedTitle: "첫 발걸음",
      points: 0,
    });
    delete payload.nextDailyChallenge;

    expect(parseServerMessageEnvelope({
      type: "bootstrap",
      requestId: "bootstrap-next-day-rollback",
      sentAtUnixMs: 1_710_000_000_000,
      payload,
    })?.type).toBe("bootstrap");
  });

  it("accepts an additive share kill-switch flag and rejects a non-boolean value", () => {
    const leaderboard = createFallbackLeaderboard("daily", "첫 발걸음", 0);
    const payload = createFallbackBootstrap({
      tickets: 5,
      leaderboard,
      equippedTitle: "첫 발걸음",
      points: 0,
    });
    payload.playerState.shareRewardEnabled = true;

    expect(parseServerMessageEnvelope({
      type: "bootstrap",
      requestId: "bootstrap-share-enabled",
      sentAtUnixMs: 1_710_000_000_000,
      payload,
    })?.type).toBe("bootstrap");

    Object.assign(payload.playerState, { shareRewardEnabled: "true" });
    expect(parseServerMessageEnvelope({
      type: "bootstrap",
      requestId: "bootstrap-share-invalid",
      sentAtUnixMs: 1_710_000_000_000,
      payload,
    })).toBeUndefined();
  });

  it("rejects a malformed next-day challenge", () => {
    const leaderboard = createFallbackLeaderboard("daily", "첫 발걸음", 0);
    const payload = createFallbackBootstrap({
      tickets: 5,
      leaderboard,
      equippedTitle: "첫 발걸음",
      points: 0,
    });
    Object.assign(payload.nextDailyChallenge!, { targetDurationMs: 8_000.5 });

    expect(parseServerMessageEnvelope({
      type: "bootstrap",
      requestId: "bootstrap-next-day-invalid",
      sentAtUnixMs: 1_710_000_000_000,
      payload,
    })).toBeUndefined();
  });

  it("rejects a bootstrap policy with a gap in reward ranks", () => {
    const leaderboard = createFallbackLeaderboard("daily", "첫 발걸음", 0);
    const payload = createFallbackBootstrap({
      tickets: 5,
      leaderboard,
      equippedTitle: "첫 발걸음",
      points: 0,
    });
    payload.dailyRankingPointPolicy!.bands[3].rankFrom = 5;

    expect(parseServerMessageEnvelope({
      type: "bootstrap",
      requestId: "bootstrap-policy-gap",
      sentAtUnixMs: 1_710_000_000_000,
      payload,
    })).toBeUndefined();
  });

  it("accepts every target leaderboard once regardless of display order", () => {
    const leaderboard = createFallbackLeaderboard("daily", "첫 발걸음", 0);
    const payload = createFallbackBootstrap({
      tickets: 5,
      leaderboard,
      equippedTitle: "첫 발걸음",
      points: 0,
    });
    payload.dailyRankingPointPolicy!.settlement.targetLeaderboards = [
      "alltime",
      "weekly",
      "monthly",
    ];

    expect(parseServerMessageEnvelope({
      type: "bootstrap",
      requestId: "bootstrap-policy-target-order",
      sentAtUnixMs: 1_710_000_000_000,
      payload,
    })?.type).toBe("bootstrap");
  });

  it("rejects duplicate target leaderboards and an unknown tie-break", () => {
    const leaderboard = createFallbackLeaderboard("daily", "첫 발걸음", 0);
    const duplicateTargets = createFallbackBootstrap({
      tickets: 5,
      leaderboard,
      equippedTitle: "첫 발걸음",
      points: 0,
    });
    duplicateTargets.dailyRankingPointPolicy!.settlement.targetLeaderboards = [
      "weekly",
      "weekly",
      "alltime",
    ];

    const unknownTieBreak = structuredClone(duplicateTargets);
    unknownTieBreak.dailyRankingPointPolicy!.settlement.targetLeaderboards = [
      "weekly",
      "monthly",
      "alltime",
    ];
    Object.assign(unknownTieBreak.dailyRankingPointPolicy!.settlement, {
      targetTieBreak: "laterPointAward",
    });

    for (const [requestId, payload] of [
      ["bootstrap-policy-duplicate-target", duplicateTargets],
      ["bootstrap-policy-unknown-tie", unknownTieBreak],
    ] as const) {
      expect(parseServerMessageEnvelope({
        type: "bootstrap",
        requestId,
        sentAtUnixMs: 1_710_000_000_000,
        payload,
      })).toBeUndefined();
    }
  });
});
