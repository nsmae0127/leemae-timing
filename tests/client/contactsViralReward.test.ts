import { describe, expect, it, vi } from "vitest";
import {
  collectContactsViralReward,
  CONTACTS_VIRAL_REWARD_AMOUNT,
  CONTACTS_VIRAL_REWARD_UNIT,
  CONTACTS_VIRAL_VERIFIED_CLOSE_GRACE_MS,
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

describe("contactsViral reward lifecycle", () => {
  it("waits for close after the first verified sendViral event and cleans up once", async () => {
    const bridge = createBridge();
    const onVerifiedReward = vi.fn();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      isSupported: true,
      start: bridge.start,
      onVerifiedReward,
    });

    bridge.callbacks.onEvent({
      type: "sendViral",
      data: {
        rewardAmount: CONTACTS_VIRAL_REWARD_AMOUNT,
        rewardUnit: CONTACTS_VIRAL_REWARD_UNIT,
      },
    });
    bridge.callbacks.onEvent({
      type: "sendViral",
      data: {
        rewardAmount: CONTACTS_VIRAL_REWARD_AMOUNT,
        rewardUnit: CONTACTS_VIRAL_REWARD_UNIT,
      },
    });
    expect(bridge.cleanup).not.toHaveBeenCalled();
    expect(onVerifiedReward).toHaveBeenCalledTimes(1);

    bridge.callbacks.onEvent({
      type: "close",
      data: { closeReason: "clickBackButton", sentRewardsCount: 1 },
    });

    const claim = await reward;
    expect(claim).toMatchObject({
      source: "contactsViral",
      dayId,
      rewardAmount: 1,
      rewardUnit: "랭킹 티켓",
    });
    expect(claim.claimId).toMatch(/^[0-9a-f]{32}$/);
    expect(claim.receiptToken).toBe(`contacts-viral:${claim.claimId}`);
    expect(bridge.cleanup).toHaveBeenCalledTimes(1);

    bridge.callbacks.onError(new Error("late error"));
    expect(bridge.cleanup).toHaveBeenCalledTimes(1);
  });

  it("recovers a verified sendViral result when the bridge errors before close", async () => {
    const bridge = createBridge();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      isSupported: true,
      start: bridge.start,
    });
    bridge.callbacks.onEvent({
      type: "sendViral",
      data: {
        rewardAmount: CONTACTS_VIRAL_REWARD_AMOUNT,
        rewardUnit: CONTACTS_VIRAL_REWARD_UNIT,
      },
    });
    bridge.callbacks.onError(new Error("close event lost"));

    await expect(reward).resolves.toMatchObject({ source: "contactsViral" });
    expect(bridge.cleanup).toHaveBeenCalledTimes(1);
  });

  it("recovers a verified result when the native close event is lost", async () => {
    vi.useFakeTimers();
    try {
      const bridge = createBridge();
      const reward = collectContactsViralReward({
        moduleId,
        dayId,
        isSupported: true,
        start: bridge.start,
      });
      bridge.callbacks.onEvent({
        type: "sendViral",
        data: {
          rewardAmount: CONTACTS_VIRAL_REWARD_AMOUNT,
          rewardUnit: CONTACTS_VIRAL_REWARD_UNIT,
        },
      });

      await vi.advanceTimersByTimeAsync(CONTACTS_VIRAL_VERIFIED_CLOSE_GRACE_MS);

      await expect(reward).resolves.toMatchObject({ source: "contactsViral" });
      expect(bridge.cleanup).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["clickBackButton", "cancelled"],
    ["noReward", "noReward"],
  ] as const)("does not grant when close=%s arrives without sendViral", async (closeReason, code) => {
    const bridge = createBridge();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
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
  ])("rejects console reward drift (%s, %s)", async (rewardAmount, rewardUnit) => {
    const bridge = createBridge();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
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

  it("rejects unsupported Toss versions without starting the bridge", async () => {
    const bridge = createBridge();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      isSupported: false,
      start: bridge.start,
    });

    await expect(reward).rejects.toMatchObject({ code: "unsupported" });
    expect(bridge.start).not.toHaveBeenCalled();
    expect(bridge.cleanup).not.toHaveBeenCalled();
  });

  it("handles bridge errors and synchronous throws without duplicate cleanup", async () => {
    const bridge = createBridge();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      isSupported: true,
      start: bridge.start,
    });
    bridge.callbacks.onError(new Error("native failure"));

    await expect(reward).rejects.toMatchObject({ code: "bridgeError" });
    expect(bridge.cleanup).toHaveBeenCalledTimes(1);

    const throwingStart = vi.fn<ContactsViralStarter>(() => {
      throw new Error("sync failure");
    });
    await expect(collectContactsViralReward({
      moduleId,
      dayId,
      isSupported: true,
      start: throwingStart,
    })).rejects.toBeInstanceOf(ShareRewardError);
  });

  it("times out and cleans up a bridge that never sends a terminal event", async () => {
    vi.useFakeTimers();
    try {
      const bridge = createBridge();
      const reward = collectContactsViralReward({
        moduleId,
        dayId,
        isSupported: true,
        start: bridge.start,
        timeoutMs: 1_000,
      });
      const rejection = expect(reward).rejects.toMatchObject({ code: "timeout" });

      await vi.advanceTimersByTimeAsync(1_000);

      await rejection;
      expect(bridge.cleanup).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cleans up when a bridge invokes close synchronously before returning cleanup", async () => {
    const cleanup = vi.fn();
    const start: ContactsViralStarter = params => {
      params.onEvent({
        type: "close",
        data: { closeReason: "clickBackButton", sentRewardsCount: 0 },
      });
      return cleanup;
    };

    await expect(collectContactsViralReward({
      moduleId,
      dayId,
      isSupported: true,
      start,
    })).rejects.toMatchObject({ code: "cancelled" });
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it("aborts an active module and cleans up once", async () => {
    const bridge = createBridge();
    const controller = new AbortController();
    const reward = collectContactsViralReward({
      moduleId,
      dayId,
      isSupported: true,
      start: bridge.start,
      signal: controller.signal,
    });

    controller.abort();

    await expect(reward).rejects.toMatchObject({ code: "cancelled" });
    expect(bridge.cleanup).toHaveBeenCalledTimes(1);
  });
});
