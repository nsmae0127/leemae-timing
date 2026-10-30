export const CONTACTS_VIRAL_MINIMUM_TOSS_VERSION = "5.223.0";
export const CONTACTS_VIRAL_REWARD_AMOUNT = 1;
export const CONTACTS_VIRAL_REWARD_UNIT = "랭킹 티켓";
export const CONTACTS_VIRAL_MAX_REWARDS_PER_SESSION = 5;
export const CONTACTS_VIRAL_DEFAULT_TIMEOUT_MS = 120_000;

export type ContactsViralRewardClaim = {
  source: "contactsViral";
  dayId: string;
  claimId: string;
  receiptToken: string;
  rewardAmount: number;
  rewardUnit: string;
};

export type DevelopmentShareRewardClaim = {
  source: "development";
  dayId: string;
  receiptToken: string;
  rewardAmount: number;
  rewardUnit: string;
};

export type IosShareRewardClaim = Omit<ContactsViralRewardClaim, "source"> & { source: "iosShare" };

export type ShareRewardClaim = ContactsViralRewardClaim | DevelopmentShareRewardClaim | IosShareRewardClaim;

type ContactsViralEvent =
  | {
    type: "sendViral";
    data: {
      rewardAmount: number;
      rewardUnit: string;
    };
  }
  | {
    type: "close";
    data: {
      closeReason: "clickBackButton" | "noReward";
      sentRewardAmount?: number;
      sendableRewardsCount?: number;
      sentRewardsCount: number;
      rewardUnit?: string;
    };
  };

type ContactsViralParams = {
  options: {
    moduleId: string;
  };
  onEvent: (event: ContactsViralEvent) => void;
  onError: (error: unknown) => void;
};

export type ContactsViralStarter = (params: ContactsViralParams) => () => void;

export type ShareRewardErrorCode =
  | "unsupported"
  | "cancelled"
  | "noReward"
  | "invalidConfiguration"
  | "invalidReward"
  | "bridgeError"
  | "timeout";

export class ShareRewardError extends Error {
  constructor(message: string, readonly code: ShareRewardErrorCode) {
    super(message);
    this.name = "ShareRewardError";
  }
}

interface CollectContactsViralRewardOptions {
  moduleId: string;
  dayId: string;
  maxRewardCount: number;
  isSupported: boolean;
  start: ContactsViralStarter;
  onVerifiedReward?: (claim: ContactsViralRewardClaim) => void;
  onNativeOpenChange?: (isOpen: boolean) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}

const moduleIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidContactsViralModuleId(moduleId: string | undefined): moduleId is string {
  return Boolean(moduleId && moduleIdPattern.test(moduleId));
}

export function collectContactsViralReward({
  moduleId,
  dayId,
  maxRewardCount,
  isSupported,
  start,
  onVerifiedReward,
  onNativeOpenChange,
  signal,
  timeoutMs = CONTACTS_VIRAL_DEFAULT_TIMEOUT_MS,
}: CollectContactsViralRewardOptions): Promise<ContactsViralRewardClaim> {
  if (!isValidContactsViralModuleId(moduleId)) {
    return Promise.reject(new ShareRewardError(
      "공유 리워드 설정을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.",
      "invalidConfiguration",
    ));
  }

  if (!isSupported) {
    return Promise.reject(new ShareRewardError(
      "공유 보상을 받으려면 토스 앱을 최신 버전으로 업데이트해 주세요.",
      "unsupported",
    ));
  }

  if (!/^\d{8}$/.test(dayId)) {
    return Promise.reject(new ShareRewardError(
      "공유 보상 날짜를 확인하지 못했어요. 서버에 다시 연결해 주세요.",
      "invalidConfiguration",
    ));
  }

  if (
    !Number.isInteger(maxRewardCount) ||
    maxRewardCount < 1 ||
    maxRewardCount > CONTACTS_VIRAL_MAX_REWARDS_PER_SESSION
  ) {
    return Promise.reject(new ShareRewardError(
      "받을 수 있는 공유 보상 수를 확인하지 못했어요. 서버에 다시 연결해 주세요.",
      "invalidConfiguration",
    ));
  }

  if (signal?.aborted) {
    return Promise.reject(new ShareRewardError(
      "공유를 취소했어요. 공유를 완료하면 티켓을 받을 수 있어요.",
      "cancelled",
    ));
  }

  const resolvedTimeoutMs =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : CONTACTS_VIRAL_DEFAULT_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    let cleanup: (() => void) | undefined;
    let cleanupRequested = false;
    let cleanupCalled = false;
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let verifiedSendCount = 0;
    let persistedRewardCount = 0;
    let nativeOpen = false;
    const claimId = createClaimId();

    const clearTimers = () => {
      if (timeout !== undefined) clearTimeout(timeout);
    };

    const release = () => {
      if (cleanupCalled) return;
      clearTimers();
      signal?.removeEventListener("abort", handleAbort);
      if (!cleanup) {
        cleanupRequested = true;
        return;
      }

      cleanupCalled = true;
      try {
        cleanup();
      } catch {
        // The reward result has already been settled; cleanup failures must not grant twice.
      }
    };

    const updateNativeOpen = (isOpen: boolean) => {
      if (nativeOpen === isOpen) return;
      nativeOpen = isOpen;
      try {
        onNativeOpenChange?.(isOpen);
      } catch {
        // UI lifecycle observation is best-effort and must not affect reward verification.
      }
    };

    const settleResolve = (claim: ContactsViralRewardClaim) => {
      if (settled) return;
      settled = true;
      persistVerifiedReward(claim);
      updateNativeOpen(false);
      resolve(claim);
      release();
    };

    function settleReject(error: ShareRewardError) {
      if (!settled) {
        settled = true;
        updateNativeOpen(false);
        reject(error);
      }
      release();
    }

    function handleAbort() {
      if (settled) {
        release();
        return;
      }
      settleReject(new ShareRewardError(
        "공유를 취소했어요. 공유를 완료하면 티켓을 받을 수 있어요.",
        "cancelled",
      ));
    }

    function createClaim(rewardCount: number) {
      return createContactsViralRewardClaim(
        dayId,
        claimId,
        Math.min(rewardCount, maxRewardCount),
      );
    }

    function persistVerifiedReward(claim: ContactsViralRewardClaim) {
      if (claim.rewardAmount <= persistedRewardCount) return;
      persistedRewardCount = claim.rewardAmount;
      try {
        onVerifiedReward?.(claim);
      } catch {
        // Local recovery persistence is best-effort and never changes the native result.
      }
    }

    signal?.addEventListener("abort", handleAbort, { once: true });
    if (signal?.aborted) {
      handleAbort();
      return;
    }

    timeout = setTimeout(() => {
      if (verifiedSendCount > 0) {
        settleResolve(createClaim(verifiedSendCount));
        return;
      }
      settleReject(new ShareRewardError(
        "공유 확인 시간이 초과됐어요. 토스 앱에서 다시 시도해 주세요.",
        "timeout",
      ));
    }, resolvedTimeoutMs);

    try {
      updateNativeOpen(true);
      cleanup = start({
        options: { moduleId },
        onEvent: event => {
          if (event.type === "sendViral") {
            if (settled) return;
            if (!isExpectedReward(event.data.rewardAmount, event.data.rewardUnit)) {
              settleReject(new ShareRewardError(
                "공유 리워드 설정이 일치하지 않아 티켓을 지급하지 않았어요.",
                "invalidReward",
              ));
              return;
            }

            verifiedSendCount += 1;
            const claim = createClaim(verifiedSendCount);
            persistVerifiedReward(claim);
            return;
          }

          if (settled) {
            release();
            return;
          }

          if (event.data.sentRewardsCount > 0) {
            if (
              !isExpectedCloseReward(
                event.data.sentRewardsCount,
                event.data.sentRewardAmount,
                event.data.rewardUnit,
              ) ||
              event.data.sentRewardsCount < verifiedSendCount
            ) {
              settleReject(new ShareRewardError(
                "공유 리워드 설정이 일치하지 않아 티켓을 지급하지 않았어요.",
                "invalidReward",
              ));
              return;
            }

            settleResolve(createClaim(event.data.sentRewardsCount));
            return;
          }

          if (event.data.closeReason === "noReward") {
            settleReject(new ShareRewardError(
              "현재 받을 수 있는 공유 리워드가 없어요.",
              "noReward",
            ));
            return;
          }

          settleReject(new ShareRewardError(
            "공유를 취소했어요. 공유를 완료하면 티켓을 받을 수 있어요.",
            "cancelled",
          ));
        },
        onError: () => {
          if (settled) {
            release();
            return;
          }
          if (verifiedSendCount > 0) {
            settleResolve(createClaim(verifiedSendCount));
            return;
          }
          settleReject(new ShareRewardError(
            "공유 화면을 열지 못했어요. 잠시 후 다시 시도해 주세요.",
            "bridgeError",
          ));
        },
      });

      if (cleanupRequested) release();
    } catch {
      settleReject(new ShareRewardError(
        "공유 화면을 열지 못했어요. 잠시 후 다시 시도해 주세요.",
        "bridgeError",
      ));
    }
  });
}

function isExpectedReward(rewardAmount: number | undefined, rewardUnit: string | undefined): boolean {
  return rewardAmount === CONTACTS_VIRAL_REWARD_AMOUNT &&
    rewardUnit?.trim() === CONTACTS_VIRAL_REWARD_UNIT;
}

function isExpectedCloseReward(
  sentRewardsCount: number,
  sentRewardAmount: number | undefined,
  rewardUnit: string | undefined,
): boolean {
  return Number.isSafeInteger(sentRewardsCount) &&
    sentRewardsCount > 0 &&
    sentRewardAmount === sentRewardsCount * CONTACTS_VIRAL_REWARD_AMOUNT &&
    rewardUnit?.trim() === CONTACTS_VIRAL_REWARD_UNIT;
}

function createContactsViralRewardClaim(
  dayId: string,
  claimId: string,
  rewardAmount: number,
): ContactsViralRewardClaim {
  return {
    source: "contactsViral",
    dayId,
    claimId,
    receiptToken: `contacts-viral:${claimId}`,
    rewardAmount,
    rewardUnit: CONTACTS_VIRAL_REWARD_UNIT,
  };
}

function createClaimId(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }

  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}
