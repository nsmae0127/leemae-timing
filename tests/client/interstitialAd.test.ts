import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AIT_TEST_INTERSTITIAL_AD_GROUP_ID,
  StoryInterstitialAdController,
  type StoryInterstitialAdControllerOptions,
} from "../../src/client/src/bridge/storyInterstitialAd";

type LoadBridge = NonNullable<
  StoryInterstitialAdControllerOptions["loadAd"]
>;
type ShowBridge = NonNullable<
  StoryInterstitialAdControllerOptions["showAd"]
>;
type LoadParams = Parameters<LoadBridge>[0];
type ShowParams = Parameters<ShowBridge>[0];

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
    event: (event: Parameters<ShowParams["onEvent"]>[0]) =>
      callbacks?.onEvent(event),
    fail: (error = new Error("show failed")) => callbacks?.onError(error),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("story interstitial-ad configuration", () => {
  it("stays disabled without a canonical ad group ID", () => {
    const load = createLoadBridge();
    const show = createShowBridge();
    const controller = new StoryInterstitialAdController({
      adGroupId: "invalid ad group",
      loadAd: load.bridge,
      showAd: show.bridge,
    });

    expect(controller.currentStatus).toBe("disabled");
    expect(controller.preload()).toBe(false);
    expect(load.bridge.isSupported).not.toHaveBeenCalled();
    expect(show.bridge.isSupported).not.toHaveBeenCalled();
  });

  it("stays disabled when either native bridge is unsupported", () => {
    const load = createLoadBridge(false);
    const show = createShowBridge();
    const controller = new StoryInterstitialAdController({
      adGroupId: AIT_TEST_INTERSTITIAL_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
    });

    expect(controller.currentStatus).toBe("disabled");
    expect(controller.preload()).toBe(false);
    expect(load.bridge).not.toHaveBeenCalled();
  });
});

describe("story interstitial-ad lifecycle", () => {
  it("follows load → show → impression → dismiss and reports an impression once", async () => {
    const load = createLoadBridge();
    const show = createShowBridge();
    const onLifecycleEvent = vi.fn();
    const controller = new StoryInterstitialAdController({
      adGroupId: AIT_TEST_INTERSTITIAL_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
      onLifecycleEvent,
    });

    await expect(controller.showIfReady()).resolves.toBe("skipped");
    expect(show.bridge).not.toHaveBeenCalled();

    expect(controller.preload()).toBe(true);
    expect(controller.currentStatus).toBe("loading");
    expect(load.bridge).toHaveBeenCalledWith(expect.objectContaining({
      options: { adGroupId: AIT_TEST_INTERSTITIAL_AD_GROUP_ID },
    }));

    load.loaded();
    expect(controller.currentStatus).toBe("ready");

    const result = controller.showIfReady();
    const nativeLifecycle = controller.waitForNativeLifecycle();
    expect(controller.currentStatus).toBe("showing");
    expect(load.cleanup).toHaveBeenCalledOnce();
    expect(show.bridge).toHaveBeenCalledWith(expect.objectContaining({
      options: { adGroupId: AIT_TEST_INTERSTITIAL_AD_GROUP_ID },
    }));

    show.event({ type: "requested" });
    show.event({ type: "show" });
    show.event({ type: "impression" });
    show.event({ type: "impression" });
    show.event({ type: "dismissed" });

    await expect(result).resolves.toBe("shown");
    await expect(nativeLifecycle).resolves.toBeUndefined();
    expect(controller.currentStatus).toBe("idle");
    expect(show.cleanup).toHaveBeenCalledOnce();
    expect(onLifecycleEvent.mock.calls.map(([event]) => event)).toEqual([
      "load_started",
      "load_succeeded",
      "show_requested",
      "impression",
      "dismissed",
    ]);
  });

  it("distinguishes a dismissal before an impression from a monetized show", async () => {
    const load = createLoadBridge();
    const show = createShowBridge();
    const controller = new StoryInterstitialAdController({
      adGroupId: AIT_TEST_INTERSTITIAL_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
    });

    controller.preload();
    load.loaded();
    const result = controller.showIfReady();
    show.event({ type: "dismissed" });

    await expect(result).resolves.toBe("dismissed");
    expect(controller.currentStatus).toBe("idle");
  });

  it("reports a native show failure and makes the placement unavailable", async () => {
    const load = createLoadBridge();
    const show = createShowBridge();
    const onDiagnostic = vi.fn();
    const onLifecycleEvent = vi.fn();
    const controller = new StoryInterstitialAdController({
      adGroupId: AIT_TEST_INTERSTITIAL_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
      onDiagnostic,
      onLifecycleEvent,
    });

    controller.preload();
    load.loaded();
    const result = controller.showIfReady();
    show.event({ type: "failedToShow" });

    await expect(result).resolves.toBe("failed");
    expect(controller.currentStatus).toBe("unavailable");
    expect(onDiagnostic).toHaveBeenCalledWith("show", expect.any(Error));
    expect(onLifecycleEvent).toHaveBeenLastCalledWith("show_failed");
    expect(show.cleanup).toHaveBeenCalledOnce();
  });

  it("keeps an already reported impression authoritative after a later native error", async () => {
    const load = createLoadBridge();
    const show = createShowBridge();
    const controller = new StoryInterstitialAdController({
      adGroupId: AIT_TEST_INTERSTITIAL_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
    });

    controller.preload();
    load.loaded();
    const result = controller.showIfReady();
    show.event({ type: "impression" });
    show.fail();

    await expect(result).resolves.toBe("shown");
    expect(controller.currentStatus).toBe("unavailable");
  });

  it("times out an incomplete load and unregisters its native callback", () => {
    vi.useFakeTimers();
    const load = createLoadBridge();
    const show = createShowBridge();
    const onDiagnostic = vi.fn();
    const onLifecycleEvent = vi.fn();
    const controller = new StoryInterstitialAdController({
      adGroupId: AIT_TEST_INTERSTITIAL_AD_GROUP_ID,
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
    expect(onLifecycleEvent).toHaveBeenLastCalledWith("load_failed");
  });

  it("times out an incomplete show without blocking its native lifecycle", async () => {
    vi.useFakeTimers();
    const load = createLoadBridge();
    const show = createShowBridge();
    const onDiagnostic = vi.fn();
    const controller = new StoryInterstitialAdController({
      adGroupId: AIT_TEST_INTERSTITIAL_AD_GROUP_ID,
      loadAd: load.bridge,
      showAd: show.bridge,
      showTimeoutMs: 500,
      onDiagnostic,
    });

    controller.preload();
    load.loaded();
    const result = controller.showIfReady();
    const nativeLifecycle = controller.waitForNativeLifecycle();
    await vi.advanceTimersByTimeAsync(500);

    await expect(result).resolves.toBe("failed");
    await expect(nativeLifecycle).resolves.toBeUndefined();
    expect(controller.currentStatus).toBe("unavailable");
    expect(onDiagnostic).toHaveBeenCalledWith("show", expect.any(Error));
    expect(show.cleanup).toHaveBeenCalledOnce();
  });

  it("settles and cleans up an active show when disposed", async () => {
    const load = createLoadBridge();
    const show = createShowBridge();
    const controller = new StoryInterstitialAdController({
      adGroupId: AIT_TEST_INTERSTITIAL_AD_GROUP_ID,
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
    expect(controller.currentStatus).toBe("disabled");
    expect(show.cleanup).toHaveBeenCalledOnce();
  });
});
