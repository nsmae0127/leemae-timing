export const CONTACTS_VIRAL_MINIMUM_TOSS_VERSION = "5.223.0";
export const CONTACTS_VIRAL_REWARD_AMOUNT = 1;
export const CONTACTS_VIRAL_REWARD_UNIT = "랭킹 티켓";
export const CONTACTS_VIRAL_VERIFIED_CLOSE_GRACE_MS = 15_000;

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

export type ShareRewardClaim = ContactsViralRewardClaim | DevelopmentShareRewardClaim;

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
      sentRewardsCount: number;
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
  isSupported: boolean;
  start: ContactsViralStarter;
  onVerifiedReward?: (claim: ContactsViralRewardClaim) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  verifiedCloseGraceMs?: number;
}

const moduleIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidContactsViralModuleId(moduleId: string | undefined): moduleId is string {
  return Boolean(moduleId && moduleIdPattern.test(moduleId));
}

export function collectContactsViralReward({
  moduleId,
  dayId,
  isSupported,
  start,
  onVerifiedReward,
  signal,
  timeoutMs,
  verifiedCloseGraceMs = CONTACTS_VIRAL_VERIFIED_CLOSE_GRACE_MS,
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

  if (signal?.aborted) {
    return Promise.reject(new ShareRewardError(
      "공유를 취소했어요. 공유를 완료하면 티켓을 받을 수 있어요.",
      "cancelled",
    ));
  }

  const resolvedVerifiedCloseGraceMs =
    Number.isFinite(verifiedCloseGraceMs) && verifiedCloseGraceMs >= 0
      ? verifiedCloseGraceMs
      : CONTACTS_VIRAL_VERIFIED_CLOSE_GRACE_MS;

  return new Promise((resolve, reject) => {
    let cleanup: (() => void) | undefined;
    let cleanupRequested = false;
    let cleanupCalled = false;
    let settled = false;
    let verifiedReward: ContactsViralRewardClaim | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let verifiedCloseTimeout: ReturnType<typeof setTimeout> | undefined;

    const clearTimers = () => {
      if (timeout !== undefined) clearTimeout(timeout);
      if (verifiedCloseTimeout !== undefined) clearTimeout(verifiedCloseTimeout);
    };

    const release = () => {
      if (cleanupCalled) return;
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

    const settleResolve = (claim: ContactsViralRewardClaim) => {
      if (settled) return;
      settled = true;
      clearTimers();
      signal?.removeEventListener("abort", handleAbort);
      release();
      resolve(claim);
    };

    function settleReject(error: ShareRewardError) {
      if (settled) return;
      settled = true;
      clearTimers();
      signal?.removeEventListener("abort", handleAbort);
      release();
      reject(error);
    }

    function handleAbort() {
      settleReject(new ShareRewardError(
        "공유를 취소했어요. 공유를 완료하면 티켓을 받을 수 있어요.",
        "cancelled",
      ));
    }

    signal?.addEventListener("abort", handleAbort, { once: true });
    if (signal?.aborted) {
      handleAbort();
      return;
    }

    if (timeoutMs !== undefined) {
      timeout = setTimeout(() => {
        if (verifiedReward) {
          settleResolve(verifiedReward);
          return;
        }
        settleReject(new ShareRewardError(
          "공유 확인 시간이 초과됐어요. 토스 앱에서 다시 시도해 주세요.",
          "timeout",
        ));
      }, timeoutMs);
    }

    try {
      cleanup = start({
        options: { moduleId },
        onEvent: event => {
          if (settled) return;

          if (event.type === "sendViral") {
            if (verifiedReward) return;
            if (
              event.data.rewardAmount !== CONTACTS_VIRAL_REWARD_AMOUNT ||
              event.data.rewardUnit.trim() !== CONTACTS_VIRAL_REWARD_UNIT
            ) {
              settleReject(new ShareRewardError(
                "공유 리워드 설정이 일치하지 않아 티켓을 지급하지 않았어요.",
                "invalidReward",
              ));
              return;
            }

            const claimId = createClaimId();
            verifiedReward = {
              source: "contactsViral",
              dayId,
              claimId,
              receiptToken: `contacts-viral:${claimId}`,
              rewardAmount: CONTACTS_VIRAL_REWARD_AMOUNT,
              rewardUnit: CONTACTS_VIRAL_REWARD_UNIT,
            };
            try {
              onVerifiedReward?.(verifiedReward);
            } catch {
              // Local recovery persistence is best-effort and never changes the native result.
            }
            verifiedCloseTimeout = setTimeout(() => {
              if (verifiedReward) settleResolve(verifiedReward);
            }, resolvedVerifiedCloseGraceMs);
            return;
          }

          if (verifiedReward) {
            settleResolve(verifiedReward);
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
          if (verifiedReward) {
            settleResolve(verifiedReward);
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
