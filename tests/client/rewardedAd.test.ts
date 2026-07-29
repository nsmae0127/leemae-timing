import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AIT_TEST_REWARDED_AD_GROUP_ID,
  clearPendingRankingTicketAdRewardClaim,
  createPendingRankingTicketAdRewardClaim,
  isRankingTicketRewardedAdAvailable,
  RankingTicketRewardedAdController,
  RANKING_TICKET_AD_REWARD_AMOUNT,
  RANKING_TICKET_AD_REWARD_UNIT,
  isVerifiedRankingTicketAdReward,
  readPendingRankingTicketAdRewardClaim,
  readPendingRankingTicketAdRewardRecord,
  type RankingTicketRewardedAdControllerOptions,
} from "../../src/client/src/bridge/rewardedAd";

type LoadBridge = NonNullable<RankingTicketRewardedAdControllerOptions["loadAd"]>;
type ShowBridge = NonNullable<RankingTicketRewardedAdControllerOptions["showAd"]>;
type LoadParams = Parameters<LoadBridge>[0];
type ShowParams = Parameters<ShowBridge>[0];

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

function createLoadBridge(supported = true) {
  let callbacks: LoadParams | undefined;
  const cleanup = vi.fn();
  const bridge = Object.assign(
    vi.fn((params: LoadParams) => {
      callbacks = params;
      return cleanup;
    }),
    { isSupported: vi.fn(() => supported) },
  ) as LoadBridge;

  return {
    bridge,
    cleanup,
    loaded: () => callbacks?.onEvent({ type: "loaded" }),
    fail: (error = new Error("load failed")) => callbacks?.onError(error),
  };
}

function createShowBridge(supported = true) {
  let callbacks: ShowParams | undefined;
  const cleanup = vi.fn();
  const bridge = Object.assign(
    vi.fn((params: ShowParams) => {
      callbacks = params;
      return cleanup;
    }),
    { isSupported: vi.fn(() => supported) },
  ) as ShowBridge;

  return {
    bridge,
    cleanup,
    event: (event: Parameters<ShowParams["onEvent"]>[0]) => callbacks?.onEvent(event),
    fail: (error = new Error("show failed")) => callbacks?.onError(error),
  };
}

beforeEach(() => {
  vi.stubGlobal("localStorage", new MemoryStorage());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Apps in Toss rewarded-ad configuration", () => {
  it("accepts only the exact registered ranking-ticket payload", () => {
    expect(isVerifiedRankingTicketAdReward({
      unitType: RANKING_TICKET_AD_REWARD_UNIT,
      unitAmount: RANKING_TICKET_AD_REWARD_AMOUNT,
    })).toBe(true);
    expect(isVerifiedRankingTicketAdReward({
      unitType: "랭킹 티켓",
      unitAmount: 1,
    })).toBe(false);
    expect(isVerifiedRankingTicketAdReward({
      unitType: RANKING_TICKET_AD_REWARD_UNIT,
      unitAmount: 2,
    })).toBe(false);
    expect(isVerifiedRankingTicketAdReward({
      unitType: "Reward",
      unitAmount: 1,
    }, AIT_TEST_REWARDED_AD_GROUP_ID)).toBe(true);
    expect(isVerifiedRankingTicketAdReward({
      unitType: "",
      unitAmount: 1,
    }, AIT_TEST_REWARDED_AD_GROUP_ID)).toBe(false);
  });

  it("falls back from an unavailable ad unless an earned claim is pending", () => {
    expect(isRankingTicketRewardedAdAvailable("unavailable", false)).toBe(false);
    expect(isRankingTicketRewardedAdAvailable("disabled", false)).toBe(false);
    expect(isRankingTicketRewardedAdAvailable("loading", false)).toBe(true);
    expect(isRankingTicketRewardedAdAvailable("unavailable", true)).toBe(true);
  });
});

describe("ranking-ticket rewarded-ad recovery", () => {
  const context = {
    userId: "toss-user-1",
    dayId: "20260719",
    adGroupId: AIT_TEST_REWARDED_AD_GROUP_ID,
  };
  const reward = {
    rewardUnit: RANKING_TICKET_AD_REWARD_UNIT,
    rewardAmount: RANKING_TICKET_AD_REWARD_AMOUNT,
  } as const;

  it("persists an exact claim synchronously and restores it after WebView recovery", () => {
    const created = createPendingRankingTicketAdRewardClaim(context, reward, 1);

    expect(created.claimId).toMatch(/^[0-9a-f]{32}$/);
    expect(created.receiptToken).toBe(`ait-rewarded-ad:${created.claimId}`);
    expect(created).not.toHaveProperty("adOpportunityIndex");
    expect(readPendingRankingTicketAdRewardClaim(context)).toEqual(created);
    expect(readPendingRankingTicketAdRewardRecord(context)).toEqual({
      claim: created,
      adOpportunityIndex: 1,
    });

    clearPendingRankingTicketAdRewardClaim(context);
    expect(readPendingRankingTicketAdRewardClaim(context)).toBeUndefined();
  });

  it("restores legacy claim-only storage without sending local metadata", () => {
    const created = createPendingRankingTicketAdRewardClaim(context, reward, 2);
    const storageKey = localStorage.key(0);
    expect(storageKey).toBeTruthy();
    localStorage.setItem(storageKey!, JSON.stringify(created));

    const restored = readPendingRankingTicketAdRewardRecord(context);

    expect(restored?.claim).toEqual(created);
    expect(restored?.claim).not.toHaveProperty("adOpportunityIndex");
    expect(restored?.adOpportunityIndex).toBeUndefined();
  });

  it("deletes a pending claim when its configured ad group no longer matches", () => {
    createPendingRankingTicketAdRewardClaim(context, reward);
    const changedContext = { ...context, adGroupId: "ait.live.replacement" };

    expect(readPendingRankingTicketAdRewardClaim(changedContext)).toBeUndefined();
    expect(localStorage.length).toBe(0);
  });

  it("rejects a context that is not bound to a server day and authenticated user", () => {
    expect(() => createPendingRankingTicketAdRewardClaim(
      { ...context, dayId: "today" },
      reward,
    )).toThrow("광고 보상 사용자 정보를 확인하지 못했어요.");
  });
});

describe("ranking-ticket rewarded-ad lifecycle", () => {
  it("follows load → show and verifies the reward only on userEarnedReward", async () => {
    const load = createLoadBridge();
    const show = createShowBridge();
    const onVerifiedReward = vi.fn();
    const onLifecycleEvent = vi.fn();
    const controller = new RankingTicketRewardedAdController({
      adGroupId: AIT_TEST_REWARDED_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
      onVerifiedReward,
      onLifecycleEvent,
    });

    expect(controller.currentStatus).toBe("idle");
    expect(await controller.showIfReady()).toBe("skipped");
    expect(show.bridge).not.toHaveBeenCalled();

    expect(controller.preload()).toBe(true);
    expect(controller.currentStatus).toBe("loading");
    expect(onLifecycleEvent).toHaveBeenCalledWith("load_started");
    expect(load.bridge).toHaveBeenCalledWith(expect.objectContaining({
      options: { adGroupId: AIT_TEST_REWARDED_AD_GROUP_ID },
    }));

    load.loaded();
    expect(controller.currentStatus).toBe("ready");
    expect(onLifecycleEvent).toHaveBeenCalledWith("load_succeeded");

    const result = controller.showIfReady();
    const nativeLifecycle = controller.waitForNativeLifecycle();
    let nativeFinished = false;
    void nativeLifecycle.then(() => {
      nativeFinished = true;
    });
    expect(controller.currentStatus).toBe("showing");
    expect(load.cleanup).toHaveBeenCalledOnce();

    show.event({ type: "impression" });
    show.event({ type: "impression" });
    show.event({
      type: "userEarnedReward",
      data: {
        unitType: "Reward",
        unitAmount: RANKING_TICKET_AD_REWARD_AMOUNT,
      },
    });
    show.event({
      type: "userEarnedReward",
      data: {
        unitType: RANKING_TICKET_AD_REWARD_UNIT,
        unitAmount: RANKING_TICKET_AD_REWARD_AMOUNT,
      },
    });
    expect(onVerifiedReward).toHaveBeenCalledOnce();
    expect(onVerifiedReward).toHaveBeenCalledWith({
      rewardUnit: RANKING_TICKET_AD_REWARD_UNIT,
      rewardAmount: RANKING_TICKET_AD_REWARD_AMOUNT,
    });
    expect(onLifecycleEvent).toHaveBeenCalledWith("reward_earned");
    await expect(result).resolves.toBe("rewarded");
    await Promise.resolve();
    expect(nativeFinished).toBe(false);
    expect(show.cleanup).not.toHaveBeenCalled();
    expect(controller.currentStatus).toBe("showing");

    show.event({ type: "dismissed" });
    await nativeLifecycle;
    expect(
      onLifecycleEvent.mock.calls.filter(([event]) => event === "reward_earned"),
    ).toHaveLength(1);
    expect(
      onLifecycleEvent.mock.calls.filter(([event]) => event === "impression"),
    ).toHaveLength(1);
    expect(onLifecycleEvent).not.toHaveBeenCalledWith("dismissed");
    expect(onLifecycleEvent).not.toHaveBeenCalledWith("show_failed");
    expect(nativeFinished).toBe(true);
    expect(show.cleanup).toHaveBeenCalledOnce();
    expect(controller.currentStatus).toBe("idle");
  });

  it("grants immediately and cleans up later when Toss omits dismissed", async () => {
    vi.useFakeTimers();
    const load = createLoadBridge();
    const show = createShowBridge();
    const onVerifiedReward = vi.fn();
    const controller = new RankingTicketRewardedAdController({
      adGroupId: AIT_TEST_REWARDED_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
      showTimeoutMs: 500,
      onVerifiedReward,
    });

    controller.preload();
    load.loaded();
    const result = controller.showIfReady();
    const nativeLifecycle = controller.waitForNativeLifecycle();
    show.event({
      type: "userEarnedReward",
      data: {
        unitType: RANKING_TICKET_AD_REWARD_UNIT,
        unitAmount: RANKING_TICKET_AD_REWARD_AMOUNT,
      },
    });

    await expect(result).resolves.toBe("rewarded");
    expect(onVerifiedReward).toHaveBeenCalledOnce();
    expect(show.cleanup).not.toHaveBeenCalled();
    expect(controller.currentStatus).toBe("showing");

    await vi.advanceTimersByTimeAsync(500);
    await nativeLifecycle;

    expect(show.cleanup).toHaveBeenCalledOnce();
    expect(controller.currentStatus).toBe("idle");
  });

  it("does not verify or grant a mismatched native reward payload", async () => {
    const load = createLoadBridge();
    const show = createShowBridge();
    const onVerifiedReward = vi.fn();
    const onDiagnostic = vi.fn();
    const onLifecycleEvent = vi.fn();
    const controller = new RankingTicketRewardedAdController({
      adGroupId: AIT_TEST_REWARDED_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
      onVerifiedReward,
      onDiagnostic,
      onLifecycleEvent,
    });

    controller.preload();
    load.loaded();
    const result = controller.showIfReady();

    show.event({
      type: "userEarnedReward",
      data: { unitType: "coin", unitAmount: 999 },
    });
    show.event({ type: "dismissed" });

    await expect(result).resolves.toBe("dismissed");
    expect(onVerifiedReward).not.toHaveBeenCalled();
    expect(onDiagnostic).toHaveBeenCalledWith("reward", expect.any(Error));
    expect(onLifecycleEvent).not.toHaveBeenCalledWith("reward_earned");
    expect(onLifecycleEvent).toHaveBeenCalledTimes(4);
    expect(onLifecycleEvent).toHaveBeenLastCalledWith("dismissed");
  });

  it("marks the ad unavailable after a native display error", async () => {
    const load = createLoadBridge();
    const show = createShowBridge();
    const controller = new RankingTicketRewardedAdController({
      adGroupId: AIT_TEST_REWARDED_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
    });

    controller.preload();
    load.loaded();
    const result = controller.showIfReady();
    show.event({ type: "failedToShow" });

    await expect(result).resolves.toBe("failed");
    expect(controller.currentStatus).toBe("unavailable");
    expect(controller.preload()).toBe(false);
  });

  it("marks the ad unavailable and unregisters callbacks when loading times out", () => {
    vi.useFakeTimers();
    const load = createLoadBridge();
    const show = createShowBridge();
    const onDiagnostic = vi.fn();
    const onLifecycleEvent = vi.fn();
    const controller = new RankingTicketRewardedAdController({
      adGroupId: AIT_TEST_REWARDED_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
      loadTimeoutMs: 500,
      onDiagnostic,
      onLifecycleEvent,
    });

    controller.preload();
    vi.advanceTimersByTime(500);

    expect(controller.currentStatus).toBe("unavailable");
    expect(load.cleanup).toHaveBeenCalledOnce();
    expect(onDiagnostic).toHaveBeenCalledWith("load", expect.any(Error));
    load.fail(new Error("late load error"));
    expect(
      onLifecycleEvent.mock.calls.filter(([event]) => event === "load_failed"),
    ).toHaveLength(1);
  });

  it("marks the ad unavailable when the load bridge reports an error", () => {
    const load = createLoadBridge();
    const show = createShowBridge();
    const controller = new RankingTicketRewardedAdController({
      adGroupId: AIT_TEST_REWARDED_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
    });

    controller.preload();
    load.fail();

    expect(controller.currentStatus).toBe("unavailable");
    expect(controller.preload()).toBe(false);
  });

  it("reloads an unavailable ad only once after a bounded delay", () => {
    vi.useFakeTimers();
    const load = createLoadBridge();
    const show = createShowBridge();
    const onLifecycleEvent = vi.fn();
    const controller = new RankingTicketRewardedAdController({
      adGroupId: AIT_TEST_REWARDED_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
      unavailableReloadDelayMs: 500,
      onLifecycleEvent,
    });

    controller.preload();
    load.fail();
    expect(controller.currentStatus).toBe("unavailable");
    expect(controller.retryUnavailableOnce()).toBe(true);
    expect(controller.retryUnavailableOnce()).toBe(false);

    vi.advanceTimersByTime(499);
    expect(load.bridge).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1);
    expect(load.bridge).toHaveBeenCalledTimes(2);
    expect(controller.currentStatus).toBe("loading");

    load.fail(new Error("retry failed"));
    expect(controller.currentStatus).toBe("unavailable");
    expect(controller.retryUnavailableOnce()).toBe(false);
    vi.advanceTimersByTime(1_000);
    expect(load.bridge).toHaveBeenCalledTimes(2);
    expect(
      onLifecycleEvent.mock.calls.filter(([event]) => event === "load_started"),
    ).toHaveLength(2);
    expect(
      onLifecycleEvent.mock.calls.filter(([event]) => event === "load_failed"),
    ).toHaveLength(2);
  });

  it("cancels a scheduled unavailable reload when disposed", () => {
    vi.useFakeTimers();
    const load = createLoadBridge();
    const show = createShowBridge();
    const controller = new RankingTicketRewardedAdController({
      adGroupId: AIT_TEST_REWARDED_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
      unavailableReloadDelayMs: 500,
    });

    controller.preload();
    load.fail();
    expect(controller.retryUnavailableOnce()).toBe(true);
    controller.dispose();
    vi.advanceTimersByTime(500);

    expect(load.bridge).toHaveBeenCalledOnce();
    expect(controller.currentStatus).toBe("disabled");
  });

  it("stays disabled when either native bridge is unsupported", () => {
    const load = createLoadBridge(false);
    const show = createShowBridge();
    const controller = new RankingTicketRewardedAdController({
      adGroupId: AIT_TEST_REWARDED_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
    });

    expect(controller.currentStatus).toBe("disabled");
    expect(controller.preload()).toBe(false);
    expect(load.bridge).not.toHaveBeenCalled();
  });

  it("stays disabled when the server does not provide an ad group ID", () => {
    const load = createLoadBridge();
    const show = createShowBridge();
    const controller = new RankingTicketRewardedAdController({
      loadAd: load.bridge,
      showAd: show.bridge,
    });

    expect(controller.currentStatus).toBe("disabled");
    expect(controller.preload()).toBe(false);
    expect(load.bridge.isSupported).not.toHaveBeenCalled();
    expect(show.bridge.isSupported).not.toHaveBeenCalled();
  });

  it("keeps a verified reward authoritative if a later native error occurs", async () => {
    const load = createLoadBridge();
    const show = createShowBridge();
    const onVerifiedReward = vi.fn();
    const onLifecycleEvent = vi.fn();
    const controller = new RankingTicketRewardedAdController({
      adGroupId: AIT_TEST_REWARDED_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
      onVerifiedReward,
      onLifecycleEvent,
    });

    controller.preload();
    load.loaded();
    const result = controller.showIfReady();
    show.event({
      type: "userEarnedReward",
      data: {
        unitType: RANKING_TICKET_AD_REWARD_UNIT,
        unitAmount: RANKING_TICKET_AD_REWARD_AMOUNT,
      },
    });
    show.fail();

    await expect(result).resolves.toBe("rewarded");
    expect(onVerifiedReward).toHaveBeenCalledOnce();
    expect(
      onLifecycleEvent.mock.calls.filter(([event]) => event === "reward_earned"),
    ).toHaveLength(1);
    expect(onLifecycleEvent).not.toHaveBeenCalledWith("show_failed");
    expect(onLifecycleEvent).not.toHaveBeenCalledWith("dismissed");
  });

  it("cleans up correctly when a bridge emits events synchronously", async () => {
    const loadCleanup = vi.fn();
    const showCleanup = vi.fn();
    const loadBridge = Object.assign(
      vi.fn((params: LoadParams) => {
        params.onEvent({ type: "loaded" });
        return loadCleanup;
      }),
      { isSupported: vi.fn(() => true) },
    ) as LoadBridge;
    const showBridge = Object.assign(
      vi.fn((params: ShowParams) => {
        params.onEvent({
          type: "userEarnedReward",
          data: {
            unitType: RANKING_TICKET_AD_REWARD_UNIT,
            unitAmount: RANKING_TICKET_AD_REWARD_AMOUNT,
          },
        });
        params.onEvent({ type: "dismissed" });
        return showCleanup;
      }),
      { isSupported: vi.fn(() => true) },
    ) as ShowBridge;
    const controller = new RankingTicketRewardedAdController({
      adGroupId: AIT_TEST_REWARDED_AD_GROUP_ID,
      loadAd: loadBridge,
      showAd: showBridge,
    });

    expect(controller.preload()).toBe(true);
    expect(controller.currentStatus).toBe("ready");
    expect(loadCleanup).toHaveBeenCalledOnce();
    await expect(controller.showIfReady()).resolves.toBe("rewarded");
    expect(showCleanup).toHaveBeenCalledOnce();
    expect(controller.currentStatus).toBe("idle");
  });

  it("settles an active request and cleans up when disposed", async () => {
    const load = createLoadBridge();
    const show = createShowBridge();
    const controller = new RankingTicketRewardedAdController({
      adGroupId: AIT_TEST_REWARDED_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
    });

    controller.preload();
    load.loaded();
    const result = controller.showIfReady();
    const nativeLifecycle = controller.waitForNativeLifecycle();
    controller.dispose();

    await expect(result).resolves.toBe("skipped");
    await expect(nativeLifecycle).resolves.toBeUndefined();
    expect(show.cleanup).toHaveBeenCalledOnce();
    expect(controller.currentStatus).toBe("disabled");
  });
});
