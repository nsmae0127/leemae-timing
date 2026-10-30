import { ShareRewardError, type IosShareRewardClaim } from "../../bridge/shareReward";

type Context = { userId: string; dayId: string };
const keyFor = (context: Context) => `timing.pendingIosShareReward.${encodeURIComponent(context.userId)}.${context.dayId}`;
const nonSharingActivities = new Set([
  "com.apple.UIKit.activity.CopyToPasteboard", "com.apple.UIKit.activity.Print",
  "com.apple.UIKit.activity.SaveToCameraRoll", "com.apple.UIKit.activity.AssignToContact",
  "com.apple.UIKit.activity.AddToReadingList", "com.apple.UIKit.activity.MarkupAsPDF",
]);

export function isIosShareRewardClaim(value: unknown, dayId: string): value is IosShareRewardClaim {
  if (!value || typeof value !== "object") return false;
  const claim = value as Partial<IosShareRewardClaim>;
  return claim.source === "iosShare" && claim.dayId === dayId && /^\d{8}$/.test(dayId) &&
    typeof claim.claimId === "string" && /^[0-9a-f]{32}$/.test(claim.claimId) &&
    typeof claim.receiptToken === "string" && /^[A-Za-z0-9_-]{20,2048}$/.test(claim.receiptToken) &&
    claim.rewardAmount === 1 && claim.rewardUnit === "랭킹 티켓";
}

export function readPendingIosShareReward(context: Context): IosShareRewardClaim | undefined {
  try {
    const stored = localStorage.getItem(keyFor(context));
    if (!stored) return undefined;
    const claim: unknown = JSON.parse(stored);
    if (isIosShareRewardClaim(claim, context.dayId)) return claim;
  } catch { /* Invalid or unavailable storage must not invent a reward. */ }
  clearPendingIosShareReward(context);
  return undefined;
}

export function clearPendingIosShareReward(context: Context) {
  try { localStorage.removeItem(keyFor(context)); } catch { /* Storage may be unavailable. */ }
}

export async function shareForIosTicketReward(
  context: Context, signal?: AbortSignal, onNativeOpenChange?: (isOpen: boolean) => void,
): Promise<IosShareRewardClaim> {
  const cancelled = () => new ShareRewardError("공유를 취소했어요. 공유를 완료하면 티켓을 받을 수 있어요.", "cancelled");
  if (signal?.aborted) throw cancelled();
  const url = import.meta.env.VITE_SHARE_URL?.trim();
  if (!url || !/^https:\/\/apps\.apple\.com\/(?:[A-Za-z]{2}\/)?app\/(?:[^/?#]+\/)?id\d+$/.test(url)) {
    throw new ShareRewardError("공유할 앱 주소를 확인하지 못했어요.", "invalidConfiguration");
  }
  const [{ Share }, { TimingNative }] = await Promise.all([import("@capacitor/share"), import("./native")]);
  const { data } = await TimingNative.request({ path: "/api/ios/share/opportunity", method: "POST" });
  if (!isIosShareRewardClaim(data, context.dayId)) {
    throw new ShareRewardError("공유 보상 정보를 갱신한 뒤 다시 시도해 주세요.", "invalidReward");
  }
  if (signal?.aborted) throw cancelled();
  onNativeOpenChange?.(true);
  try {
    const result = await Share.share({ title: "타이밍", text: "내 감각으로 목표 시간을 맞춰보세요!", url });
    if (signal?.aborted) throw cancelled();
    if (!result.activityType || nonSharingActivities.has(result.activityType)) {
      throw new ShareRewardError("메시지나 공유 앱으로 공유하면 티켓을 받을 수 있어요.", "noReward");
    }
    // Preserve the same server receipt when a socket disconnects after sharing.
    try { localStorage.setItem(keyFor(context), JSON.stringify(data)); } catch { /* The live claim can still succeed. */ }
    return data;
  } catch (error) {
    if (error instanceof ShareRewardError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    if (/cancel/i.test(message)) throw cancelled();
    throw new ShareRewardError("공유를 완료하지 못했어요. 다시 시도해 주세요.", "bridgeError");
  } finally { onNativeOpenChange?.(false); }
}
