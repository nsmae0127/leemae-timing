import { isCanonicalAdGroupId, type StoryInterstitialAdPolicyPayload } from "../protocol";

const storageKeyPrefix = "timing.storyInterstitial.v1";
const storageRecordVersion = 1;
const maximumStoredRoundIdLength = 128;

export interface StoryInterstitialContext {
  userId: string;
  dayId: string;
}

export interface StoryInterstitialState {
  successfulClearCount: number;
  impressionsToday: number;
  lastImpressionClearCount: number;
  lastImpressionAtUnixMs?: number;
  lastRewardedImpressionAtUnixMs?: number;
  lastCountedRoundId?: string;
}

export type StoryInterstitialOpportunityReason =
  | "eligible"
  | "disabled"
  | "storage_unavailable"
  | "below_threshold"
  | "daily_cap"
  | "cooldown"
  | "rewarded_quiet_period"
  | "content_excluded";

export interface StoryInterstitialOpportunity {
  eligible: boolean;
  reason: StoryInterstitialOpportunityReason;
  successfulClearCount: number;
  clearsSinceImpression: number;
  impressionsToday: number;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface StoryInterstitialPolicyOperationOptions {
  nowUnixMs?: number;
  storage?: StorageLike;
}

export interface ResolveStoryInterstitialOpportunityOptions
  extends StoryInterstitialPolicyOperationOptions {
  contentEligible: boolean;
}

export interface StoryInterstitialContentInput {
  stageId?: number | null;
  newAchievements?: readonly unknown[] | null;
  starMilestoneTicketGranted?: boolean | null;
}

export function isStoryInterstitialContentEligible(
  input: StoryInterstitialContentInput,
): boolean {
  const stageId = input.stageId;
  return (
    Number.isSafeInteger(stageId) &&
    (stageId as number) > 103 &&
    (stageId as number) % 5 !== 0 &&
    (input.newAchievements?.length ?? 0) === 0 &&
    input.starMilestoneTicketGranted !== true
  );
}

export function recordStorySuccessfulClear(
  context: StoryInterstitialContext,
  roundId: string,
  options: StoryInterstitialPolicyOperationOptions = {},
): StoryInterstitialState | undefined {
  if (!isValidContext(context) || !isValidRoundId(roundId)) return undefined;
  const storage = resolveStorage(options.storage);
  if (!storage) return undefined;
  const state = readState(storage, context);
  if (state.lastCountedRoundId === roundId) return state;

  const nextState: StoryInterstitialState = {
    ...state,
    successfulClearCount: state.successfulClearCount + 1,
    lastCountedRoundId: roundId,
  };
  return writeState(storage, context, nextState) ? nextState : undefined;
}

export function resolveStoryInterstitialOpportunity(
  context: StoryInterstitialContext,
  policy: StoryInterstitialAdPolicyPayload | null | undefined,
  options: ResolveStoryInterstitialOpportunityOptions,
): StoryInterstitialOpportunity {
  if (!isValidContext(context) || !isValidPolicy(policy)) {
    return emptyOpportunity("disabled");
  }
  const storage = resolveStorage(options.storage);
  if (!storage) return emptyOpportunity("storage_unavailable");
  const state = readState(storage, context);
  const clearsSinceImpression = Math.max(
    0,
    state.successfulClearCount - state.lastImpressionClearCount,
  );
  const opportunity = (
    reason: StoryInterstitialOpportunityReason,
  ): StoryInterstitialOpportunity => ({
    eligible: reason === "eligible",
    reason,
    successfulClearCount: state.successfulClearCount,
    clearsSinceImpression,
    impressionsToday: state.impressionsToday,
  });

  if (state.impressionsToday >= policy.maximumImpressionsPerDay) {
    return opportunity("daily_cap");
  }

  const requiredClearCount =
    state.impressionsToday === 0
      ? policy.firstEligibleTransition
      : policy.transitionInterval;
  if (clearsSinceImpression < requiredClearCount) {
    return opportunity("below_threshold");
  }
  if (!options.contentEligible) return opportunity("content_excluded");

  const nowUnixMs = normalizeNow(options.nowUnixMs);
  if (
    state.lastImpressionAtUnixMs !== undefined &&
    nowUnixMs - state.lastImpressionAtUnixMs <
      policy.minimumIntervalSeconds * 1_000
  ) {
    return opportunity("cooldown");
  }
  if (
    state.lastRewardedImpressionAtUnixMs !== undefined &&
    nowUnixMs - state.lastRewardedImpressionAtUnixMs <
      policy.rewardedAdSuppressionSeconds * 1_000
  ) {
    return opportunity("rewarded_quiet_period");
  }

  return opportunity("eligible");
}

export function recordStoryInterstitialImpression(
  context: StoryInterstitialContext,
  options: StoryInterstitialPolicyOperationOptions = {},
): StoryInterstitialState | undefined {
  if (!isValidContext(context)) return undefined;
  const storage = resolveStorage(options.storage);
  if (!storage) return undefined;
  const state = readState(storage, context);
  const nextState: StoryInterstitialState = {
    ...state,
    impressionsToday: state.impressionsToday + 1,
    lastImpressionClearCount: state.successfulClearCount,
    lastImpressionAtUnixMs: normalizeNow(options.nowUnixMs),
  };
  return writeState(storage, context, nextState) ? nextState : undefined;
}

export function recordRewardedAdImpression(
  context: StoryInterstitialContext,
  options: StoryInterstitialPolicyOperationOptions = {},
): StoryInterstitialState | undefined {
  if (!isValidContext(context)) return undefined;
  const storage = resolveStorage(options.storage);
  if (!storage) return undefined;
  const state = readState(storage, context);
  const nextState: StoryInterstitialState = {
    ...state,
    lastRewardedImpressionAtUnixMs: normalizeNow(options.nowUnixMs),
  };
  return writeState(storage, context, nextState) ? nextState : undefined;
}

export function readStoryInterstitialState(
  context: StoryInterstitialContext,
  storage?: StorageLike,
): StoryInterstitialState | undefined {
  if (!isValidContext(context)) return undefined;
  const resolvedStorage = resolveStorage(storage);
  return resolvedStorage ? readState(resolvedStorage, context) : undefined;
}

function emptyOpportunity(
  reason: StoryInterstitialOpportunityReason,
): StoryInterstitialOpportunity {
  return {
    eligible: false,
    reason,
    successfulClearCount: 0,
    clearsSinceImpression: 0,
    impressionsToday: 0,
  };
}

function isValidContext(context: StoryInterstitialContext): boolean {
  return (
    context.userId.trim().length > 0 &&
    context.userId.length <= 128 &&
    /^\d{8}$/.test(context.dayId)
  );
}

function isValidRoundId(roundId: string): boolean {
  return (
    roundId.trim().length > 0 &&
    roundId.length <= maximumStoredRoundIdLength
  );
}

function isValidPolicy(
  policy: StoryInterstitialAdPolicyPayload | null | undefined,
): policy is StoryInterstitialAdPolicyPayload {
  return Boolean(
    policy?.enabled === true &&
      isCanonicalAdGroupId(policy.adGroupId) &&
      Number.isSafeInteger(policy.firstEligibleTransition) &&
      policy.firstEligibleTransition > 0 &&
      Number.isSafeInteger(policy.transitionInterval) &&
      policy.transitionInterval > 0 &&
      Number.isSafeInteger(policy.maximumImpressionsPerDay) &&
      policy.maximumImpressionsPerDay > 0 &&
      Number.isSafeInteger(policy.minimumIntervalSeconds) &&
      policy.minimumIntervalSeconds >= 0 &&
      Number.isSafeInteger(policy.rewardedAdSuppressionSeconds) &&
      policy.rewardedAdSuppressionSeconds >= 0,
  );
}

function readState(
  storage: StorageLike,
  context: StoryInterstitialContext,
): StoryInterstitialState {
  const state = readStoredState(storage, context);
  const previousDay = new Date(Date.UTC(
    Number(context.dayId.slice(0, 4)),
    Number(context.dayId.slice(4, 6)) - 1,
    Number(context.dayId.slice(6, 8)) - 1,
  )).toISOString().slice(0, 10).replaceAll("-", "");
  const previous = readStoredState(storage, { ...context, dayId: previousDay });
  // A new server day resets counts, not the quiet period after a recent ad.
  return {
    ...state,
    lastImpressionAtUnixMs: state.lastImpressionAtUnixMs ?? previous.lastImpressionAtUnixMs,
    lastRewardedImpressionAtUnixMs: state.lastRewardedImpressionAtUnixMs ?? previous.lastRewardedImpressionAtUnixMs,
  };
}

function readStoredState(
  storage: StorageLike,
  context: StoryInterstitialContext,
): StoryInterstitialState {
  let serialized: string | null;
  try {
    serialized = storage.getItem(resolveStorageKey(context));
  } catch {
    return createEmptyState();
  }
  if (!serialized) return createEmptyState();

  try {
    const parsed = JSON.parse(serialized) as unknown;
    if (!isStoredState(parsed)) {
      safelyRemove(storage, resolveStorageKey(context));
      return createEmptyState();
    }
    return {
      successfulClearCount: parsed.successfulClearCount,
      impressionsToday: parsed.impressionsToday,
      lastImpressionClearCount: parsed.lastImpressionClearCount,
      lastImpressionAtUnixMs: normalizeOptionalUnixMs(
        parsed.lastImpressionAtUnixMs,
      ),
      lastRewardedImpressionAtUnixMs: normalizeOptionalUnixMs(
        parsed.lastRewardedImpressionAtUnixMs,
      ),
      lastCountedRoundId:
        typeof parsed.lastCountedRoundId === "string"
          ? parsed.lastCountedRoundId
          : undefined,
    };
  } catch {
    safelyRemove(storage, resolveStorageKey(context));
    return createEmptyState();
  }
}

function writeState(
  storage: StorageLike,
  context: StoryInterstitialContext,
  state: StoryInterstitialState,
): boolean {
  try {
    storage.setItem(
      resolveStorageKey(context),
      JSON.stringify({
        version: storageRecordVersion,
        ...state,
      }),
    );
    return true;
  } catch {
    return false;
  }
}

function isStoredState(value: unknown): value is {
  version: number;
  successfulClearCount: number;
  impressionsToday: number;
  lastImpressionClearCount: number;
  lastImpressionAtUnixMs?: unknown;
  lastRewardedImpressionAtUnixMs?: unknown;
  lastCountedRoundId?: unknown;
} {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.version === storageRecordVersion &&
    isNonNegativeInteger(record.successfulClearCount) &&
    isNonNegativeInteger(record.impressionsToday) &&
    isNonNegativeInteger(record.lastImpressionClearCount) &&
    record.lastImpressionClearCount <= record.successfulClearCount &&
    isOptionalUnixMs(record.lastImpressionAtUnixMs) &&
    isOptionalUnixMs(record.lastRewardedImpressionAtUnixMs) &&
    (record.lastCountedRoundId === undefined ||
      (typeof record.lastCountedRoundId === "string" &&
        isValidRoundId(record.lastCountedRoundId)))
  );
}

function createEmptyState(): StoryInterstitialState {
  return {
    successfulClearCount: 0,
    impressionsToday: 0,
    lastImpressionClearCount: 0,
  };
}

function isNonNegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isOptionalUnixMs(value: unknown): boolean {
  return value === undefined || isNonNegativeInteger(value);
}

function normalizeOptionalUnixMs(value: unknown): number | undefined {
  return isNonNegativeInteger(value) ? value : undefined;
}

function normalizeNow(value: number | undefined): number {
  return Number.isSafeInteger(value) && (value ?? -1) >= 0
    ? (value as number)
    : Date.now();
}

function resolveStorage(storage?: StorageLike): StorageLike | undefined {
  if (storage) return storage;
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function resolveStorageKey(context: StoryInterstitialContext): string {
  return `${storageKeyPrefix}.${encodeURIComponent(context.userId)}.${context.dayId}`;
}

function safelyRemove(storage: StorageLike, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Corrupt storage is ignored when the WebView denies mutation.
  }
}
