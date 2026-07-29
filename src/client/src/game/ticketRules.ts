import type { RewardedAdStatus } from "../bridge/rewardedAd";

export const SHARE_TICKET_DAILY_LIMIT = 5;
export const RANKING_AD_TICKET_DAILY_LIMIT = 2;
export const RANKING_TICKET_TOAST_LABEL = "데일리 랭킹전 티켓";
export const RANKING_AD_NEW_SHOW_DAY_BOUNDARY_GUARD_MS = 3 * 60 * 1000;

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
const KOREAN_TIME_OFFSET_MS = 9 * 60 * 60 * 1000;

interface TicketRewardEligibility {
  rewardEnabled: boolean;
  remainingTickets: number;
}

interface ShareTicketEligibility extends TicketRewardEligibility {
  shareBonusTicketsGrantedToday: number;
}

interface AdTicketEligibility extends TicketRewardEligibility {
  adBonusTicketsGrantedToday?: number;
  maximumAdBonusTickets?: number;
  rewardPending?: boolean;
}

interface UnavailableAdReloadEligibility {
  rewardClaimWindowOpen: boolean;
  remainingTickets: number;
  adRewardEnabled: boolean;
  adStatus: RewardedAdStatus;
  adBonusTicketsGrantedToday?: number;
  maximumAdBonusTickets?: number;
  rewardPending?: boolean;
}

export type NewAdShowBlockReason =
  | "connectionNotReady"
  | "serverClockUnavailable"
  | "serverDayChanged"
  | "dayBoundaryNear";

interface NewAdShowPolicyInput {
  rewardPending: boolean;
  connected: boolean;
  socketConnected: boolean;
  rewardDayId: string;
  estimatedServerDayId: string;
  estimatedServerUnixMs: number;
  dayBoundaryGuardMs?: number;
}

export interface NewAdShowPolicy {
  canProceed: boolean;
  shouldRefreshSession: boolean;
  blockReason?: NewAdShowBlockReason;
}

interface SuccessfulAdClaimPreloadEligibility {
  adBonusTicketsGrantedToday: number;
  maximumAdBonusTickets: number;
}

export function millisecondsUntilNextKoreanDay(unixMs: number): number {
  if (!Number.isFinite(unixMs)) return Number.NaN;
  const koreanDayElapsedMs = (
    (unixMs + KOREAN_TIME_OFFSET_MS) % MILLISECONDS_PER_DAY +
    MILLISECONDS_PER_DAY
  ) % MILLISECONDS_PER_DAY;
  return MILLISECONDS_PER_DAY - koreanDayElapsedMs;
}

export function resolveNewAdShowPolicy({
  rewardPending,
  connected,
  socketConnected,
  rewardDayId,
  estimatedServerDayId,
  estimatedServerUnixMs,
  dayBoundaryGuardMs = RANKING_AD_NEW_SHOW_DAY_BOUNDARY_GUARD_MS,
}: NewAdShowPolicyInput): NewAdShowPolicy {
  if (rewardPending) {
    return { canProceed: true, shouldRefreshSession: false };
  }

  if (!connected || !socketConnected) {
    return {
      canProceed: false,
      shouldRefreshSession: false,
      blockReason: "connectionNotReady",
    };
  }

  const remainingDayMs = millisecondsUntilNextKoreanDay(
    estimatedServerUnixMs,
  );
  if (!Number.isFinite(remainingDayMs)) {
    return {
      canProceed: false,
      shouldRefreshSession: true,
      blockReason: "serverClockUnavailable",
    };
  }

  if (!rewardDayId || rewardDayId !== estimatedServerDayId) {
    return {
      canProceed: false,
      shouldRefreshSession: true,
      blockReason: "serverDayChanged",
    };
  }

  const normalizedGuardMs = Math.max(0, dayBoundaryGuardMs);
  if (remainingDayMs <= normalizedGuardMs) {
    return {
      canProceed: false,
      shouldRefreshSession: true,
      blockReason: "dayBoundaryNear",
    };
  }

  return { canProceed: true, shouldRefreshSession: false };
}

export function shouldPreloadAdAfterClaimSuccess({
  adBonusTicketsGrantedToday,
  maximumAdBonusTickets,
}: SuccessfulAdClaimPreloadEligibility): boolean {
  const granted = Math.max(0, Math.trunc(adBonusTicketsGrantedToday));
  const maximum = Math.max(0, Math.trunc(maximumAdBonusTickets));
  return maximum <= 0 || granted < maximum;
}

export function resolveAdOpportunityIndex(
  adBonusTicketsGrantedToday: number,
  {
    countIncludesCurrentGrant = false,
    maximumAdBonusTickets = 0,
    rewardPending = false,
  }: {
    countIncludesCurrentGrant?: boolean;
    maximumAdBonusTickets?: number;
    rewardPending?: boolean;
  } = {},
): number {
  const granted = Math.max(0, Math.trunc(adBonusTicketsGrantedToday));
  if (countIncludesCurrentGrant) {
    return Math.max(1, granted);
  }

  const maximum = Math.max(0, Math.trunc(maximumAdBonusTickets));
  if (rewardPending && maximum > 0 && granted >= maximum) {
    return maximum;
  }

  return granted + 1;
}

export function resolveResumedAdOpportunityIndex(
  preservedAdOpportunityIndex: number | undefined,
  adBonusTicketsGrantedToday: number,
  maximumAdBonusTickets: number,
): number {
  if (
    Number.isSafeInteger(preservedAdOpportunityIndex) &&
    (preservedAdOpportunityIndex ?? 0) > 0
  ) {
    return preservedAdOpportunityIndex as number;
  }

  return resolveAdOpportunityIndex(adBonusTicketsGrantedToday, {
    maximumAdBonusTickets,
    rewardPending: true,
  });
}

export function canClaimShareTicketReward({
  rewardEnabled,
  remainingTickets,
  shareBonusTicketsGrantedToday,
}: ShareTicketEligibility): boolean {
  return rewardEnabled &&
    remainingTickets === 0 &&
    shareBonusTicketsGrantedToday < SHARE_TICKET_DAILY_LIMIT;
}

export function canClaimAdTicketReward({
  rewardEnabled,
  remainingTickets,
  adBonusTicketsGrantedToday = 0,
  maximumAdBonusTickets = 0,
  rewardPending = false,
}: AdTicketEligibility): boolean {
  return rewardEnabled &&
    remainingTickets === 0 &&
    (
      rewardPending ||
      maximumAdBonusTickets <= 0 ||
      adBonusTicketsGrantedToday < maximumAdBonusTickets
    );
}

export function shouldRetryUnavailableAdAtRewardGate({
  rewardClaimWindowOpen,
  remainingTickets,
  adRewardEnabled,
  adStatus,
  adBonusTicketsGrantedToday = 0,
  maximumAdBonusTickets = 0,
  rewardPending = false,
}: UnavailableAdReloadEligibility): boolean {
  return rewardClaimWindowOpen &&
    remainingTickets === 0 &&
    adRewardEnabled &&
    adStatus === "unavailable" &&
    !rewardPending &&
    (
      maximumAdBonusTickets <= 0 ||
      adBonusTicketsGrantedToday < maximumAdBonusTickets
    );
}
