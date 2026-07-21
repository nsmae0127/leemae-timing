import { describe, expect, it, vi } from "vitest";
import {
  collectContactsViralReward,
  CONTACTS_VIRAL_DEFAULT_TIMEOUT_MS,
  CONTACTS_VIRAL_REWARD_AMOUNT,
  CONTACTS_VIRAL_REWARD_UNIT,
  ShareRewardError,
  type ContactsViralStarter,
} from "../../src/client/src/bridge/shareReward";

const moduleId = "5cf78f1c-d0ab-45c3-a9b4-60b1069defdd";
const dayId = "20260719";

function createBridge() {
  let callbacks: Parameters<ContactsViralStarter>[0] | undefined;
  const cleanup = vi.fn();
  const start = vi.fn<ContactsViralStarter>(params => {
    callbacks = params;
    return cleanup;
  });

  return {
    start,
    cleanup,
    get callbacks() {
      if (!callbacks) throw new Error("Bridge was not started.");
      return callbacks;
    },
  };
}

function verifiedSend() {
  return {
    type: "sendViral" as const,
    data: {
      rewardAmount: CONTACTS_VIRAL_REWARD_AMOUNT,
      rewardUnit: CONTACTS_VIRAL_REWARD_UNIT,
    },
  };
}

describe("contactsViral reward lifecycle", () => {
  it("collects five verified sends into one idempotent claim and waits for native close", async () => {
    const bridge = createBridge();
    const onVerifiedReward = vi.fn();
    const onNativeOpenChange = vi.fn();
    let settled = false;
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      maxRewardCount: 5,
      isSupported: true,
      start: bridge.start,
      onVerifiedReward,
      onNativeOpenChange,
    }).finally(() => {
      settled = true;
    });

    for (let count = 0; count < 5; count += 1) {
      bridge.callbacks.onEvent(verifiedSend());
    }
    await Promise.resolve();

    expect(settled).toBe(false);
    expect(onVerifiedReward).toHaveBeenCalledTimes(5);
    expect(onVerifiedReward.mock.calls[0]?.[0]).toMatchObject({
      rewardAmount: 1,
    });
    expect(bridge.cleanup).not.toHaveBeenCalled();
    expect(onNativeOpenChange).toHaveBeenCalledTimes(1);
    expect(onNativeOpenChange).toHaveBeenLastCalledWith(true);

    bridge.callbacks.onEvent({
      type: "close",
      data: {
        closeReason: "clickBackButton",
        sentRewardsCount: 5,
        sentRewardAmount: 5,
        rewardUnit: CONTACTS_VIRAL_REWARD_UNIT,
      },
    });
    const claim = await reward;

    expect(claim).toMatchObject({
      source: "contactsViral",
      dayId,
      rewardAmount: 5,
      rewardUnit: "랭킹 티켓",
    });
    expect(claim.claimId).toMatch(/^[0-9a-f]{32}$/);
    expect(claim.receiptToken).toBe(`contacts-viral:${claim.claimId}`);
    expect(onVerifiedReward).toHaveBeenCalledTimes(5);
    expect(onVerifiedReward.mock.calls.map(call => call[0].rewardAmount))
      .toEqual([1, 2, 3, 4, 5]);
    expect(new Set(onVerifiedReward.mock.calls.map(call => call[0].claimId)).size)
      .toBe(1);
    expect(bridge.cleanup).toHaveBeenCalledTimes(1);
    expect(onNativeOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("waits for native close when only one daily share reward remains", async () => {
    const bridge = createBridge();
    let settled = false;
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      maxRewardCount: 1,
      isSupported: true,
      start: bridge.start,
    }).finally(() => {
      settled = true;
    });

    bridge.callbacks.onEvent(verifiedSend());
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(bridge.cleanup).not.toHaveBeenCalled();

    bridge.callbacks.onEvent({
      type: "close",
      data: {
        closeReason: "clickBackButton",
        sentRewardsCount: 1,
        sentRewardAmount: 1,
        rewardUnit: CONTACTS_VIRAL_REWARD_UNIT,
      },
    });

    await expect(reward).resolves.toMatchObject({ rewardAmount: 1 });
    expect(bridge.cleanup).toHaveBeenCalledTimes(1);
  });

  it("caps a native session above the remaining daily allowance before server claim", async () => {
    const bridge = createBridge();
    const onVerifiedReward = vi.fn();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      maxRewardCount: 2,
      isSupported: true,
      start: bridge.start,
      onVerifiedReward,
    });

    for (let count = 0; count < 4; count += 1) {
      bridge.callbacks.onEvent(verifiedSend());
    }
    bridge.callbacks.onEvent({
      type: "close",
      data: {
        closeReason: "clickBackButton",
        sentRewardsCount: 4,
        sentRewardAmount: 4,
        rewardUnit: CONTACTS_VIRAL_REWARD_UNIT,
      },
    });

    await expect(reward).resolves.toMatchObject({ rewardAmount: 2 });
    expect(onVerifiedReward.mock.calls.map(call => call[0].rewardAmount))
      .toEqual([1, 2]);
    expect(bridge.cleanup).toHaveBeenCalledTimes(1);
  });

  it("settles the verified count when the user closes before the session limit", async () => {
    const bridge = createBridge();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      maxRewardCount: 2,
      isSupported: true,
      start: bridge.start,
    });

    bridge.callbacks.onEvent(verifiedSend());
    bridge.callbacks.onEvent({
      type: "close",
      data: {
        closeReason: "clickBackButton",
        sentRewardsCount: 1,
        sentRewardAmount: 1,
        rewardUnit: CONTACTS_VIRAL_REWARD_UNIT,
      },
    });

    await expect(reward).resolves.toMatchObject({ rewardAmount: 1 });
    expect(bridge.cleanup).toHaveBeenCalledTimes(1);
  });

  it("uses a valid close summary when one or more sendViral events are missing", async () => {
    const bridge = createBridge();
    const onVerifiedReward = vi.fn();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      maxRewardCount: 2,
      isSupported: true,
      start: bridge.start,
      onVerifiedReward,
    });

    bridge.callbacks.onEvent({
      type: "close",
      data: {
        closeReason: "clickBackButton",
        sentRewardsCount: 2,
        sentRewardAmount: 2,
        rewardUnit: CONTACTS_VIRAL_REWARD_UNIT,
      },
    });

    await expect(reward).resolves.toMatchObject({ rewardAmount: 2 });
    expect(onVerifiedReward).toHaveBeenCalledTimes(1);
    expect(bridge.cleanup).toHaveBeenCalledTimes(1);
  });

  it("lets a valid close summary recover a missing later sendViral event", async () => {
    const bridge = createBridge();
    const onVerifiedReward = vi.fn();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      maxRewardCount: 2,
      isSupported: true,
      start: bridge.start,
      onVerifiedReward,
    });

    bridge.callbacks.onEvent(verifiedSend());
    bridge.callbacks.onEvent({
      type: "close",
      data: {
        closeReason: "clickBackButton",
        sentRewardsCount: 2,
        sentRewardAmount: 2,
        rewardUnit: CONTACTS_VIRAL_REWARD_UNIT,
      },
    });

    await expect(reward).resolves.toMatchObject({ rewardAmount: 2 });
    expect(onVerifiedReward.mock.calls.map(call => call[0].rewardAmount))
      .toEqual([1, 2]);
  });

  it.each([
    [2.5, 2.5, CONTACTS_VIRAL_REWARD_UNIT],
    [2, 1, CONTACTS_VIRAL_REWARD_UNIT],
    [1, 1, "티켓"],
    [1, undefined, CONTACTS_VIRAL_REWARD_UNIT],
  ])(
    "rejects an invalid close summary (count=%s, amount=%s, unit=%s)",
    async (sentRewardsCount, sentRewardAmount, rewardUnit) => {
      const bridge = createBridge();
      const reward = collectContactsViralReward({
        moduleId,
        dayId,
        maxRewardCount: 2,
        isSupported: true,
        start: bridge.start,
      });

      bridge.callbacks.onEvent({
        type: "close",
        data: {
          closeReason: "clickBackButton",
          sentRewardsCount,
          sentRewardAmount,
          rewardUnit,
        },
      });

      await expect(reward).rejects.toMatchObject({ code: "invalidReward" });
      expect(bridge.cleanup).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ["clickBackButton", "cancelled"],
    ["noReward", "noReward"],
  ] as const)("does not grant when close=%s reports no sends", async (closeReason, code) => {
    const bridge = createBridge();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      maxRewardCount: 2,
      isSupported: true,
      start: bridge.start,
    });

    bridge.callbacks.onEvent({
      type: "close",
      data: { closeReason, sentRewardsCount: 0 },
    });

    await expect(reward).rejects.toMatchObject({ code });
    expect(bridge.cleanup).toHaveBeenCalledTimes(1);
  });

  it.each([
    [2, CONTACTS_VIRAL_REWARD_UNIT],
    [CONTACTS_VIRAL_REWARD_AMOUNT, "티켓"],
  ])("rejects sendViral reward drift (%s, %s)", async (rewardAmount, rewardUnit) => {
    const bridge = createBridge();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      maxRewardCount: 2,
      isSupported: true,
      start: bridge.start,
    });

    bridge.callbacks.onEvent({
      type: "sendViral",
      data: { rewardAmount, rewardUnit },
    });

    await expect(reward).rejects.toMatchObject({ code: "invalidReward" });
    expect(bridge.cleanup).toHaveBeenCalledTimes(1);
  });

  it("recovers verified sends when the native session times out", async () => {
    vi.useFakeTimers();
    try {
      const bridge = createBridge();
      const onVerifiedReward = vi.fn();
      const reward = collectContactsViralReward({
        moduleId,
        dayId,
        maxRewardCount: 2,
        isSupported: true,
        start: bridge.start,
        onVerifiedReward,
        timeoutMs: 1_000,
      });

      bridge.callbacks.onEvent(verifiedSend());
      await vi.advanceTimersByTimeAsync(1_000);

      await expect(reward).resolves.toMatchObject({ rewardAmount: 1 });
      expect(onVerifiedReward).toHaveBeenCalledTimes(1);
      expect(bridge.cleanup).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a session timeout when no send was verified", async () => {
    vi.useFakeTimers();
    try {
      const bridge = createBridge();
      const reward = collectContactsViralReward({
        moduleId,
        dayId,
        maxRewardCount: 2,
        isSupported: true,
        start: bridge.start,
      });
      const rejection = expect(reward).rejects.toMatchObject({ code: "timeout" });

      await vi.advanceTimersByTimeAsync(CONTACTS_VIRAL_DEFAULT_TIMEOUT_MS);

      await rejection;
      expect(bridge.cleanup).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("persists a verified send before an abort so a later connection can recover it", async () => {
    const bridge = createBridge();
    const controller = new AbortController();
    const onVerifiedReward = vi.fn();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      maxRewardCount: 2,
      isSupported: true,
      start: bridge.start,
      onVerifiedReward,
      signal: controller.signal,
    });

    bridge.callbacks.onEvent(verifiedSend());
    controller.abort();

    await expect(reward).rejects.toMatchObject({ code: "cancelled" });
    expect(onVerifiedReward).toHaveBeenCalledWith(
      expect.objectContaining({ rewardAmount: 1 }),
    );
    expect(bridge.cleanup).toHaveBeenCalledTimes(1);
  });

  it("recovers verified sends when the bridge errors after a successful send", async () => {
    const bridge = createBridge();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      maxRewardCount: 2,
      isSupported: true,
      start: bridge.start,
    });

    bridge.callbacks.onEvent(verifiedSend());
    bridge.callbacks.onError(new Error("late native error"));

    await expect(reward).resolves.toMatchObject({ rewardAmount: 1 });
    expect(bridge.cleanup).toHaveBeenCalledTimes(1);
  });

  it("rejects unsupported or invalid configurations before opening the bridge", async () => {
    const bridge = createBridge();

    await expect(collectContactsViralReward({
      moduleId,
      dayId,
      maxRewardCount: 2,
      isSupported: false,
      start: bridge.start,
    })).rejects.toMatchObject({ code: "unsupported" });

    await expect(collectContactsViralReward({
      moduleId,
      dayId,
      maxRewardCount: 6,
      isSupported: true,
      start: bridge.start,
    })).rejects.toMatchObject({ code: "invalidConfiguration" });

    expect(bridge.start).not.toHaveBeenCalled();
  });

  it("handles bridge errors and synchronous close events without duplicate cleanup", async () => {
    const bridge = createBridge();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      maxRewardCount: 2,
      isSupported: true,
      start: bridge.start,
    });
    bridge.callbacks.onError(new Error("native failure"));

    await expect(reward).rejects.toMatchObject({ code: "bridgeError" });
    expect(bridge.cleanup).toHaveBeenCalledTimes(1);

    const cleanup = vi.fn();
    const synchronousClose = vi.fn<ContactsViralStarter>(params => {
      params.onEvent({
        type: "close",
        data: { closeReason: "clickBackButton", sentRewardsCount: 0 },
      });
      return cleanup;
    });
    await expect(collectContactsViralReward({
      moduleId,
      dayId,
      maxRewardCount: 2,
      isSupported: true,
      start: synchronousClose,
    })).rejects.toBeInstanceOf(ShareRewardError);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});
