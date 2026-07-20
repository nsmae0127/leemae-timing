import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isEligibleRankingPromotionRound,
  RankingPromotionRewardController,
  RANKING_PROMOTION_AMOUNT,
  RANKING_PROMOTION_MAX_ATTEMPTS,
  resolveRankingPromotionCode,
  type PromotionRewardBridge,
} from "../../src/client/src/bridge/promotionReward";
import type { RoundResultPayload } from "../../src/client/src/protocol";

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.values.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, String(value));
  }
}

const context = {
  userId: "toss-user-1",
  dayId: "20260720",
  promotionCode: "TEST_RANKING_PROMOTION",
};

function round(
  overrides: Partial<RoundResultPayload> = {},
): RoundResultPayload {
  return {
    roundId: "round-1",
    targetDurationMs: 10_000,
    elapsedMs: 10_012,
    rawElapsedMs: 10_015,
    latencyCompensationMs: 3,
    scoreMs: 12,
    isPerfect: false,
    stoppedAtUnixMs: 1_784_500_000_000,
    leaderboardRecorded: true,
    isPersonalBest: true,
    seasonId: "daily:20260720",
    tier: "gold",
    achievementsRecorded: true,
    totalRoundsPlayed: 1,
    newAchievements: [],
    remainingTickets: 2,
    gameMode: "daily",
    isRankedAttempt: true,
    ...overrides,
  };
}

function createController(
  grantReward: PromotionRewardBridge,
  storage = new MemoryStorage(),
  now = () => 1_784_500_000_000,
  bridgeTimeoutMs = 15_000,
) {
  return {
    controller: new RankingPromotionRewardController({
      grantReward,
      storage,
      now,
      retryCooldownMs: 30_000,
      bridgeTimeoutMs,
    }),
    storage,
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("ranking promotion runtime configuration", () => {
  it("requires explicit enablement and a profile-matched code", () => {
    vi.stubEnv("VITE_RANKING_PROMOTION_ENABLED", "true");
    vi.stubEnv("VITE_AUTH_MODE", "toss-qa");
    vi.stubEnv("VITE_RANKING_PROMOTION_CODE", "TEST_RANKING_PROMOTION");
    expect(resolveRankingPromotionCode()).toBe("TEST_RANKING_PROMOTION");

    vi.stubEnv("VITE_RANKING_PROMOTION_CODE", "LIVE_RANKING_PROMOTION");
    expect(resolveRankingPromotionCode()).toBeUndefined();

    vi.stubEnv("VITE_RANKING_PROMOTION_ENABLED", "false");
    expect(resolveRankingPromotionCode()).toBeUndefined();
  });
});

describe("ranking promotion eligibility", () => {
  it("requires a verified daily ranked result recorded in the leaderboard", () => {
    expect(isEligibleRankingPromotionRound(round())).toBe(true);
    expect(isEligibleRankingPromotionRound(round({ gameMode: "story" }))).toBe(false);
    expect(isEligibleRankingPromotionRound(round({ isRankedAttempt: false }))).toBe(false);
    expect(isEligibleRankingPromotionRound(round({ leaderboardRecorded: false }))).toBe(false);
  });
});

describe("ranking promotion reward claim", () => {
  it("grants exactly the registered 10 Toss Points and caches the reward key", async () => {
    const grantReward = vi.fn<PromotionRewardBridge>()
      .mockResolvedValue({ key: "reward-key-1" });
    const { controller } = createController(grantReward);

    await expect(controller.claim(round(), context)).resolves.toEqual({
      status: "granted",
      source: "fresh",
      rewardKey: "reward-key-1",
      errorCode: undefined,
    });
    expect(grantReward).toHaveBeenCalledWith({
      params: {
        promotionCode: context.promotionCode,
        amount: RANKING_PROMOTION_AMOUNT,
      },
    });

    await expect(controller.claim(round({ roundId: "round-2" }), context))
      .resolves.toMatchObject({ status: "granted", source: "cache" });
    expect(grantReward).toHaveBeenCalledTimes(1);
  });

  it("does not call the native bridge for ineligible or disabled claims", async () => {
    const grantReward = vi.fn<PromotionRewardBridge>();
    const { controller } = createController(grantReward);

    await expect(controller.claim(
      round({ leaderboardRecorded: false }),
      context,
    )).resolves.toEqual({ status: "notEligible" });
    await expect(controller.claim(
      round(),
      { ...context, promotionCode: " " },
    )).resolves.toEqual({ status: "disabled" });
    expect(grantReward).not.toHaveBeenCalled();
  });

  it("coalesces concurrent calls and persists pending before awaiting the bridge", async () => {
    let resolveBridge: ((value: { key: string }) => void) | undefined;
    const grantReward = vi.fn<PromotionRewardBridge>(() => new Promise(resolve => {
      resolveBridge = resolve;
    }));
    const { controller } = createController(grantReward);

    const first = controller.claim(round(), context);
    const second = controller.claim(round(), context);

    expect(grantReward).toHaveBeenCalledTimes(1);
    expect(controller.readState(context)).toMatchObject({
      status: "pending",
      attemptCount: 1,
      eligibleRoundId: "round-1",
    });

    resolveBridge?.({ key: "reward-key-2" });
    await expect(Promise.all([first, second])).resolves.toEqual([
      expect.objectContaining({ status: "granted" }),
      expect.objectContaining({ status: "granted" }),
    ]);
  });

  it("treats 4113 as a completed idempotent recovery", async () => {
    const grantReward = vi.fn<PromotionRewardBridge>()
      .mockResolvedValue({ errorCode: "4113", message: "already granted" });
    const { controller } = createController(grantReward);

    await expect(controller.claim(round(), context)).resolves.toMatchObject({
      status: "granted",
      source: "alreadyGranted",
      errorCode: "4113",
    });
    expect(controller.readState(context)).toMatchObject({
      status: "granted",
      lastErrorCode: "4113",
    });
  });

  it("keeps transient failures pending and retries only after cooldown", async () => {
    let timestamp = 1_784_500_000_000;
    const grantReward = vi.fn<PromotionRewardBridge>()
      .mockResolvedValueOnce({ errorCode: "4110", message: "retry" })
      .mockResolvedValueOnce({ key: "reward-key-after-retry" });
    const { controller } = createController(
      grantReward,
      new MemoryStorage(),
      () => timestamp,
    );

    const first = await controller.claim(round(), context);
    expect(first).toMatchObject({
      status: "pending",
      errorCode: "4110",
      retryAtUnixMs: timestamp + 30_000,
    });

    await expect(controller.retryPending(context)).resolves.toMatchObject({
      status: "pending",
      errorCode: "4110",
    });
    expect(grantReward).toHaveBeenCalledTimes(1);

    timestamp += 30_001;
    await expect(controller.retryPending(context)).resolves.toMatchObject({
      status: "granted",
      rewardKey: "reward-key-after-retry",
    });
    expect(grantReward).toHaveBeenCalledTimes(2);
  });

  it("recovers a persisted pending claim after a WebView restart", async () => {
    let timestamp = 1_784_500_000_000;
    const storage = new MemoryStorage();
    const firstBridge = vi.fn<PromotionRewardBridge>()
      .mockResolvedValue({ errorCode: "4110", message: "retry" });
    const firstController = createController(
      firstBridge,
      storage,
      () => timestamp,
    ).controller;
    await firstController.claim(round(), context);

    timestamp += 30_001;
    const secondBridge = vi.fn<PromotionRewardBridge>()
      .mockResolvedValue({ key: "recovered-key" });
    const secondController = createController(
      secondBridge,
      storage,
      () => timestamp,
    ).controller;

    await expect(secondController.retryPending(context)).resolves.toMatchObject({
      status: "granted",
      rewardKey: "recovered-key",
    });
    expect(secondBridge).toHaveBeenCalledTimes(1);
  });

  it("keeps an unsupported app retryable without marking it granted", async () => {
    let timestamp = 1_784_500_000_000;
    const grantReward = vi.fn<PromotionRewardBridge>()
      .mockResolvedValue(undefined);
    const { controller } = createController(
      grantReward,
      new MemoryStorage(),
      () => timestamp,
    );

    await expect(controller.claim(round(), context)).resolves.toMatchObject({
      status: "unsupported",
      errorCode: "UNSUPPORTED",
    });
    expect(controller.readState(context)).toMatchObject({
      status: "pending",
      lastErrorCode: "UNSUPPORTED",
    });

    timestamp += 300_000;
    await expect(controller.retryPending(context)).resolves.toMatchObject({
      status: "unsupported",
    });
    expect(grantReward).toHaveBeenCalledTimes(1);
  });

  it("normalizes malformed native responses into a retryable error", async () => {
    const grantReward = vi.fn<PromotionRewardBridge>()
      .mockResolvedValue(null as never);
    const { controller } = createController(grantReward);

    await expect(controller.claim(round(), context)).resolves.toMatchObject({
      status: "pending",
      errorCode: "ERROR",
    });
  });

  it.each([
    ["40000", "misconfigured"],
    ["4105", "ended"],
    ["4100", "misconfigured"],
    ["4108", "misconfigured"],
    ["4109", "ended"],
    ["4114", "misconfigured"],
    ["4116", "misconfigured"],
  ] as const)("classifies terminal error %s as %s", async (errorCode, status) => {
    const grantReward = vi.fn<PromotionRewardBridge>()
      .mockResolvedValue({ errorCode });
    const { controller } = createController(grantReward);

    await expect(controller.claim(round(), context)).resolves.toMatchObject({
      status,
      errorCode,
    });
    await controller.retryPending(context);
    expect(grantReward).toHaveBeenCalledTimes(1);
  });

  it("stops retrying after the promotion budget is exhausted", async () => {
    const grantReward = vi.fn<PromotionRewardBridge>()
      .mockResolvedValue({ errorCode: "4112", message: "budget exhausted" });
    const { controller } = createController(grantReward);

    await expect(controller.claim(round(), context)).resolves.toMatchObject({
      status: "exhausted",
      errorCode: "4112",
    });
    expect(controller.readState(context)).toMatchObject({
      status: "terminal",
      terminalStatus: "exhausted",
      lastErrorCode: "4112",
    });

    await expect(controller.retryPending(context)).resolves.toMatchObject({
      status: "exhausted",
    });
    expect(grantReward).toHaveBeenCalledTimes(1);
  });

  it("caps automatic recovery attempts for persistent transient failures", async () => {
    let timestamp = 1_784_500_000_000;
    const grantReward = vi.fn<PromotionRewardBridge>()
      .mockResolvedValue({ errorCode: "4110", message: "retry" });
    const { controller } = createController(
      grantReward,
      new MemoryStorage(),
      () => timestamp,
    );

    let outcome = await controller.claim(round(), context);
    while (outcome.status === "pending") {
      timestamp = (outcome.retryAtUnixMs ?? timestamp) + 1;
      outcome = await controller.retryPending(context);
    }

    expect(outcome).toMatchObject({
      status: "misconfigured",
      errorCode: "4110",
    });
    expect(grantReward).toHaveBeenCalledTimes(
      RANKING_PROMOTION_MAX_ATTEMPTS,
    );
  });

  it("times out a stuck native bridge without blocking later recovery", async () => {
    vi.useFakeTimers();
    let timestamp = 1_784_500_000_000;
    const grantReward = vi.fn<PromotionRewardBridge>()
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockResolvedValueOnce({ key: "reward-after-timeout" });
    const { controller } = createController(
      grantReward,
      new MemoryStorage(),
      () => timestamp,
      1_000,
    );

    const first = controller.claim(round(), context);
    await vi.advanceTimersByTimeAsync(1_001);
    await expect(first).resolves.toMatchObject({
      status: "pending",
      errorCode: "BRIDGE_TIMEOUT",
    });

    timestamp += 30_001;
    await expect(controller.retryPending(context)).resolves.toMatchObject({
      status: "granted",
      rewardKey: "reward-after-timeout",
    });
  });

  it("persists and reports a native success that arrives after the timeout", async () => {
    vi.useFakeTimers();
    let resolveBridge: ((value: { key: string }) => void) | undefined;
    const grantReward = vi.fn<PromotionRewardBridge>(() => new Promise(resolve => {
      resolveBridge = resolve;
    }));
    const onLateOutcome = vi.fn();
    const controller = new RankingPromotionRewardController({
      grantReward,
      storage: new MemoryStorage(),
      now: () => 1_784_500_000_000,
      retryCooldownMs: 30_000,
      bridgeTimeoutMs: 1_000,
      onLateOutcome,
    });

    const claim = controller.claim(round(), context);
    await vi.advanceTimersByTimeAsync(1_001);
    await expect(claim).resolves.toMatchObject({
      status: "pending",
      errorCode: "BRIDGE_TIMEOUT",
    });

    resolveBridge?.({ key: "late-reward-key" });
    await vi.runAllTicks();

    expect(controller.readState(context)).toMatchObject({
      status: "granted",
      rewardKey: "late-reward-key",
    });
    expect(onLateOutcome).toHaveBeenCalledWith(expect.objectContaining({
      status: "granted",
      source: "fresh",
      rewardKey: "late-reward-key",
    }));
  });

  it("never downgrades a late grant when a newer retry fails afterward", async () => {
    vi.useFakeTimers();
    let timestamp = 1_784_500_000_000;
    let resolveFirst: ((value: { key: string }) => void) | undefined;
    let resolveSecond:
      | ((value: { errorCode: string; message: string }) => void)
      | undefined;
    const grantReward = vi.fn<PromotionRewardBridge>()
      .mockImplementationOnce(() => new Promise(resolve => {
        resolveFirst = resolve;
      }))
      .mockImplementationOnce(() => new Promise(resolve => {
        resolveSecond = resolve;
      }));
    const controller = createController(
      grantReward,
      new MemoryStorage(),
      () => timestamp,
      1_000,
    ).controller;

    const first = controller.claim(round(), context);
    await vi.advanceTimersByTimeAsync(1_001);
    await expect(first).resolves.toMatchObject({
      status: "pending",
      errorCode: "BRIDGE_TIMEOUT",
    });

    timestamp += 30_001;
    const retry = controller.retryPending(context);
    resolveFirst?.({ key: "late-granted-key" });
    await vi.runAllTicks();
    expect(controller.readState(context)).toMatchObject({
      status: "granted",
      rewardKey: "late-granted-key",
    });

    resolveSecond?.({ errorCode: "4105", message: "ended" });
    await expect(retry).resolves.toMatchObject({
      status: "granted",
      source: "cache",
      rewardKey: "late-granted-key",
    });
    expect(controller.readState(context)).toMatchObject({
      status: "granted",
      rewardKey: "late-granted-key",
    });
  });

  it("lets a definitive late grant supersede an earlier terminal retry response", async () => {
    vi.useFakeTimers();
    let timestamp = 1_784_500_000_000;
    let resolveFirst: ((value: { key: string }) => void) | undefined;
    const onLateOutcome = vi.fn();
    const grantReward = vi.fn<PromotionRewardBridge>()
      .mockImplementationOnce(() => new Promise(resolve => {
        resolveFirst = resolve;
      }))
      .mockResolvedValueOnce({ errorCode: "4105", message: "ended" });
    const controller = new RankingPromotionRewardController({
      grantReward,
      storage: new MemoryStorage(),
      now: () => timestamp,
      retryCooldownMs: 30_000,
      bridgeTimeoutMs: 1_000,
      onLateOutcome,
    });

    const first = controller.claim(round(), context);
    await vi.advanceTimersByTimeAsync(1_001);
    await expect(first).resolves.toMatchObject({
      status: "pending",
      errorCode: "BRIDGE_TIMEOUT",
    });

    timestamp += 30_001;
    await expect(controller.retryPending(context)).resolves.toMatchObject({
      status: "ended",
      errorCode: "4105",
    });

    resolveFirst?.({ key: "late-after-terminal-key" });
    await vi.runAllTicks();

    expect(controller.readState(context)).toMatchObject({
      status: "granted",
      rewardKey: "late-after-terminal-key",
    });
    expect(onLateOutcome).toHaveBeenCalledWith(expect.objectContaining({
      status: "granted",
      source: "fresh",
      rewardKey: "late-after-terminal-key",
    }));
  });

  it("discards corrupt or mismatched storage instead of suppressing a valid claim", async () => {
    const storage = new MemoryStorage();
    storage.setItem(
      "timing.promotion.ranking.v1:toss-user-1:TEST_RANKING_PROMOTION",
      JSON.stringify({
        version: 1,
        userId: context.userId,
        dayId: context.dayId,
        promotionCode: context.promotionCode,
        amount: 999,
        eligibleRoundId: "forged",
        status: "granted",
        attemptCount: 1,
        lastAttemptAtUnixMs: 1,
      }),
    );
    const grantReward = vi.fn<PromotionRewardBridge>()
      .mockResolvedValue({ key: "valid-key" });
    const { controller } = createController(grantReward, storage);

    await expect(controller.claim(round(), context)).resolves.toMatchObject({
      status: "granted",
      rewardKey: "valid-key",
    });
    expect(grantReward).toHaveBeenCalledTimes(1);
  });

  it("retains active-WebView single-flight protection when storage throws", async () => {
    const brokenStorage: Storage = {
      length: 0,
      clear: () => {
        throw new Error("blocked");
      },
      getItem: () => {
        throw new Error("blocked");
      },
      key: () => null,
      removeItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    const grantReward = vi.fn<PromotionRewardBridge>()
      .mockResolvedValue({ key: "memory-key" });
    const { controller } = createController(grantReward, brokenStorage);

    await controller.claim(round(), context);
    await controller.claim(round({ roundId: "round-2" }), context);
    expect(grantReward).toHaveBeenCalledTimes(1);
  });
});
