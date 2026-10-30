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
  it.each(["bootstrap", "playerState"])("accepts the real iOS rewarded unit in %s", type => {
    const payload = createFallbackBootstrap({ tickets: 3, leaderboard: createFallbackLeaderboard("daily", "첫 발걸음", 0), equippedTitle: "첫 발걸음", points: 0 });
    Object.assign(payload.playerState, { adRewardEnabled: true, adRewardAdGroupId: "ca-app-pub-9406708857321655/4269475464" });
    expect(parseServerMessageEnvelope({ type, sentAtUnixMs: 1_710_000_000_000,
      payload: type === "bootstrap" ? payload : payload.playerState })?.type).toBe(type);
  });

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

  it("accepts additive ad reward state while remaining compatible with the legacy bootstrap", () => {
    const leaderboard = createFallbackLeaderboard("daily", "첫 발걸음", 0);
    const payload = createFallbackBootstrap({
      tickets: 5,
      leaderboard,
      equippedTitle: "첫 발걸음",
      points: 0,
    });
    Object.assign(payload.playerState, {
      adBonusTicketsGrantedToday: 0,
      maximumAdBonusTickets: 2,
      adRewardEnabled: true,
      adRewardAdGroupId: "ait-ad-test-rewarded-id",
    });

    expect(parseServerMessageEnvelope({
      type: "bootstrap",
      requestId: "bootstrap-ad-enabled",
      sentAtUnixMs: 1_710_000_000_000,
      payload,
    })?.type).toBe("bootstrap");

    delete payload.playerState.adBonusTicketsGrantedToday;
    delete payload.playerState.maximumAdBonusTickets;
    delete payload.playerState.adRewardEnabled;
    delete payload.playerState.adRewardAdGroupId;
    expect(parseServerMessageEnvelope({
      type: "bootstrap",
      requestId: "bootstrap-ad-legacy",
      sentAtUnixMs: 1_710_000_000_000,
      payload,
    })?.type).toBe("bootstrap");
  });

  it.each([
    { adBonusTicketsGrantedToday: -1 },
    { adBonusTicketsGrantedToday: "0" },
    { maximumAdBonusTickets: -1 },
    { maximumAdBonusTickets: "2" },
    { adRewardEnabled: "true" },
    { adRewardAdGroupId: "" },
    { adRewardAdGroupId: "invalid ad group" },
    { adRewardAdGroupId: "ca-app-pub-9406708857321655/4269475464/extra" },
    { adRewardAdGroupId: "ca-app-pub-9406708857321655~5024776059" },
  ])("rejects malformed additive ad reward state: %o", invalidState => {
    const leaderboard = createFallbackLeaderboard("daily", "첫 발걸음", 0);
    const payload = createFallbackBootstrap({
      tickets: 5,
      leaderboard,
      equippedTitle: "첫 발걸음",
      points: 0,
    });
    Object.assign(payload.playerState, {
      adBonusTicketsGrantedToday: 0,
      maximumAdBonusTickets: 2,
      adRewardEnabled: true,
      adRewardAdGroupId: "ait-ad-test-rewarded-id",
      ...invalidState,
    });

    expect(parseServerMessageEnvelope({
      type: "bootstrap",
      requestId: "bootstrap-ad-invalid",
      sentAtUnixMs: 1_710_000_000_000,
      payload,
    })).toBeUndefined();
  });

  it.each([
    "ait-ad-test-interstitial-id",
    "ca-app-pub-9406708857321655/7250862024",
  ])("accepts story interstitial policy for %s and remains compatible with old servers", adGroupId => {
    const leaderboard = createFallbackLeaderboard("daily", "첫 발걸음", 0);
    const payload = createFallbackBootstrap({
      tickets: 5,
      leaderboard,
      equippedTitle: "첫 발걸음",
      points: 0,
    });
    payload.playerState.storyInterstitialAd = {
      enabled: true,
      adGroupId,
      firstEligibleTransition: 4,
      transitionInterval: 4,
      maximumImpressionsPerDay: 2,
      minimumIntervalSeconds: 300,
      rewardedAdSuppressionSeconds: 600,
    };

    expect(parseServerMessageEnvelope({
      type: "bootstrap",
      requestId: "bootstrap-story-interstitial-enabled",
      sentAtUnixMs: 1_710_000_000_000,
      payload,
    })?.type).toBe("bootstrap");

    payload.playerState.storyInterstitialAd = {
      enabled: false,
      adGroupId: null,
      firstEligibleTransition: 4,
      transitionInterval: 4,
      maximumImpressionsPerDay: 2,
      minimumIntervalSeconds: 300,
      rewardedAdSuppressionSeconds: 600,
    };
    expect(parseServerMessageEnvelope({
      type: "bootstrap",
      requestId: "bootstrap-story-interstitial-disabled",
      sentAtUnixMs: 1_710_000_000_000,
      payload,
    })?.type).toBe("bootstrap");

    delete payload.playerState.storyInterstitialAd;
    expect(parseServerMessageEnvelope({
      type: "bootstrap",
      requestId: "bootstrap-story-interstitial-legacy",
      sentAtUnixMs: 1_710_000_000_000,
      payload,
    })?.type).toBe("bootstrap");
  });

  it.each([
    ["non-boolean enabled", { enabled: "true" }],
    ["missing enabled ad group", { adGroupId: null }],
    ["disabled policy retaining an ad group", {
      enabled: false,
      adGroupId: "ait-ad-test-interstitial-id",
    }],
    ["blank ad group", { adGroupId: "" }],
    ["non-canonical ad group", { adGroupId: "invalid ad group" }],
    ["zero first transition", { firstEligibleTransition: 0 }],
    ["fractional transition interval", { transitionInterval: 1.5 }],
    ["zero daily maximum", { maximumImpressionsPerDay: 0 }],
    ["negative cooldown", { minimumIntervalSeconds: -1 }],
    ["negative rewarded quiet period", { rewardedAdSuppressionSeconds: -1 }],
  ])("rejects malformed story interstitial policy: %s", (_name, override) => {
    const leaderboard = createFallbackLeaderboard("daily", "첫 발걸음", 0);
    const payload = createFallbackBootstrap({
      tickets: 5,
      leaderboard,
      equippedTitle: "첫 발걸음",
      points: 0,
    });
    Object.assign(payload.playerState, {
      storyInterstitialAd: {
        enabled: true,
        adGroupId: "ait-ad-test-interstitial-id",
        firstEligibleTransition: 4,
        transitionInterval: 4,
        maximumImpressionsPerDay: 2,
        minimumIntervalSeconds: 300,
        rewardedAdSuppressionSeconds: 600,
        ...override,
      },
    });

    expect(parseServerMessageEnvelope({
      type: "bootstrap",
      requestId: "bootstrap-story-interstitial-invalid",
      sentAtUnixMs: 1_710_000_000_000,
      payload,
    })).toBeUndefined();
  });

  it("validates the additive ad reward grant response", () => {
    expect(parseServerMessageEnvelope({
      type: "adRewardGranted",
      requestId: "ad-reward-success",
      sentAtUnixMs: 1_710_000_000_000,
      payload: {
        dayId: "20260719",
        remainingTickets: 1,
        adBonusTicketsGrantedToday: 1,
      },
    })?.type).toBe("adRewardGranted");

    expect(parseServerMessageEnvelope({
      type: "adRewardGranted",
      requestId: "ad-reward-invalid",
      sentAtUnixMs: 1_710_000_000_000,
      payload: {
        dayId: "20260719",
        remainingTickets: 1,
        adBonusTicketsGrantedToday: -1,
      },
    })).toBeUndefined();
  });

  it("validates a one- through five-ticket batched share reward response", () => {
    for (const ticketsGranted of [1, 2, 3, 4, 5]) {
      expect(parseServerMessageEnvelope({
        type: "shareRewardGranted",
        requestId: `share-reward-${ticketsGranted}`,
        sentAtUnixMs: 1_710_000_000_000,
        payload: {
          dayId: "20260719",
          remainingTickets: ticketsGranted,
          ticketsGranted,
          shareBonusTicketsGrantedToday: ticketsGranted,
        },
      })?.type).toBe("shareRewardGranted");
    }

    for (const ticketsGranted of [0, 6]) {
      expect(parseServerMessageEnvelope({
        type: "shareRewardGranted",
        requestId: `share-reward-invalid-${ticketsGranted}`,
        sentAtUnixMs: 1_710_000_000_000,
        payload: {
          dayId: "20260719",
          remainingTickets: 0,
          ticketsGranted,
          shareBonusTicketsGrantedToday: 0,
        },
      })).toBeUndefined();
    }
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
