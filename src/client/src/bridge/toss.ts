import {
  appLogin,
  contactsViral,
  isMinVersionSupported,
  share,
} from "@apps-in-toss/web-framework";
import { isIosApp } from "../platform/runtime";
import { clearPendingIosShareReward, readPendingIosShareReward, shareForIosTicketReward } from "../platform/ios/share";
import {
  collectContactsViralReward,
  CONTACTS_VIRAL_MAX_REWARDS_PER_SESSION,
  CONTACTS_VIRAL_MINIMUM_TOSS_VERSION,
  CONTACTS_VIRAL_REWARD_AMOUNT,
  CONTACTS_VIRAL_REWARD_UNIT,
  isValidContactsViralModuleId,
  type ContactsViralRewardClaim,
  type IosShareRewardClaim,
  type ShareRewardClaim,
} from "./shareReward";

const developmentUserKey = "timing.developmentUserId";
const pendingContactsViralRewardKey = "timing.pendingContactsViralReward";
const randomAlphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const productionShareUrl = "https://leemae-timing.apps.tossmini.com";
const contactsViralClaimIdPattern = /^[0-9a-f]{32}$/;

type AppsInTossLoginToken = {
  scheme: "appsInTossLogin";
  authorizationCode: string;
  referrer: "DEFAULT" | "SANDBOX";
};

export class TossLoginError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
    this.name = "TossLoginError";
  }
}

export type ShareRewardRecoveryContext = {
  userId: string;
  dayId: string;
};

type AppsInTossWindow = Window &
  typeof globalThis & {
    __ait?: unknown;
    ReactNativeWebView?: {
      postMessage: (message: string) => void;
    };
  };

export function isAppsInTossWebView(): boolean {
  if (isIosApp) return false;
  if (typeof window === "undefined") return false;
  // The official Devtools aliases SDK calls, without a native WebView bridge.
  // Vite removes this branch entirely from release builds.
  if (import.meta.env.DEV && (window as AppsInTossWindow).__ait != null) return true;
  return typeof (window as AppsInTossWindow).ReactNativeWebView?.postMessage === "function";
}

export async function createAuthenticationToken(): Promise<string> {
  if (isIosApp) return (await import("../platform/ios/native")).createIosAuthenticationToken();
  if (import.meta.env.VITE_AUTH_MODE === "toss") {
    if (import.meta.env.VITE_DEV_AUTH_TOKEN?.trim()) {
      throw new TossLoginError("운영 빌드에서는 개발 인증 토큰을 사용할 수 없습니다.", false);
    }
    return createAppsInTossLoginToken();
  }

  const developmentToken = import.meta.env.VITE_DEV_AUTH_TOKEN?.trim();
  if (developmentToken) {
    return developmentToken;
  }

  let userId = readLocalStorage(developmentUserKey);
  if (!userId) {
    userId = `web-${createRandomId(12)}`;
    writeLocalStorage(developmentUserKey, userId);
  }

  return `dev:${userId}`;
}

async function createAppsInTossLoginToken(): Promise<string> {
  if (!isAppsInTossWebView()) {
    throw new TossLoginError("토스 로그인은 앱인토스 WebView 안에서만 사용할 수 있습니다.", false);
  }

  let result: Awaited<ReturnType<typeof appLogin>>;
  try {
    result = await appLogin();
  } catch (error) {
    if (isLoginCancellation(error)) {
      throw new TossLoginError("토스 로그인이 취소되었습니다. 다시 시도해 주세요.", false);
    }
    throw new TossLoginError("토스 로그인에 실패했습니다. 네트워크 상태를 확인하고 다시 시도해 주세요.", true);
  }

  const authorizationCode = result.authorizationCode?.trim();
  if (!authorizationCode || authorizationCode.length > 2_048) {
    throw new TossLoginError("토스 로그인 응답이 올바르지 않습니다. 다시 로그인해 주세요.", false);
  }

  if (result.referrer !== "DEFAULT" && result.referrer !== "SANDBOX") {
    throw new TossLoginError("토스 로그인 환경 정보를 확인하지 못했습니다.", false);
  }

  const token: AppsInTossLoginToken = {
    scheme: "appsInTossLogin",
    authorizationCode,
    referrer: result.referrer,
  };

  return JSON.stringify(token);
}

function isLoginCancellation(error: unknown): boolean {
  const candidate = error as { code?: unknown; message?: unknown } | null;
  const value = `${candidate?.code ?? ""} ${candidate?.message ?? ""}`.toLowerCase();
  return value.includes("cancel") || value.includes("취소") || value.includes("user_abort");
}

function readLocalStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocalStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Embedded/private contexts can disable storage; the generated ID remains valid for this session.
  }
}

export async function shareResult(scoreMs: number, rank?: number): Promise<void> {
  const rankText = rank ? ` 주간 ${rank}위!` : "";
  await shareMessage(withShareUrl(`타이밍에서 ${scoreMs.toFixed(3)}ms 오차를 기록했어요.${rankText}`));
}

export function isShareTicketRewardEnabled(): boolean {
  if (isIosApp) return Boolean(import.meta.env.VITE_SHARE_URL?.trim());
  if (import.meta.env.VITE_AUTH_MODE !== "toss") return true;
  return isValidContactsViralModuleId(resolveContactsViralModuleId());
}

export async function shareForTicketReward(
  context: ShareRewardRecoveryContext,
  maxRewardCount: number,
  signal?: AbortSignal,
  onNativeOpenChange?: (isOpen: boolean) => void,
): Promise<ShareRewardClaim> {
  if (
    !Number.isInteger(maxRewardCount) ||
    maxRewardCount < 1 ||
    maxRewardCount > CONTACTS_VIRAL_MAX_REWARDS_PER_SESSION
  ) {
    throw new Error("받을 수 있는 공유 보상 수를 확인하지 못했어요. 서버에 다시 연결해 주세요.");
  }

  if (!isShareTicketRewardEnabled()) {
    throw new Error("공유 리워드 설정을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.");
  }

  if (isIosApp) return shareForIosTicketReward(context, signal, onNativeOpenChange);

  if (import.meta.env.VITE_AUTH_MODE === "toss") {
    if (!isAppsInTossWebView()) {
      throw new Error("공유 보상은 토스 앱 안에서만 받을 수 있어요.");
    }

    const moduleId = resolveContactsViralModuleId();
    let supported: boolean;
    try {
      supported = isMinVersionSupported({
        android: CONTACTS_VIRAL_MINIMUM_TOSS_VERSION,
        ios: CONTACTS_VIRAL_MINIMUM_TOSS_VERSION,
      });
    } catch {
      throw new Error("토스 앱 버전을 확인하지 못했어요. 앱을 업데이트한 뒤 다시 시도해 주세요.");
    }

    const claim = await collectContactsViralReward({
      moduleId,
      dayId: context.dayId,
      maxRewardCount,
      isSupported: supported,
      start: contactsViral,
      onVerifiedReward: verified =>
        writePendingContactsViralRewardClaim(context, verified, moduleId),
      onNativeOpenChange,
      signal,
    });
    writePendingContactsViralRewardClaim(context, claim, moduleId);
    return claim;
  }

  onNativeOpenChange?.(true);
  try {
    await shareRewardMessage(withShareUrl("타이밍에서 내 감각으로 목표 시간을 맞춰보세요."));
    return {
      source: "development",
      dayId: context.dayId,
      receiptToken: createDevelopmentShareReceipt(),
      rewardAmount: CONTACTS_VIRAL_REWARD_AMOUNT,
      rewardUnit: CONTACTS_VIRAL_REWARD_UNIT,
    };
  } finally {
    onNativeOpenChange?.(false);
  }
}

export function createDevelopmentShareReceipt(): string {
  if (import.meta.env.VITE_AUTH_MODE === "toss") {
    throw new Error("운영 빌드에서는 개발용 공유 영수증을 사용할 수 없습니다.");
  }

  return `dev-share:${createRandomId(32)}`;
}

export function readPendingContactsViralRewardClaim(
  context: ShareRewardRecoveryContext,
): ContactsViralRewardClaim | IosShareRewardClaim | undefined {
  if (isIosApp) return readPendingIosShareReward(context);
  const moduleId = resolveContactsViralModuleId();
  const serialized = readLocalStorage(resolvePendingContactsViralRewardKey(context));
  if (!serialized || !isValidContactsViralModuleId(moduleId)) return undefined;

  try {
    const record = JSON.parse(serialized) as {
      moduleId?: unknown;
      claim?: Partial<ContactsViralRewardClaim>;
    };
    const claim = record.claim;
    const rewardAmount = claim?.rewardAmount;
    if (
      record.moduleId !== moduleId ||
      claim?.source !== "contactsViral" ||
      claim.dayId !== context.dayId ||
      typeof claim.claimId !== "string" ||
      !contactsViralClaimIdPattern.test(claim.claimId) ||
      claim.receiptToken !== `contacts-viral:${claim.claimId}` ||
      !Number.isInteger(rewardAmount) ||
      rewardAmount === undefined ||
      rewardAmount < CONTACTS_VIRAL_REWARD_AMOUNT ||
      rewardAmount > CONTACTS_VIRAL_MAX_REWARDS_PER_SESSION ||
      claim.rewardUnit !== CONTACTS_VIRAL_REWARD_UNIT
    ) {
      clearPendingContactsViralRewardClaim(context);
      return undefined;
    }

    return {
      source: "contactsViral",
      dayId: context.dayId,
      claimId: claim.claimId,
      receiptToken: claim.receiptToken,
      rewardAmount,
      rewardUnit: CONTACTS_VIRAL_REWARD_UNIT,
    };
  } catch {
    clearPendingContactsViralRewardClaim(context);
    return undefined;
  }
}

export function clearPendingContactsViralRewardClaim(context: ShareRewardRecoveryContext): void {
  if (isIosApp) { clearPendingIosShareReward(context); return; }
  try {
    localStorage.removeItem(resolvePendingContactsViralRewardKey(context));
  } catch {
    // Embedded/private contexts can disable storage.
  }
}

function writePendingContactsViralRewardClaim(
  context: ShareRewardRecoveryContext,
  claim: ContactsViralRewardClaim,
  moduleId: string,
): void {
  writeLocalStorage(resolvePendingContactsViralRewardKey(context), JSON.stringify({
    moduleId,
    claim,
  }));
}

function resolvePendingContactsViralRewardKey(context: ShareRewardRecoveryContext): string {
  if (
    !context.userId ||
    context.userId.length > 128 ||
    !/^\d{8}$/.test(context.dayId)
  ) {
    throw new Error("공유 보상 사용자 정보를 확인하지 못했어요. 서버에 다시 연결해 주세요.");
  }

  return `${pendingContactsViralRewardKey}.${encodeURIComponent(context.userId)}.${context.dayId}`;
}

function resolveContactsViralModuleId(): string {
  return import.meta.env.VITE_CONTACTS_VIRAL_MODULE_ID?.trim() ?? "";
}

function createRandomId(length: number): string {
  const cryptoApi = typeof crypto !== "undefined" ? crypto : undefined;
  const bytes = new Uint8Array(length);

  if (cryptoApi?.getRandomValues) {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  let value = "";
  for (const byte of bytes) {
    value += randomAlphabet[byte % randomAlphabet.length];
  }

  return value;
}

function withShareUrl(message: string) {
  if (isIosApp && !import.meta.env.VITE_SHARE_URL?.trim()) return message;
  return `${message}\n${resolveShareUrl()}`;
}

function resolveShareUrl() {
  const configuredUrl = import.meta.env.VITE_SHARE_URL?.trim();
  if (configuredUrl) return configuredUrl;

  if (typeof window !== "undefined" && window.location.origin.startsWith("http")) {
    return window.location.origin;
  }

  return productionShareUrl;
}

async function shareMessage(message: string): Promise<void> {
  if (isIosApp || isAppsInTossWebView()) {
    await share({ message });
    return;
  }

  if (navigator.share) {
    await navigator.share({ text: message });
    return;
  }

  if (navigator.clipboard) {
    await navigator.clipboard.writeText(message);
    return;
  }

  throw new Error("공유 기능을 사용할 수 없는 브라우저입니다.");
}

async function shareRewardMessage(message: string): Promise<void> {
  if (isAppsInTossWebView()) {
    await share({ message });
    return;
  }

  if (navigator.share) {
    await navigator.share({ text: message });
    return;
  }

  throw new Error("공유 보상은 공유 기능을 지원하는 모바일 브라우저에서 받을 수 있어요.");
}
