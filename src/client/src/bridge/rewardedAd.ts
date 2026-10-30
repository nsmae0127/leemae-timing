import {
  loadFullScreenAd,
  showFullScreenAd,
} from "@apps-in-toss/web-framework";
import type { ClaimAdRewardPayload } from "../protocol";
import { isIosApp } from "../platform/runtime";
import { consumeIosAdClaimId } from "../platform/ios/rewardReceipt";
import type { FullScreenAdLoadBridge } from "./fullScreenAdLoadCoordinator";

export const AIT_TEST_REWARDED_AD_GROUP_ID = "ait-ad-test-rewarded-id";
export const RANKING_TICKET_AD_REWARD_UNIT = "랭킹전 티켓";
export const RANKING_TICKET_AD_REWARD_AMOUNT = 1;

const defaultLoadTimeoutMs = 30_000;
const defaultShowTimeoutMs = 120_000;
const defaultUnavailableReloadDelayMs = 1_500;
const pendingRewardKeyPrefix = "timing.pendingRewardedAd";
const pendingRewardRecordVersion = 1;
const claimIdPattern = /^[0-9a-f]{32}$/;

export type RewardedAdStatus =
  | "disabled"
  | "unavailable"
  | "idle"
  | "loading"
  | "ready"
  | "showing";
export type RewardedAdPhase = "load" | "show" | "reward";
export type RewardedAdShowResult = "rewarded" | "dismissed" | "failed" | "skipped";
export type RewardedAdLifecycleEvent =
  | "load_started"
  | "load_succeeded"
  | "load_failed"
  | "show_requested"
  | "impression"
  | "dismissed"
  | "show_failed"
  | "reward_earned";

export function isRankingTicketRewardedAdAvailable(
  status: RewardedAdStatus,
  rewardPending: boolean,
): boolean {
  return rewardPending || (status !== "disabled" && status !== "unavailable");
}

export interface VerifiedRankingTicketAdReward {
  rewardUnit: typeof RANKING_TICKET_AD_REWARD_UNIT;
  rewardAmount: typeof RANKING_TICKET_AD_REWARD_AMOUNT;
}

export interface RewardedAdRecoveryContext {
  userId: string;
  dayId: string;
  adGroupId: string;
}

export interface PendingRankingTicketAdRewardRecord {
  claim: ClaimAdRewardPayload;
  adOpportunityIndex?: number;
}

type ShowAdEvent =
  | { type: "requested" }
  | { type: "show" }
  | { type: "impression" }
  | { type: "clicked" }
  | { type: "dismissed" }
  | { type: "failedToShow" }
  | { type: "userEarnedReward"; data: { unitType: string; unitAmount: number } };

type ShowAdBridge = {
  (params: {
    options: { adGroupId: string };
    onEvent: (event: ShowAdEvent) => void;
    onError: (error: Error) => void;
  }): () => void;
  isSupported: () => boolean;
};

export interface RankingTicketRewardedAdControllerOptions {
  adGroupId?: string;
  loadAd?: FullScreenAdLoadBridge;
  showAd?: ShowAdBridge;
  loadTimeoutMs?: number;
  showTimeoutMs?: number;
  unavailableReloadDelayMs?: number;
  onVerifiedReward?: (reward: VerifiedRankingTicketAdReward) => void | Promise<void>;
  onDiagnostic?: (phase: RewardedAdPhase, error: unknown) => void;
  onLifecycleEvent?: (event: RewardedAdLifecycleEvent) => void;
}

export function isVerifiedRankingTicketAdReward(
  data: { unitType?: unknown; unitAmount?: unknown },
  adGroupId?: string,
): data is {
  unitType: string;
  unitAmount: typeof RANKING_TICKET_AD_REWARD_AMOUNT;
} {
  if (data.unitAmount !== RANKING_TICKET_AD_REWARD_AMOUNT) return false;
  if (adGroupId === AIT_TEST_REWARDED_AD_GROUP_ID) {
    // The official generic test placement does not document a configurable
    // unitType. Production placements still require the exact console unit.
    return typeof data.unitType === "string" && data.unitType.trim().length > 0;
  }
  return data.unitType === RANKING_TICKET_AD_REWARD_UNIT;
}

export function createPendingRankingTicketAdRewardClaim(
  context: RewardedAdRecoveryContext,
  reward: VerifiedRankingTicketAdReward,
  adOpportunityIndex?: number,
): ClaimAdRewardPayload {
  validateRecoveryContext(context);
  if (
    reward.rewardAmount !== RANKING_TICKET_AD_REWARD_AMOUNT ||
    reward.rewardUnit !== RANKING_TICKET_AD_REWARD_UNIT
  ) {
    throw new Error("광고 리워드 설정이 일치하지 않아요.");
  }

  const claimId = isIosApp ? consumeIosAdClaimId() : createClaimId();
  if (!claimId) throw new Error("광고 보상 확인 정보를 찾을 수 없어요.");
  const claim: ClaimAdRewardPayload = {
    dayId: context.dayId,
    claimId,
    receiptToken: `${isIosApp ? "admob-rewarded-ad" : "ait-rewarded-ad"}:${claimId}`,
    adGroupId: context.adGroupId,
    rewardAmount: RANKING_TICKET_AD_REWARD_AMOUNT,
    rewardUnit: RANKING_TICKET_AD_REWARD_UNIT,
  };
  const record = {
    version: pendingRewardRecordVersion,
    claim,
    adOpportunityIndex: normalizeOpportunityIndex(adOpportunityIndex),
  };
  writeStorage(resolvePendingRewardKey(context), JSON.stringify(record));
  return claim;
}

export function readPendingRankingTicketAdRewardClaim(
  context: RewardedAdRecoveryContext,
): ClaimAdRewardPayload | undefined {
  return readPendingRankingTicketAdRewardRecord(context)?.claim;
}

export function readPendingRankingTicketAdRewardRecord(
  context: RewardedAdRecoveryContext,
): PendingRankingTicketAdRewardRecord | undefined {
  validateRecoveryContext(context);
  const serialized = readStorage(resolvePendingRewardKey(context));
  if (!serialized) return undefined;

  try {
    const parsed = JSON.parse(serialized) as unknown;
    const storedRecord: {
      claim: unknown;
      adOpportunityIndex?: unknown;
    } = isStoredPendingRewardRecord(parsed)
      ? parsed
      : { claim: parsed };
    const claim = parseStoredClaim(storedRecord.claim, context);
    if (!claim) {
      clearPendingRankingTicketAdRewardClaim(context);
      return undefined;
    }

    return {
      claim,
      adOpportunityIndex: normalizeOpportunityIndex(
        storedRecord.adOpportunityIndex,
      ),
    };
  } catch {
    clearPendingRankingTicketAdRewardClaim(context);
    return undefined;
  }
}

export function clearPendingRankingTicketAdRewardClaim(
  context: RewardedAdRecoveryContext,
): void {
  try {
    localStorage.removeItem(resolvePendingRewardKey(context));
  } catch {
    // Embedded/private contexts can disable storage.
  }
}

export class RankingTicketRewardedAdController {
  private readonly adGroupId?: string;
  private readonly loadAd: FullScreenAdLoadBridge;
  private readonly showAd: ShowAdBridge;
  private readonly loadTimeoutMs: number;
  private readonly showTimeoutMs: number;
  private readonly unavailableReloadDelayMs: number;
  private readonly onVerifiedReward?: (
    reward: VerifiedRankingTicketAdReward,
  ) => void | Promise<void>;
  private readonly onDiagnostic?: (phase: RewardedAdPhase, error: unknown) => void;
  private readonly onLifecycleEvent?: (event: RewardedAdLifecycleEvent) => void;
  private readonly listeners = new Set<() => void>();

  private status: RewardedAdStatus;
  private loadCleanup?: () => void;
  private showCleanup?: () => void;
  private loadTimeout?: ReturnType<typeof setTimeout>;
  private showTimeout?: ReturnType<typeof setTimeout>;
  private unavailableReloadTimeout?: ReturnType<typeof setTimeout>;
  private settleActiveShow?: (result: RewardedAdShowResult) => void;
  private nativeLifecycleCompletion: Promise<void> = Promise.resolve();
  private resolveNativeLifecycle?: () => void;
  private unavailableReloadAttempted = false;
  private disposed = false;

  constructor(options: RankingTicketRewardedAdControllerOptions = {}) {
    this.adGroupId = normalizeAdGroupId(options.adGroupId);
    this.loadAd =
      options.loadAd ?? (loadFullScreenAd as FullScreenAdLoadBridge);
    this.showAd = options.showAd ?? (showFullScreenAd as ShowAdBridge);
    this.loadTimeoutMs = normalizePositiveInteger(options.loadTimeoutMs, defaultLoadTimeoutMs);
    this.showTimeoutMs = normalizePositiveInteger(options.showTimeoutMs, defaultShowTimeoutMs);
    this.unavailableReloadDelayMs = normalizePositiveInteger(
      options.unavailableReloadDelayMs,
      defaultUnavailableReloadDelayMs,
    );
    this.onVerifiedReward = options.onVerifiedReward;
    this.onDiagnostic = options.onDiagnostic;
    this.onLifecycleEvent = options.onLifecycleEvent;
    this.status = this.adGroupId && this.isBridgeSupported() ? "idle" : "disabled";
  }

  get currentStatus(): RewardedAdStatus {
    return this.status;
  }

  get isReady(): boolean {
    return this.status === "ready";
  }

  retryUnavailableOnce(): boolean {
    if (
      this.disposed ||
      this.status !== "unavailable" ||
      this.unavailableReloadAttempted ||
      !this.adGroupId
    ) {
      return false;
    }

    this.unavailableReloadAttempted = true;
    this.unavailableReloadTimeout = setTimeout(() => {
      this.unavailableReloadTimeout = undefined;
      if (this.disposed || this.status !== "unavailable") return;
      this.status = "idle";
      this.notify();
      this.preload();
    }, this.unavailableReloadDelayMs);
    return true;
  }

  waitForNativeLifecycle(): Promise<void> {
    return this.nativeLifecycleCompletion;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  preload(): boolean {
    if (this.disposed || this.status !== "idle" || !this.adGroupId) {
      return false;
    }

    this.status = "loading";
    this.notify();
    let loadRequestStarted = false;
    const startLoadTimeout = () => {
      if (
        loadRequestStarted ||
        this.disposed ||
        this.status !== "loading"
      ) {
        return;
      }
      loadRequestStarted = true;
      this.reportLifecycle("load_started");
      this.loadTimeout = setTimeout(() => {
        if (this.disposed || this.status !== "loading") return;
        this.cleanupLoad();
        this.status = "unavailable";
        this.reportLifecycle("load_failed");
        this.onDiagnostic?.("load", new Error("Rewarded ad load timed out."));
        this.notify();
      }, this.loadTimeoutMs);
    };
    const serializesRequests = this.loadAd.serializesRequests === true;
    if (!serializesRequests) {
      startLoadTimeout();
    }

    try {
      const unregister = this.loadAd({
        options: { adGroupId: this.adGroupId },
        ...(serializesRequests
          ? { onRequestStarted: startLoadTimeout }
          : {}),
        onEvent: event => {
          if (this.disposed || this.status !== "loading" || event.type !== "loaded") return;
          this.clearLoadTimeout();
          this.status = "ready";
          this.reportLifecycle("load_succeeded");
          this.notify();
        },
        onError: error => {
          if (this.disposed || this.status !== "loading") return;
          this.cleanupLoad();
          this.status = "unavailable";
          this.reportLifecycle("load_failed");
          this.onDiagnostic?.("load", error);
          this.notify();
        },
      });
      if (this.disposed || this.status !== "loading") {
        safelyCleanup(unregister);
      } else {
        this.loadCleanup = unregister;
      }
      return true;
    } catch (error) {
      this.cleanupLoad();
      this.status = "unavailable";
      this.reportLifecycle("load_failed");
      this.onDiagnostic?.("load", error);
      this.notify();
      return false;
    }
  }

  showIfReady(): Promise<RewardedAdShowResult> {
    if (this.disposed || this.status !== "ready" || !this.adGroupId) {
      return Promise.resolve("skipped");
    }

    this.cleanupLoad();
    this.status = "showing";
    this.notify();
    this.reportLifecycle("show_requested");
    const adGroupId = this.adGroupId;
    this.nativeLifecycleCompletion = new Promise(resolve => {
      this.resolveNativeLifecycle = resolve;
    });

    return new Promise(resolve => {
      let settled = false;
      let rewardVerified = false;
      let nativeFinished = false;
      let statusAfterClose: RewardedAdStatus = "idle";
      let impressionReported = false;

      const finishNativeLifecycle = () => {
        if (nativeFinished) return;
        nativeFinished = true;
        this.cleanupShow();
        if (!this.disposed && this.status === "showing") {
          this.status = statusAfterClose;
          this.notify();
        }
      };

      const settle = (
        result: RewardedAdShowResult,
        error?: unknown,
        waitForNativeClose = false,
      ) => {
        if (settled) return;
        settled = true;
        this.settleActiveShow = undefined;
        if (result === "dismissed" && !rewardVerified) {
          this.reportLifecycle("dismissed");
        } else if (result === "failed" && !rewardVerified) {
          this.reportLifecycle("show_failed");
        }
        if (result === "failed" && !rewardVerified) {
          statusAfterClose = "unavailable";
        }
        if (error !== undefined) {
          this.onDiagnostic?.("show", error);
        }
        if (waitForNativeClose) {
          if (this.showTimeout) clearTimeout(this.showTimeout);
          // Some Toss Android versions omit `dismissed` after a verified reward.
          // Resolve immediately, but retain the native listener until a terminal
          // event or this bounded cleanup watchdog.
          this.showTimeout = setTimeout(
            finishNativeLifecycle,
            this.showTimeoutMs,
          );
        } else {
          finishNativeLifecycle();
        }
        resolve(result);
      };

      this.settleActiveShow = settle;
      this.showTimeout = setTimeout(() => {
        settle(
          rewardVerified ? "rewarded" : "failed",
          new Error("Rewarded ad event timed out."),
        );
      }, this.showTimeoutMs);

      try {
        const unregister = this.showAd({
          options: { adGroupId },
          onEvent: event => {
            if (this.disposed) return;
            if (settled) {
              if (event.type === "dismissed" || event.type === "failedToShow") {
                finishNativeLifecycle();
              }
              return;
            }

            if (event.type === "userEarnedReward") {
              if (!isVerifiedRankingTicketAdReward(event.data, adGroupId)) {
                this.onDiagnostic?.(
                  "reward",
                  new Error("Rewarded ad payload did not match the registered ticket reward."),
                );
                return;
              }

              if (rewardVerified) return;
              rewardVerified = true;
              this.reportLifecycle("reward_earned");
              const reward: VerifiedRankingTicketAdReward = {
                rewardUnit: RANKING_TICKET_AD_REWARD_UNIT,
                rewardAmount: RANKING_TICKET_AD_REWARD_AMOUNT,
              };
              try {
                const pending = this.onVerifiedReward?.(reward);
                void Promise.resolve(pending).catch(error => {
                  this.onDiagnostic?.("reward", error);
                });
              } catch (error) {
                this.onDiagnostic?.("reward", error);
              }
              settle("rewarded", undefined, true);
              return;
            }

            if (event.type === "impression" && !impressionReported) {
              impressionReported = true;
              this.reportLifecycle("impression");
              return;
            }

            if (event.type === "dismissed") {
              settle(rewardVerified ? "rewarded" : "dismissed");
              return;
            }

            if (event.type === "failedToShow") {
              settle(
                rewardVerified ? "rewarded" : "failed",
                new Error("Rewarded ad failed to show."),
              );
            }
          },
          onError: error => {
            if (settled) {
              finishNativeLifecycle();
              return;
            }
            settle(rewardVerified ? "rewarded" : "failed", error);
          },
        });
        if (nativeFinished || this.disposed) {
          safelyCleanup(unregister);
        } else {
          this.showCleanup = unregister;
        }
      } catch (error) {
        settle("failed", error);
      }
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearUnavailableReloadTimeout();
    this.cleanupLoad();
    this.cleanupShow();
    this.settleActiveShow?.("skipped");
    this.settleActiveShow = undefined;
    this.listeners.clear();
    this.status = "disabled";
  }

  private isBridgeSupported(): boolean {
    try {
      return this.loadAd.isSupported() && this.showAd.isSupported();
    } catch (error) {
      this.onDiagnostic?.("load", error);
      return false;
    }
  }

  private cleanupLoad(): void {
    this.clearLoadTimeout();
    const cleanup = this.loadCleanup;
    this.loadCleanup = undefined;
    try {
      cleanup?.();
    } catch {
      // Native callback cleanup is best-effort during WebView teardown.
    }
  }

  private cleanupShow(): void {
    if (this.showTimeout) {
      clearTimeout(this.showTimeout);
      this.showTimeout = undefined;
    }
    const cleanup = this.showCleanup;
    this.showCleanup = undefined;
    try {
      cleanup?.();
    } catch {
      // Native callback cleanup is best-effort during WebView teardown.
    }
    const resolveNativeLifecycle = this.resolveNativeLifecycle;
    this.resolveNativeLifecycle = undefined;
    resolveNativeLifecycle?.();
  }

  private clearLoadTimeout(): void {
    if (!this.loadTimeout) return;
    clearTimeout(this.loadTimeout);
    this.loadTimeout = undefined;
  }

  private clearUnavailableReloadTimeout(): void {
    if (!this.unavailableReloadTimeout) return;
    clearTimeout(this.unavailableReloadTimeout);
    this.unavailableReloadTimeout = undefined;
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private reportLifecycle(event: RewardedAdLifecycleEvent): void {
    try {
      this.onLifecycleEvent?.(event);
    } catch {
      // Product analytics must never affect the native ad lifecycle.
    }
  }
}

function normalizeAdGroupId(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  if (!normalized || normalized.length > 200 || /\s/.test(normalized)) return undefined;
  return normalized;
}

function validateRecoveryContext(context: RewardedAdRecoveryContext): void {
  if (
    !context.userId ||
    context.userId.length > 128 ||
    !/^\d{8}$/.test(context.dayId) ||
    normalizeAdGroupId(context.adGroupId) !== context.adGroupId
  ) {
    throw new Error("광고 보상 사용자 정보를 확인하지 못했어요.");
  }
}

function isStoredPendingRewardRecord(value: unknown): value is {
  version: number;
  claim: unknown;
  adOpportunityIndex?: unknown;
} {
  return typeof value === "object" &&
    value !== null &&
    "claim" in value &&
    (value as { version?: unknown }).version === pendingRewardRecordVersion;
}

function parseStoredClaim(
  value: unknown,
  context: RewardedAdRecoveryContext,
): ClaimAdRewardPayload | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const claim = value as Partial<ClaimAdRewardPayload>;
  if (
    claim.dayId !== context.dayId ||
    typeof claim.claimId !== "string" ||
    !claimIdPattern.test(claim.claimId) ||
    claim.receiptToken !== `${isIosApp ? "admob-rewarded-ad" : "ait-rewarded-ad"}:${claim.claimId}` ||
    claim.adGroupId !== context.adGroupId ||
    claim.rewardAmount !== RANKING_TICKET_AD_REWARD_AMOUNT ||
    claim.rewardUnit !== RANKING_TICKET_AD_REWARD_UNIT
  ) {
    return undefined;
  }

  return {
    dayId: context.dayId,
    claimId: claim.claimId,
    receiptToken: claim.receiptToken,
    adGroupId: context.adGroupId,
    rewardAmount: RANKING_TICKET_AD_REWARD_AMOUNT,
    rewardUnit: RANKING_TICKET_AD_REWARD_UNIT,
  };
}

function normalizeOpportunityIndex(value: unknown): number | undefined {
  return Number.isSafeInteger(value) && (value as number) > 0
    ? value as number
    : undefined;
}

function resolvePendingRewardKey(context: RewardedAdRecoveryContext): string {
  return `${pendingRewardKeyPrefix}.${encodeURIComponent(context.userId)}.${context.dayId}`;
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The in-memory claim still lets the current session complete.
  }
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

function normalizePositiveInteger(value: number | undefined, fallback: number): number {
  return Number.isSafeInteger(value) && (value ?? 0) > 0 ? value as number : fallback;
}

function safelyCleanup(cleanup: () => void): void {
  try {
    cleanup();
  } catch {
    // Native callback cleanup is best-effort during synchronous bridge teardown.
  }
}
