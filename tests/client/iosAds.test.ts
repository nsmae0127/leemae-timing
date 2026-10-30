import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  request: vi.fn(), prepare: vi.fn(), show: vi.fn(), consent: vi.fn(), privacy: vi.fn(),
  consentStatus: vi.fn(), consentForm: vi.fn(), initialize: vi.fn(),
  prepareInterstitial: vi.fn(), showInterstitial: vi.fn(),
  listeners: new Map<string, () => void>(),
}));
vi.mock("../../src/client/src/platform/ios/native", () => ({ TimingNative: { request: mocks.request, adConsentStatus: mocks.consentStatus } }));
vi.mock("../../src/client/node_modules/@capacitor-community/admob/dist/plugin.cjs.js", () => ({
  MaxAdContentRating: { General: "General" },
  RewardAdPluginEvents: { Showed: "show", AdImpression: "impression", Dismissed: "dismiss", FailedToShow: "fail", Rewarded: "reward" },
  InterstitialAdPluginEvents: { Showed: "show-i", AdImpression: "impression-i", Dismissed: "dismiss-i", FailedToShow: "fail-i" },
  AdMob: {
    requestConsentInfo: mocks.consent,
    showConsentForm: mocks.consentForm,
    showPrivacyOptionsForm: mocks.privacy,
    initialize: mocks.initialize,
    prepareRewardVideoAd: mocks.prepare,
    showRewardVideoAd: mocks.show,
    prepareInterstitial: mocks.prepareInterstitial,
    showInterstitial: mocks.showInterstitial,
    addListener: async (event: string, listener: () => void) => {
      mocks.listeners.set(event, listener);
      return { remove: async () => { mocks.listeners.delete(event); } };
    },
  },
}));
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetAllMocks(); mocks.listeners.clear(); vi.resetModules(); });

it.each(["request", "form"])("loads an ad after a consent %s error only when UMP still permits requests", async phase => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubEnv("VITE_IOS_REWARDED_AD_ID", "reward-unit");
  const error = new Error("Request consent info failed");
  if (phase === "request") mocks.consent.mockRejectedValue(error);
  else {
    mocks.consent.mockResolvedValue({ canRequestAds: false, status: "REQUIRED", isConsentFormAvailable: true });
    mocks.consentForm.mockRejectedValue(error);
  }
  mocks.consentStatus.mockResolvedValue({ canRequestAds: true });
  mocks.request.mockResolvedValue({ data: { userId: "apple-user-one", claimId: "1".repeat(32) } });
  const { loadFullScreenAd } = await import("../../src/client/src/platform/ios/ads");
  const onEvent = vi.fn();
  const onError = vi.fn();
  loadFullScreenAd({ options: { adGroupId: "reward-unit" }, onEvent, onError });
  await vi.waitFor(() => expect(onEvent).toHaveBeenCalledWith({ type: "loaded" }));
  expect(mocks.consentStatus).toHaveBeenCalledOnce();
  expect(mocks.initialize).toHaveBeenCalledOnce();
  expect(mocks.prepare).toHaveBeenCalledWith(expect.objectContaining({ npa: true }));
  expect(onError).not.toHaveBeenCalled();
});

it.each(["denied", "unavailable"])("does not load ads after a consent error when native permission is %s", async state => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubEnv("VITE_IOS_REWARDED_AD_ID", "reward-unit");
  const error = new Error("Request consent info failed");
  mocks.consent.mockRejectedValue(error);
  if (state === "denied") mocks.consentStatus.mockResolvedValue({ canRequestAds: false });
  else mocks.consentStatus.mockRejectedValue(new Error("Native bridge unavailable"));
  const { loadFullScreenAd } = await import("../../src/client/src/platform/ios/ads");
  const onError = vi.fn();
  loadFullScreenAd({ options: { adGroupId: "reward-unit" }, onEvent: vi.fn(), onError });
  await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(error));
  expect(mocks.consentStatus).toHaveBeenCalledOnce();
  expect(mocks.initialize).not.toHaveBeenCalled();
  expect(mocks.request).not.toHaveBeenCalled();
  expect(mocks.prepare).not.toHaveBeenCalled();
});

it("does not reuse an allowed consent status when privacy settings change during recovery", async () => {
  const window = new EventTarget();
  vi.stubGlobal("window", window);
  vi.stubEnv("VITE_IOS_REWARDED_AD_ID", "reward-unit");
  mocks.consent.mockRejectedValue(new Error("Request consent info failed"));
  let finish!: (value: { canRequestAds: boolean }) => void;
  mocks.consentStatus.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  mocks.privacy.mockResolvedValue(undefined);
  const { loadFullScreenAd } = await import("../../src/client/src/platform/ios/ads");
  const onError = vi.fn();
  loadFullScreenAd({ options: { adGroupId: "reward-unit" }, onEvent: vi.fn(), onError });
  await vi.waitFor(() => expect(mocks.consentStatus).toHaveBeenCalledOnce());
  window.dispatchEvent(new Event("timing-ad-privacy"));
  finish({ canRequestAds: true });
  await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("설정이 변경") })));
  expect(mocks.initialize).not.toHaveBeenCalled();
  expect(mocks.request).not.toHaveBeenCalled();
  expect(mocks.prepare).not.toHaveBeenCalled();
});

it("keeps the shown ad's receipt when another rewarded ad is preloaded", async () => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubEnv("VITE_IOS_REWARDED_AD_ID", "reward-unit");
  mocks.consent.mockResolvedValue({ canRequestAds: true, status: "NOT_REQUIRED" });
  mocks.request.mockResolvedValueOnce({ data: { userId: "apple-user-one", claimId: "1".repeat(32) } })
    .mockResolvedValueOnce({ data: { userId: "apple-user-one", claimId: "2".repeat(32) } });
  mocks.prepare.mockResolvedValue(undefined);
  mocks.show.mockResolvedValue(undefined);
  const { loadFullScreenAd, showFullScreenAd } = await import("../../src/client/src/platform/ios/ads");
  const { consumeIosAdClaimId } = await import("../../src/client/src/platform/ios/rewardReceipt");
  const onError = vi.fn();
  async function load() {
    const onEvent = vi.fn();
    loadFullScreenAd({ options: { adGroupId: "reward-unit" }, onEvent, onError });
    await vi.waitFor(() => expect(onEvent).toHaveBeenCalledWith({ type: "loaded" }));
  }
  await load();
  const onEvent = vi.fn();
  const stop = showFullScreenAd({ options: { adGroupId: "reward-unit" }, onEvent, onError });
  await vi.waitFor(() => expect(mocks.show).toHaveBeenCalled());
  await load();
  mocks.listeners.get("impression")!();
  mocks.listeners.get("reward")!();
  expect(onEvent).toHaveBeenCalledWith({ type: "impression", data: undefined });
  expect(consumeIosAdClaimId()).toBe("1".repeat(32));
  expect(consumeIosAdClaimId()).toBeUndefined();
  expect(onError).not.toHaveBeenCalled();
  expect(mocks.prepare).toHaveBeenCalledWith(expect.objectContaining({ npa: true,
    ssv: { userId: "apple-user-one", customData: "1".repeat(32) } }));
  stop();
});

it("does not request an ad or a reward opportunity when consent blocks ads", async () => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubEnv("VITE_IOS_REWARDED_AD_ID", "reward-unit");
  mocks.consent.mockResolvedValue({ canRequestAds: false, status: "REQUIRED", isConsentFormAvailable: false });
  const { loadFullScreenAd } = await import("../../src/client/src/platform/ios/ads");
  const onError = vi.fn();
  loadFullScreenAd({ options: { adGroupId: "reward-unit" }, onEvent: vi.fn(), onError });
  await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  expect(mocks.request).not.toHaveBeenCalled();
  expect(mocks.prepare).not.toHaveBeenCalled();
});

it("rejects an expired opportunity before showing the cached ad", async () => {
  vi.stubGlobal("window", new EventTarget());
  let now = 0;
  vi.stubGlobal("performance", { now: () => now });
  vi.stubEnv("VITE_IOS_REWARDED_AD_ID", "reward-unit");
  mocks.consent.mockResolvedValue({ canRequestAds: true, status: "NOT_REQUIRED" });
  mocks.request.mockResolvedValue({ data: { userId: "apple-user-one", claimId: "1".repeat(32) } });
  const { loadFullScreenAd, showFullScreenAd } = await import("../../src/client/src/platform/ios/ads");
  const onError = vi.fn();
  const onEvent = vi.fn();
  loadFullScreenAd({ options: { adGroupId: "reward-unit" }, onEvent, onError });
  await vi.waitFor(() => expect(onEvent).toHaveBeenCalledWith({ type: "loaded" }));
  now = 55 * 60_000;
  showFullScreenAd({ options: { adGroupId: "reward-unit" }, onEvent, onError });
  await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  expect(mocks.show).not.toHaveBeenCalled();
});

it("discards an ad that finishes loading after privacy settings change", async () => {
  const window = new EventTarget();
  vi.stubGlobal("window", window);
  vi.stubEnv("VITE_IOS_REWARDED_AD_ID", "reward-unit");
  mocks.consent.mockResolvedValue({ canRequestAds: true, status: "NOT_REQUIRED" });
  mocks.request.mockResolvedValue({ data: { userId: "apple-user-one", claimId: "1".repeat(32) } });
  let finishLoading!: () => void;
  mocks.prepare.mockImplementationOnce(() => new Promise<void>(resolve => { finishLoading = resolve; }));
  mocks.privacy.mockResolvedValue(undefined);
  const { loadFullScreenAd, showFullScreenAd } = await import("../../src/client/src/platform/ios/ads");
  const onEvent = vi.fn();
  const onError = vi.fn();
  loadFullScreenAd({ options: { adGroupId: "reward-unit" }, onEvent, onError });
  await vi.waitFor(() => expect(mocks.prepare).toHaveBeenCalled());
  window.dispatchEvent(new Event("timing-ad-privacy"));
  await vi.waitFor(() => expect(mocks.privacy).toHaveBeenCalled());
  finishLoading();
  await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  expect(onEvent).not.toHaveBeenCalledWith({ type: "loaded" });
  showFullScreenAd({ options: { adGroupId: "reward-unit" }, onEvent, onError });
  await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(2));
  expect(mocks.show).not.toHaveBeenCalled();
});

it("waits for the privacy form to close before preparing another ad", async () => {
  const window = new EventTarget();
  vi.stubGlobal("window", window);
  vi.stubEnv("VITE_IOS_REWARDED_AD_ID", "reward-unit");
  let closePrivacy!: () => void;
  mocks.privacy.mockImplementationOnce(() => new Promise<void>(resolve => { closePrivacy = resolve; }));
  mocks.consent.mockResolvedValue({ canRequestAds: false, status: "REQUIRED", isConsentFormAvailable: false });
  const { loadFullScreenAd } = await import("../../src/client/src/platform/ios/ads");
  window.dispatchEvent(new Event("timing-ad-privacy"));
  const onError = vi.fn();
  loadFullScreenAd({ options: { adGroupId: "reward-unit" }, onEvent: vi.fn(), onError });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(mocks.consent).not.toHaveBeenCalled();
  closePrivacy();
  await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  expect(mocks.request).not.toHaveBeenCalled();
  expect(mocks.prepare).not.toHaveBeenCalled();
});

const interstitialId = "ca-app-pub-9406708857321655/7250862024";

it("shows the iOS interstitial through the stage controller and waits for native dismissal without awarding tickets", async () => {
  vi.stubGlobal("window", new EventTarget());
  const document = new EventTarget() as EventTarget & { visibilityState: string };
  document.visibilityState = "visible";
  vi.stubGlobal("document", document);
  vi.stubEnv("VITE_IOS_INTERSTITIAL_AD_ID", interstitialId);
  vi.stubEnv("VITE_IOS_TEST_ADS", "true");
  mocks.consent.mockResolvedValue({ canRequestAds: true, status: "NOT_REQUIRED" });
  const { loadFullScreenAd, showFullScreenAd } = await import("../../src/client/src/platform/ios/ads");
  const { StoryInterstitialAdController } = await import("../../src/client/src/bridge/storyInterstitialAd");
  const onLifecycleEvent = vi.fn();
  const onDiagnostic = vi.fn();
  const controller = new StoryInterstitialAdController({
    adGroupId: interstitialId, loadAd: loadFullScreenAd,
    showAd: showFullScreenAd, visibilityTarget: null,
    onLifecycleEvent, onDiagnostic,
  });
  controller.preload();
  await vi.waitFor(() => expect(controller.currentStatus).toBe("ready"));
  expect(mocks.prepareInterstitial).toHaveBeenCalledWith({ adId: interstitialId, isTesting: true, npa: true });
  expect(mocks.request).not.toHaveBeenCalled();
  expect(mocks.prepare).not.toHaveBeenCalled();

  const result = controller.showIfReady();
  await vi.waitFor(() => expect(mocks.showInterstitial).toHaveBeenCalledOnce());
  mocks.listeners.get("show-i")!();
  mocks.listeners.get("impression-i")!();
  mocks.listeners.get("impression-i")!();
  // Opening an advertiser's destination and returning is not an ad dismissal.
  for (const state of ["hidden", "visible"]) {
    document.visibilityState = state;
    document.dispatchEvent(new Event("visibilitychange"));
  }
  expect(controller.currentStatus).toBe("showing");
  expect(onLifecycleEvent.mock.calls.filter(([event]) => event === "impression")).toHaveLength(1);
  expect(mocks.listeners.has("reward")).toBe(false);
  expect(mocks.show).not.toHaveBeenCalled();
  mocks.listeners.get("dismiss-i")!();
  await expect(result).resolves.toBe("shown");
  await controller.waitForNativeLifecycle();
  expect(controller.currentStatus).toBe("idle");
  expect(mocks.listeners.size).toBe(0);
  expect(onDiagnostic).not.toHaveBeenCalled();
  controller.dispose();
});

it.each(["expired", "privacy changed"])("skips an interstitial when its preload is %s", async reason => {
  const window = new EventTarget();
  vi.stubGlobal("window", window);
  let now = 0;
  vi.stubGlobal("performance", { now: () => now });
  vi.stubEnv("VITE_IOS_INTERSTITIAL_AD_ID", interstitialId);
  mocks.consent.mockResolvedValue({ canRequestAds: true, status: "NOT_REQUIRED" });
  mocks.privacy.mockResolvedValue(undefined);
  const { loadFullScreenAd, showFullScreenAd } = await import("../../src/client/src/platform/ios/ads");
  const { StoryInterstitialAdController } = await import("../../src/client/src/bridge/storyInterstitialAd");
  const controller = new StoryInterstitialAdController({
    adGroupId: interstitialId, loadAd: loadFullScreenAd,
    showAd: showFullScreenAd, visibilityTarget: null,
  });
  controller.preload();
  await vi.waitFor(() => expect(controller.currentStatus).toBe("ready"));
  if (reason === "expired") now = 55 * 60_000;
  else window.dispatchEvent(new Event("timing-ad-privacy"));
  await expect(controller.showIfReady()).resolves.toBe("failed");
  await controller.waitForNativeLifecycle();
  expect(mocks.showInterstitial).not.toHaveBeenCalled();
  expect(mocks.listeners.size).toBe(0);
  controller.dispose();
});
