import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSerializedFullScreenAdLoadBridge,
  type FullScreenAdLoadBridge,
} from "../../src/client/src/bridge/fullScreenAdLoadCoordinator";
import { RankingTicketRewardedAdController } from "../../src/client/src/bridge/rewardedAd";
import { StoryInterstitialAdController } from "../../src/client/src/bridge/storyInterstitialAd";

type LoadParams = Parameters<FullScreenAdLoadBridge>[0];

afterEach(() => {
  vi.useRealTimers();
});

function createNativeLoadBridge() {
  const requests: Array<{
    params: LoadParams;
    cleanup: ReturnType<typeof vi.fn>;
  }> = [];
  const bridge = Object.assign(
    vi.fn((params: LoadParams) => {
      const cleanup = vi.fn();
      requests.push({ params, cleanup });
      return cleanup;
    }),
    { isSupported: vi.fn(() => true) },
  ) as FullScreenAdLoadBridge;

  return { bridge, requests };
}

function loadParams(adGroupId: string) {
  return {
    options: { adGroupId },
    onRequestStarted: vi.fn(),
    onEvent: vi.fn(),
    onError: vi.fn(),
  } satisfies LoadParams;
}

describe("full-screen ad load coordinator", () => {
  it("starts different ad groups sequentially in FIFO order", () => {
    const native = createNativeLoadBridge();
    const loadAd = createSerializedFullScreenAdLoadBridge(native.bridge);
    const rewarded = loadParams("rewarded");
    const interstitial = loadParams("interstitial");

    loadAd(rewarded);
    loadAd(interstitial);

    expect(native.bridge).toHaveBeenCalledTimes(1);
    expect(native.requests[0]?.params.options.adGroupId).toBe("rewarded");
    expect(rewarded.onRequestStarted).toHaveBeenCalledOnce();
    expect(interstitial.onRequestStarted).not.toHaveBeenCalled();

    native.requests[0]?.params.onEvent({ type: "loaded" });

    expect(rewarded.onEvent).toHaveBeenCalledWith({ type: "loaded" });
    expect(native.bridge).toHaveBeenCalledTimes(2);
    expect(native.requests[1]?.params.options.adGroupId).toBe("interstitial");
    expect(interstitial.onRequestStarted).toHaveBeenCalledOnce();
  });

  it("releases the queue after an active load error", () => {
    const native = createNativeLoadBridge();
    const loadAd = createSerializedFullScreenAdLoadBridge(native.bridge);
    const first = loadParams("first");
    const second = loadParams("second");
    const error = new Error("load failed");

    loadAd(first);
    loadAd(second);
    native.requests[0]?.params.onError(error);

    expect(first.onError).toHaveBeenCalledWith(error);
    expect(native.requests[1]?.params.options.adGroupId).toBe("second");
  });

  it("removes a queued request when its controller is disposed", () => {
    const native = createNativeLoadBridge();
    const loadAd = createSerializedFullScreenAdLoadBridge(native.bridge);
    const first = loadParams("first");
    const cancelled = loadParams("cancelled");
    const third = loadParams("third");

    loadAd(first);
    const cancelQueued = loadAd(cancelled);
    loadAd(third);
    cancelQueued();
    native.requests[0]?.params.onEvent({ type: "loaded" });

    expect(native.bridge).toHaveBeenCalledTimes(2);
    expect(native.requests[1]?.params.options.adGroupId).toBe("third");
    expect(cancelled.onEvent).not.toHaveBeenCalled();
    expect(cancelled.onError).not.toHaveBeenCalled();
  });

  it("cancels an active native listener and immediately starts the next load", () => {
    const native = createNativeLoadBridge();
    const loadAd = createSerializedFullScreenAdLoadBridge(native.bridge);
    const first = loadParams("first");
    const second = loadParams("second");

    const cancelActive = loadAd(first);
    loadAd(second);
    cancelActive();

    expect(native.requests[0]?.cleanup).toHaveBeenCalledOnce();
    expect(native.bridge).toHaveBeenCalledTimes(2);
    expect(native.requests[1]?.params.options.adGroupId).toBe("second");

    native.requests[0]?.params.onEvent({ type: "loaded" });
    expect(first.onEvent).not.toHaveBeenCalled();
  });

  it("continues when a queued native load throws during startup", () => {
    const callbacks: LoadParams[] = [];
    const nativeLoad = Object.assign(
      vi.fn((params: LoadParams) => {
        callbacks.push(params);
        if (params.options.adGroupId === "throws") {
          throw new Error("bridge unavailable");
        }
        return vi.fn();
      }),
      { isSupported: vi.fn(() => true) },
    ) as FullScreenAdLoadBridge;
    const loadAd = createSerializedFullScreenAdLoadBridge(nativeLoad);
    const first = loadParams("first");
    const throwing = loadParams("throws");
    const third = loadParams("third");

    loadAd(first);
    loadAd(throwing);
    loadAd(third);
    callbacks[0]?.onEvent({ type: "loaded" });

    expect(throwing.onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "bridge unavailable" }),
    );
    expect(nativeLoad).toHaveBeenCalledTimes(3);
    expect(callbacks[2]?.options.adGroupId).toBe("third");
  });

  it("delegates native support checks", () => {
    const native = createNativeLoadBridge();
    const loadAd = createSerializedFullScreenAdLoadBridge(native.bridge);

    expect(loadAd.isSupported()).toBe(true);
    expect(native.bridge.isSupported).toHaveBeenCalledOnce();
  });

  it("gives each queued controller a fresh timeout after its native load starts", () => {
    vi.useFakeTimers();
    const native = createNativeLoadBridge();
    const loadAd = createSerializedFullScreenAdLoadBridge(native.bridge);
    const showAd = Object.assign(
      vi.fn(() => vi.fn()),
      { isSupported: vi.fn(() => true) },
    );
    const rewarded = new RankingTicketRewardedAdController({
      adGroupId: "rewarded",
      loadAd,
      showAd,
      loadTimeoutMs: 100,
    });
    const interstitial = new StoryInterstitialAdController({
      adGroupId: "interstitial",
      loadAd,
      showAd,
      loadTimeoutMs: 100,
    });

    rewarded.preload();
    interstitial.preload();
    vi.advanceTimersByTime(100);

    expect(rewarded.currentStatus).toBe("unavailable");
    expect(interstitial.currentStatus).toBe("loading");
    expect(native.requests[1]?.params.options.adGroupId).toBe("interstitial");

    vi.advanceTimersByTime(99);
    expect(interstitial.currentStatus).toBe("loading");
    native.requests[1]?.params.onEvent({ type: "loaded" });
    expect(interstitial.currentStatus).toBe("ready");

    rewarded.dispose();
    interstitial.dispose();
  });
});
