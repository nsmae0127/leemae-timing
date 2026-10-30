import { grantPromotionReward } from "@apps-in-toss/web-framework";
import { isIosApp } from "../platform/runtime";
import type { RoundResultPayload } from "../protocol";

export const RANKING_PROMOTION_AMOUNT = 10;
export const RANKING_PROMOTION_STORAGE_VERSION = 1;
export const RANKING_PROMOTION_RETRY_COOLDOWN_MS = 30_000;
export const RANKING_PROMOTION_MAX_RETRY_COOLDOWN_MS = 300_000;
export const RANKING_PROMOTION_BRIDGE_TIMEOUT_MS = 15_000;
export const RANKING_PROMOTION_MAX_ATTEMPTS = 5;

export type RankingPromotionClaimStatus =
  | "disabled"
  | "notEligible"
  | "notPending"
  | "pending"
  | "granted"
  | "unsupported"
  | "ended"
  | "exhausted"
  | "misconfigured";

export interface RankingPromotionClaimOutcome {
  status: RankingPromotionClaimStatus;
  source?: "fresh" | "alreadyGranted" | "cache";
  rewardKey?: string;
  errorCode?: string;
  retryAtUnixMs?: number;
}

export interface RankingPromotionContext {
  userId: string;
  dayId: string;
  promotionCode: string;
}

export interface StoredRankingPromotionClaim {
  version: typeof RANKING_PROMOTION_STORAGE_VERSION;
  userId: string;
  dayId: string;
  promotionCode: string;
  amount: typeof RANKING_PROMOTION_AMOUNT;
  eligibleRoundId: string;
  status: "pending" | "granted" | "terminal";
  terminalStatus?: "ended" | "exhausted" | "misconfigured";
  attemptCount: number;
  lastAttemptAtUnixMs: number;
  retryAtUnixMs?: number;
  rewardKey?: string;
  lastErrorCode?: string;
}

export type PromotionRewardBridgeResult =
  | { key: string }
  | { errorCode: string; message?: string }
  | { code: string; message?: string }
  | "ERROR"
  | undefined;

export type PromotionRewardBridge = (input: {
  params: {
    promotionCode: string;
    amount: number;
  };
}) => Promise<PromotionRewardBridgeResult>;

interface RankingPromotionRewardControllerOptions {
  grantReward?: PromotionRewardBridge;
  storage?: Storage;
  now?: () => number;
  retryCooldownMs?: number;
  bridgeTimeoutMs?: number;
  onLateOutcome?: (outcome: RankingPromotionClaimOutcome) => void;
}

const transientErrorCodes = new Set(["4104", "4110"]);
const inFlightClaims = new Map<string, Promise<RankingPromotionClaimOutcome>>();

export function resolveRankingPromotionCode(): string | undefined {
  if (isIosApp) return undefined;
  if (import.meta.env.VITE_RANKING_PROMOTION_ENABLED !== "true") {
    return undefined;
  }
  const code = import.meta.env.VITE_RANKING_PROMOTION_CODE?.trim();
  if (!code) return undefined;

  const authMode = import.meta.env.VITE_AUTH_MODE;
  if (authMode === "toss-qa" && !code.startsWith("TEST_")) return undefined;
  if (authMode === "toss" && code.startsWith("TEST_")) return undefined;
  return code;
}

export function isEligibleRankingPromotionRound(
  result: RoundResultPayload,
): boolean {
  return result.gameMode === "daily" &&
    result.isRankedAttempt === true &&
    result.leaderboardRecorded === true;
}

export class RankingPromotionRewardController {
  private readonly grantReward: PromotionRewardBridge;
  private readonly storage?: Storage;
  private readonly now: () => number;
  private readonly retryCooldownMs: number;
  private readonly bridgeTimeoutMs: number;
  private readonly onLateOutcome?: (outcome: RankingPromotionClaimOutcome) => void;
  private readonly memoryClaims = new Map<string, StoredRankingPromotionClaim>();
  private readonly unsupportedClaims = new Set<string>();

  constructor(options: RankingPromotionRewardControllerOptions = {}) {
    this.grantReward = options.grantReward ??
      (grantPromotionReward as PromotionRewardBridge);
    this.storage = options.storage ?? resolveLocalStorage();
    this.now = options.now ?? Date.now;
    this.retryCooldownMs = options.retryCooldownMs ??
      RANKING_PROMOTION_RETRY_COOLDOWN_MS;
    this.bridgeTimeoutMs = options.bridgeTimeoutMs ??
      RANKING_PROMOTION_BRIDGE_TIMEOUT_MS;
    this.onLateOutcome = options.onLateOutcome;
  }

  claim(
    result: RoundResultPayload,
    context: RankingPromotionContext,
  ): Promise<RankingPromotionClaimOutcome> {
    const normalized = normalizeContext(context);
    if (!normalized) {
      return Promise.resolve({ status: "disabled" });
    }
    if (!isEligibleRankingPromotionRound(result)) {
      return Promise.resolve({ status: "notEligible" });
    }

    const key = storageKey(normalized);
    if (this.unsupportedClaims.has(key)) {
      return Promise.resolve({ status: "unsupported", errorCode: "UNSUPPORTED" });
    }
    const stored = this.readState(normalized);
    if (stored?.status === "granted") {
      return Promise.resolve(toGrantedOutcome(stored, "cache"));
    }
    if (stored?.status === "terminal") {
      return Promise.resolve(toTerminalOutcome(stored));
    }

    const timestamp = this.now();
    const pending = stored ?? {
      version: RANKING_PROMOTION_STORAGE_VERSION,
      userId: normalized.userId,
      dayId: normalized.dayId,
      promotionCode: normalized.promotionCode,
      amount: RANKING_PROMOTION_AMOUNT,
      eligibleRoundId: result.roundId,
      status: "pending",
      attemptCount: 0,
      lastAttemptAtUnixMs: 0,
    } satisfies StoredRankingPromotionClaim;

    if (pending.attemptCount >= RANKING_PROMOTION_MAX_ATTEMPTS) {
      return Promise.resolve(this.writeTerminalFailure(
        pending,
        "misconfigured",
        pending.lastErrorCode ?? "MAX_ATTEMPTS",
      ));
    }
    if (pending.retryAtUnixMs && pending.retryAtUnixMs > timestamp) {
      return Promise.resolve({
        status: pendingOutcomeStatus(pending),
        errorCode: pending.lastErrorCode,
        retryAtUnixMs: pending.retryAtUnixMs,
      });
    }

    return this.runSingleFlight(key, () => this.attemptGrant(pending));
  }

  retryPending(
    context: RankingPromotionContext,
  ): Promise<RankingPromotionClaimOutcome> {
    const normalized = normalizeContext(context);
    if (!normalized) {
      return Promise.resolve({ status: "disabled" });
    }

    const stored = this.readState(normalized);
    if (!stored) {
      return Promise.resolve({ status: "notPending" });
    }
    const key = storageKey(normalized);
    if (this.unsupportedClaims.has(key)) {
      return Promise.resolve({ status: "unsupported", errorCode: "UNSUPPORTED" });
    }
    if (stored.status === "granted") {
      return Promise.resolve(toGrantedOutcome(stored, "cache"));
    }
    if (stored.status === "terminal") {
      return Promise.resolve(toTerminalOutcome(stored));
    }

    if (stored.attemptCount >= RANKING_PROMOTION_MAX_ATTEMPTS) {
      return Promise.resolve(this.writeTerminalFailure(
        stored,
        "misconfigured",
        stored.lastErrorCode ?? "MAX_ATTEMPTS",
      ));
    }
    const timestamp = this.now();
    if (stored.retryAtUnixMs && stored.retryAtUnixMs > timestamp) {
      return Promise.resolve({
        status: pendingOutcomeStatus(stored),
        errorCode: stored.lastErrorCode,
        retryAtUnixMs: stored.retryAtUnixMs,
      });
    }

    return this.runSingleFlight(
      key,
      () => this.attemptGrant(stored),
    );
  }

  readState(
    context: RankingPromotionContext,
  ): StoredRankingPromotionClaim | undefined {
    const normalized = normalizeContext(context);
    if (!normalized) return undefined;

    const key = storageKey(normalized);
    const memory = this.memoryClaims.get(key);
    if (memory && isStoredClaim(memory, normalized)) {
      return memory;
    }

    let raw: string | null = null;
    try {
      raw = this.storage?.getItem(key) ?? null;
    } catch {
      return undefined;
    }
    if (!raw) return undefined;

    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isStoredClaim(parsed, normalized)) {
        this.removeStoredState(key);
        return undefined;
      }
      this.memoryClaims.set(key, parsed);
      return parsed;
    } catch {
      this.removeStoredState(key);
      return undefined;
    }
  }

  private runSingleFlight(
    key: string,
    operation: () => Promise<RankingPromotionClaimOutcome>,
  ): Promise<RankingPromotionClaimOutcome> {
    const existing = inFlightClaims.get(key);
    if (existing) return existing;

    const running = operation().finally(() => {
      if (inFlightClaims.get(key) === running) {
        inFlightClaims.delete(key);
      }
    });
    inFlightClaims.set(key, running);
    return running;
  }

  private async attemptGrant(
    previous: StoredRankingPromotionClaim,
  ): Promise<RankingPromotionClaimOutcome> {
    const timestamp = this.now();
    const pending: StoredRankingPromotionClaim = {
      ...previous,
      status: "pending",
      terminalStatus: undefined,
      attemptCount: previous.attemptCount + 1,
      lastAttemptAtUnixMs: timestamp,
      retryAtUnixMs: undefined,
      lastErrorCode: undefined,
    };
    this.writeState(pending);

    let result: PromotionRewardBridgeResult;
    let bridgeOperation: Promise<PromotionRewardBridgeResult> | undefined;
    try {
      bridgeOperation = this.grantReward({
        params: {
          promotionCode: pending.promotionCode,
          amount: RANKING_PROMOTION_AMOUNT,
        },
      });
      result = await withTimeout(bridgeOperation, this.bridgeTimeoutMs);
    } catch (error) {
      if (error instanceof PromotionRewardTimeoutError && bridgeOperation) {
        void bridgeOperation
          .then(lateResult => this.reconcileLateGrant(pending, lateResult))
          .catch(() => undefined);
      }
      return this.writeRetryableFailure(
        pending,
        error instanceof PromotionRewardTimeoutError
          ? "BRIDGE_TIMEOUT"
          : "BRIDGE_ERROR",
      );
    }

    if (result === undefined) {
      return this.writeUnsupported(pending);
    }
    if (result === "ERROR") {
      return this.writeRetryableFailure(pending, "ERROR");
    }
    if (result === null || typeof result !== "object") {
      return this.writeRetryableFailure(pending, "ERROR");
    }
    if ("key" in result && typeof result.key === "string" && result.key.trim()) {
      const concurrentOutcome = this.resolveConcurrentOutcome(pending);
      if (concurrentOutcome) return concurrentOutcome;
      const granted: StoredRankingPromotionClaim = {
        ...pending,
        status: "granted",
        rewardKey: result.key,
        retryAtUnixMs: undefined,
        lastErrorCode: undefined,
      };
      this.writeState(granted);
      return toGrantedOutcome(granted, "fresh");
    }

    const errorCode = extractErrorCode(result);
    if (errorCode === "4113") {
      const concurrentOutcome = this.resolveConcurrentOutcome(pending);
      if (concurrentOutcome) return concurrentOutcome;
      const granted: StoredRankingPromotionClaim = {
        ...pending,
        status: "granted",
        retryAtUnixMs: undefined,
        lastErrorCode: "4113",
      };
      this.writeState(granted);
      return toGrantedOutcome(granted, "alreadyGranted");
    }
    if (errorCode === "4105") {
      return this.writeTerminalFailure(pending, "ended", errorCode);
    }
    if (errorCode === "4112") {
      return this.writeTerminalFailure(pending, "exhausted", errorCode);
    }
    if (errorCode === "40000" ||
      errorCode === "4100" ||
      errorCode === "4108" ||
      errorCode === "4114" ||
      errorCode === "4116") {
      return this.writeTerminalFailure(pending, "misconfigured", errorCode);
    }
    if (errorCode === "4109") {
      return this.writeTerminalFailure(pending, "ended", errorCode);
    }
    if (errorCode && transientErrorCodes.has(errorCode)) {
      return this.writeRetryableFailure(pending, errorCode);
    }
    return this.writeRetryableFailure(pending, errorCode ?? "ERROR");
  }

  private reconcileLateGrant(
    previous: StoredRankingPromotionClaim,
    result: PromotionRewardBridgeResult,
  ): void {
    const success = parseSuccessfulGrant(result);
    if (!success) return;

    const current = this.readState(previous);
    if (!current ||
      current.status === "granted" ||
      current.eligibleRoundId !== previous.eligibleRoundId) {
      return;
    }

    const granted: StoredRankingPromotionClaim = {
      ...current,
      status: "granted",
      rewardKey: success.rewardKey,
      retryAtUnixMs: undefined,
      lastErrorCode: success.errorCode,
    };
    this.writeState(granted);
    const outcome = toGrantedOutcome(granted, success.source);
    try {
      this.onLateOutcome?.(outcome);
    } catch {
      // Persisted success remains authoritative even if the UI observer is gone.
    }
  }

  private writeRetryableFailure(
    previous: StoredRankingPromotionClaim,
    errorCode: string,
    status: "pending" | "unsupported" | "exhausted" = "pending",
  ): RankingPromotionClaimOutcome {
    const concurrentOutcome = this.resolveConcurrentOutcome(previous);
    if (concurrentOutcome) return concurrentOutcome;
    if (previous.attemptCount >= RANKING_PROMOTION_MAX_ATTEMPTS) {
      return this.writeTerminalFailure(
        previous,
        "misconfigured",
        errorCode,
      );
    }

    const exponent = Math.min(10, Math.max(0, previous.attemptCount - 1));
    const retryDelayMs = Math.min(
      RANKING_PROMOTION_MAX_RETRY_COOLDOWN_MS,
      this.retryCooldownMs * (2 ** exponent),
    );
    const retryAtUnixMs = this.now() + retryDelayMs;
    this.writeState({
      ...previous,
      status: "pending",
      retryAtUnixMs,
      lastErrorCode: errorCode,
    });
    return { status, errorCode, retryAtUnixMs };
  }

  private writeUnsupported(
    previous: StoredRankingPromotionClaim,
  ): RankingPromotionClaimOutcome {
    const concurrentOutcome = this.resolveConcurrentOutcome(previous);
    if (concurrentOutcome) return concurrentOutcome;

    const key = storageKey(previous);
    this.unsupportedClaims.add(key);
    this.writeState({
      ...previous,
      status: "pending",
      retryAtUnixMs: undefined,
      lastErrorCode: "UNSUPPORTED",
    });
    return { status: "unsupported", errorCode: "UNSUPPORTED" };
  }

  private writeTerminalFailure(
    previous: StoredRankingPromotionClaim,
    status: "ended" | "exhausted" | "misconfigured",
    errorCode: string,
  ): RankingPromotionClaimOutcome {
    const concurrentOutcome = this.resolveConcurrentOutcome(previous);
    if (concurrentOutcome) return concurrentOutcome;

    this.writeState({
      ...previous,
      status: "terminal",
      terminalStatus: status,
      retryAtUnixMs: undefined,
      lastErrorCode: errorCode,
    });
    return { status, errorCode };
  }

  private resolveConcurrentOutcome(
    attempt: StoredRankingPromotionClaim,
  ): RankingPromotionClaimOutcome | undefined {
    const current = this.readState(attempt);
    if (!current) return undefined;
    if (current.status === "granted") {
      return toGrantedOutcome(current, "cache");
    }
    if (current.status === "terminal") {
      return toTerminalOutcome(current);
    }
    if (current.attemptCount === attempt.attemptCount) {
      return undefined;
    }
    return {
      status: pendingOutcomeStatus(current),
      errorCode: current.lastErrorCode,
      retryAtUnixMs: current.retryAtUnixMs,
    };
  }

  private writeState(state: StoredRankingPromotionClaim): void {
    const key = storageKey(state);
    this.memoryClaims.set(key, state);
    try {
      this.storage?.setItem(key, JSON.stringify(state));
    } catch {
      // The in-memory copy still protects the active WebView from duplicate calls.
    }
  }

  private removeStoredState(key: string): void {
    this.memoryClaims.delete(key);
    try {
      this.storage?.removeItem(key);
    } catch {
      // Invalid storage is ignored; it must never block the game.
    }
  }
}

function normalizeContext(
  context: RankingPromotionContext,
): RankingPromotionContext | undefined {
  const userId = context.userId.trim();
  const dayId = context.dayId.trim();
  const promotionCode = context.promotionCode.trim();
  if (!userId || !/^\d{8}$/.test(dayId) || !promotionCode) return undefined;
  return { userId, dayId, promotionCode };
}

function storageKey(
  context: Pick<RankingPromotionContext, "userId" | "promotionCode">,
): string {
  return [
    "timing.promotion.ranking.v1",
    encodeURIComponent(context.userId),
    encodeURIComponent(context.promotionCode),
  ].join(":");
}

function isStoredClaim(
  value: unknown,
  context: RankingPromotionContext,
): value is StoredRankingPromotionClaim {
  if (!value || typeof value !== "object") return false;
  const claim = value as Partial<StoredRankingPromotionClaim>;
  if (claim.version !== RANKING_PROMOTION_STORAGE_VERSION ||
    claim.userId !== context.userId ||
    claim.promotionCode !== context.promotionCode ||
    claim.amount !== RANKING_PROMOTION_AMOUNT ||
    !/^\d{8}$/.test(claim.dayId ?? "") ||
    typeof claim.eligibleRoundId !== "string" ||
    !claim.eligibleRoundId.trim() ||
    !Number.isInteger(claim.attemptCount) ||
    (claim.attemptCount ?? -1) < 0 ||
    !Number.isFinite(claim.lastAttemptAtUnixMs) ||
    (claim.lastAttemptAtUnixMs ?? -1) < 0) {
    return false;
  }

  if (claim.status !== "pending" &&
    claim.status !== "granted" &&
    claim.status !== "terminal") {
    return false;
  }
  if (claim.status === "terminal" &&
    claim.terminalStatus !== "ended" &&
    claim.terminalStatus !== "exhausted" &&
    claim.terminalStatus !== "misconfigured") {
    return false;
  }
  if (claim.retryAtUnixMs !== undefined &&
    (!Number.isFinite(claim.retryAtUnixMs) || claim.retryAtUnixMs < 0)) {
    return false;
  }
  if (claim.rewardKey !== undefined && typeof claim.rewardKey !== "string") {
    return false;
  }
  if (claim.lastErrorCode !== undefined && typeof claim.lastErrorCode !== "string") {
    return false;
  }
  return true;
}

function extractErrorCode(
  result: Exclude<PromotionRewardBridgeResult, "ERROR" | undefined>,
): string | undefined {
  if ("errorCode" in result && typeof result.errorCode === "string") {
    return result.errorCode;
  }
  if ("code" in result && typeof result.code === "string") {
    return result.code;
  }
  return undefined;
}

function parseSuccessfulGrant(
  result: PromotionRewardBridgeResult,
): {
  source: "fresh" | "alreadyGranted";
  rewardKey?: string;
  errorCode?: string;
} | undefined {
  if (!result || result === "ERROR" || typeof result !== "object") {
    return undefined;
  }
  if ("key" in result && typeof result.key === "string" && result.key.trim()) {
    return { source: "fresh", rewardKey: result.key };
  }
  const errorCode = extractErrorCode(result);
  return errorCode === "4113"
    ? { source: "alreadyGranted", errorCode }
    : undefined;
}

function toGrantedOutcome(
  state: StoredRankingPromotionClaim,
  source: "fresh" | "alreadyGranted" | "cache",
): RankingPromotionClaimOutcome {
  return {
    status: "granted",
    source,
    rewardKey: state.rewardKey,
    errorCode: state.lastErrorCode,
  };
}

function toTerminalOutcome(
  state: StoredRankingPromotionClaim,
): RankingPromotionClaimOutcome {
  return {
    status: state.terminalStatus ?? "misconfigured",
    errorCode: state.lastErrorCode,
  };
}

function pendingOutcomeStatus(
  state: StoredRankingPromotionClaim,
): "pending" | "unsupported" | "exhausted" {
  if (state.lastErrorCode === "UNSUPPORTED") return "unsupported";
  if (state.lastErrorCode === "4112") return "exhausted";
  return "pending";
}

class PromotionRewardTimeoutError extends Error {
  constructor() {
    super("The promotion reward bridge did not settle in time.");
    this.name = "PromotionRewardTimeoutError";
  }
}

async function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(
          () => reject(new PromotionRewardTimeoutError()),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

function resolveLocalStorage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}
