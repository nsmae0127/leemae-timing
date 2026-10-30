import { AdMob, RewardAdPluginEvents, InterstitialAdPluginEvents, MaxAdContentRating } from "@capacitor-community/admob";
import type { PluginListenerHandle } from "@capacitor/core";
import { TimingNative } from "./native";
import { setIosAdClaimId } from "./rewardReceipt";

type Options = { options: { adGroupId: string }; onEvent: (event: { type: string; data?: { unitType: string; unitAmount: number } }) => void; onError: (error: Error) => void };
let initialization: Promise<void> | undefined;
let prepareQueue = Promise.resolve();
let preparedRewardClaimId: string | undefined;
let preparedRewardAt = 0;
let preparedInterstitialId: string | undefined;
let preparedInterstitialAt = 0;
let privacyRevision = 0;
let privacyForm: Promise<void> | undefined;

window.addEventListener("timing-ad-privacy", () => {
  if (privacyForm) return;
  privacyRevision++;
  initialization = undefined;
  preparedRewardClaimId = undefined;
  preparedInterstitialId = undefined;
  privacyForm = AdMob.showPrivacyOptionsForm().catch(() => undefined).finally(() => {
    initialization = undefined;
    privacyForm = undefined;
  });
});

function requireCurrentPrivacy(revision: number) {
  if (revision !== privacyRevision) throw new Error("광고 개인정보 설정이 변경됐어요. 광고를 다시 불러와 주세요.");
}

function isRewardedPlacement(adId: string): boolean {
  if (adId && adId === import.meta.env.VITE_IOS_REWARDED_AD_ID) return true;
  if (adId && adId === import.meta.env.VITE_IOS_INTERSTITIAL_AD_ID) return false;
  throw new Error("광고 설정을 갱신하려면 앱을 업데이트해 주세요.");
}

async function initialize() {
  await privacyForm;
  const revision = privacyRevision;
  if (!initialization) initialization = (async () => {
    let canRequestAds = false;
    try {
      let consent = await AdMob.requestConsentInfo();
      requireCurrentPrivacy(revision);
      if (consent.isConsentFormAvailable && consent.status === "REQUIRED") consent = await AdMob.showConsentForm();
      canRequestAds = consent.canRequestAds === true;
    } catch (error) {
      requireCurrentPrivacy(revision);
      // UMP can still permit requests after an update/form error. The AdMob
      // bridge rejects without exposing that flag, so read it from UMP itself.
      // Never infer permission from the error, region, or our own cached state.
      const current = await TimingNative.adConsentStatus().catch(() => undefined);
      requireCurrentPrivacy(revision);
      if (current?.canRequestAds !== true) throw error;
      canRequestAds = true;
    }
    requireCurrentPrivacy(revision);
    if (!canRequestAds) throw new Error("광고 개인정보 설정을 확인해 주세요.");
    await AdMob.initialize({ maxAdContentRating: MaxAdContentRating.General });
  })().catch(error => { if (revision === privacyRevision) initialization = undefined; throw error; });
  return initialization;
}

export const loadFullScreenAd = Object.assign((options: Options) => {
  let cancelled = false;
  prepareQueue = prepareQueue.then(async () => {
    if (cancelled) return;
    const revision = privacyRevision;
    await initialize();
    if (cancelled) return;
    requireCurrentPrivacy(revision);
    const rewarded = isRewardedPlacement(options.options.adGroupId);
    if (rewarded) {
      preparedRewardClaimId = undefined;
      const requestedAt = performance.now();
      const { data } = await TimingNative.request({ path: "/api/ios/ads/opportunity", method: "POST" });
      const opportunity = data as { claimId: string; userId: string };
      if (!opportunity || !/^[0-9a-f]{32}$/.test(opportunity.claimId) || !opportunity.userId?.startsWith("apple-user-")) {
        throw new Error("광고 보상 정보를 확인하지 못했어요.");
      }
      if (cancelled) return;
      requireCurrentPrivacy(revision);
      await AdMob.prepareRewardVideoAd({
        adId: options.options.adGroupId,
        isTesting: import.meta.env.VITE_IOS_TEST_ADS === "true",
        npa: true,
        ssv: { userId: opportunity.userId, customData: opportunity.claimId },
      });
      requireCurrentPrivacy(revision);
      if (!cancelled) { preparedRewardClaimId = opportunity.claimId; preparedRewardAt = requestedAt; }
    } else {
      preparedInterstitialId = undefined;
      const requestedAt = performance.now();
      await AdMob.prepareInterstitial({ adId: options.options.adGroupId, isTesting: import.meta.env.VITE_IOS_TEST_ADS === "true", npa: true });
      requireCurrentPrivacy(revision);
      if (!cancelled) { preparedInterstitialId = options.options.adGroupId; preparedInterstitialAt = requestedAt; }
    }
    if (!cancelled) options.onEvent({ type: "loaded" });
  }).catch(error => { if (!cancelled) options.onError(error instanceof Error ? error : new Error("광고를 불러오지 못했어요.")); });
  return () => { cancelled = true; };
}, { isSupported: () => !!import.meta.env.VITE_IOS_REWARDED_AD_ID || !!import.meta.env.VITE_IOS_INTERSTITIAL_AD_ID });

export const showFullScreenAd = Object.assign((options: Options) => {
  let cancelled = false;
  const listeners: PluginListenerHandle[] = [];
  const emit = (type: string, data?: { unitType: string; unitAmount: number }) => { if (!cancelled) options.onEvent({ type, data }); };
  void (async () => {
    const revision = privacyRevision;
    await initialize();
    if (cancelled) return;
    requireCurrentPrivacy(revision);
    const rewarded = isRewardedPlacement(options.options.adGroupId);
    if (rewarded) {
      // Both the ad and the server opportunity expire. Never let someone watch
      // a cached ad whose receipt is about to expire before Google's callback.
      if (!preparedRewardClaimId || performance.now() - preparedRewardAt >= 55 * 60_000) {
        preparedRewardClaimId = undefined;
        throw new Error("광고를 다시 불러와 주세요.");
      }
      // Bind the receipt to the ad being shown. Preloading the next ad cannot
      // replace the claim before the current reward callback is consumed.
      setIosAdClaimId(preparedRewardClaimId);
      preparedRewardClaimId = undefined;
    } else {
      // Google expires cached interstitials after an hour. Leave a margin so
      // an old preload never holds up the next stage.
      if (preparedInterstitialId !== options.options.adGroupId || performance.now() - preparedInterstitialAt >= 55 * 60_000) {
        preparedInterstitialId = undefined;
        throw new Error("광고를 다시 불러와 주세요.");
      }
      preparedInterstitialId = undefined;
    }
    const events = rewarded ? RewardAdPluginEvents : InterstitialAdPluginEvents;
    for (const [event, type] of [[events.Showed, "show"], [events.AdImpression, "impression"], [events.Dismissed, "dismissed"], [events.FailedToShow, "failedToShow"]] as const) {
      const handle = await AdMob.addListener(event as RewardAdPluginEvents.Showed, () => emit(type));
      if (cancelled) { await handle.remove(); return; }
      listeners.push(handle);
    }
    if (rewarded) {
      const handle = await AdMob.addListener(RewardAdPluginEvents.Rewarded, () => emit("userEarnedReward", { unitType: "랭킹전 티켓", unitAmount: 1 }));
      if (cancelled) { await handle.remove(); return; }
      listeners.push(handle);
    }
    emit("requested");
    if (cancelled) return;
    requireCurrentPrivacy(revision);
    if (rewarded) await AdMob.showRewardVideoAd(); else await AdMob.showInterstitial();
  })().catch(error => { if (!cancelled) options.onError(error instanceof Error ? error : new Error("광고를 표시하지 못했어요.")); });
  return () => { cancelled = true; for (const listener of listeners) void listener.remove(); };
}, { isSupported: loadFullScreenAd.isSupported });
