import { describe, expect, it } from "vitest";
import {
  resolveNewAdShowPolicy,
  resolveResumedAdOpportunityIndex,
  shouldPreloadAdAfterClaimSuccess,
  shouldRetryUnavailableAdAtRewardGate,
} from "../../src/client/src/game/ticketRules";

const eligibleGate = {
  rewardClaimWindowOpen: true,
  remainingTickets: 0,
  adRewardEnabled: true,
  adStatus: "unavailable" as const,
  adBonusTicketsGrantedToday: 0,
  maximumAdBonusTickets: 2,
  rewardPending: false,
};

const eligibleNewShow = {
  rewardPending: false,
  connected: true,
  socketConnected: true,
  rewardDayId: "20260729",
  estimatedServerDayId: "20260729",
  estimatedServerUnixMs: Date.UTC(2026, 6, 29, 14, 56, 59, 999),
};

describe("useTimingGame rewarded-ad reload policy", () => {
  it("keeps a persisted first-opportunity index after the server count advances", () => {
    expect(resolveResumedAdOpportunityIndex(1, 1, 2)).toBe(1);
    expect(resolveResumedAdOpportunityIndex(undefined, 1, 2)).toBe(2);
  });

  it("requests the controller's one bounded reload only at an eligible gate", () => {
    expect(shouldRetryUnavailableAdAtRewardGate(eligibleGate)).toBe(true);
  });

  it("does not reload outside the gate, while pending, or after the cap", () => {
    expect(shouldRetryUnavailableAdAtRewardGate({
      ...eligibleGate,
      remainingTickets: 1,
    })).toBe(false);
    expect(shouldRetryUnavailableAdAtRewardGate({
      ...eligibleGate,
      rewardPending: true,
    })).toBe(false);
    expect(shouldRetryUnavailableAdAtRewardGate({
      ...eligibleGate,
      adBonusTicketsGrantedToday: 2,
    })).toBe(false);
    expect(shouldRetryUnavailableAdAtRewardGate({
      ...eligibleGate,
      adRewardEnabled: false,
    })).toBe(false);
  });

  it("does not reload ready, loading, showing, or unsupported ads", () => {
    for (const adStatus of ["ready", "loading", "showing", "disabled"] as const) {
      expect(shouldRetryUnavailableAdAtRewardGate({
        ...eligibleGate,
        adStatus,
      })).toBe(false);
    }
  });

  it("starts a new ad only with both connection views and a safe server day", () => {
    expect(resolveNewAdShowPolicy(eligibleNewShow)).toEqual({
      canProceed: true,
      shouldRefreshSession: false,
    });

    for (const disconnected of [
      { connected: false },
      { socketConnected: false },
    ]) {
      expect(resolveNewAdShowPolicy({
        ...eligibleNewShow,
        ...disconnected,
      })).toEqual({
        canProceed: false,
        shouldRefreshSession: false,
        blockReason: "connectionNotReady",
      });
    }
  });

  it("blocks and refreshes when the server day changes or midnight is near", () => {
    expect(resolveNewAdShowPolicy({
      ...eligibleNewShow,
      estimatedServerDayId: "20260730",
    })).toEqual({
      canProceed: false,
      shouldRefreshSession: true,
      blockReason: "serverDayChanged",
    });

    expect(resolveNewAdShowPolicy({
      ...eligibleNewShow,
      estimatedServerUnixMs: Date.UTC(2026, 6, 29, 14, 57, 0, 0),
    })).toEqual({
      canProceed: false,
      shouldRefreshSession: true,
      blockReason: "dayBoundaryNear",
    });
  });

  it("resumes a pending claim immediately despite connection and day guards", () => {
    expect(resolveNewAdShowPolicy({
      ...eligibleNewShow,
      rewardPending: true,
      connected: false,
      socketConnected: false,
      estimatedServerDayId: "20260730",
      estimatedServerUnixMs: Number.NaN,
    })).toEqual({
      canProceed: true,
      shouldRefreshSession: false,
    });
  });

  it("preloads again after an idempotent claim while another reward remains", () => {
    expect(shouldPreloadAdAfterClaimSuccess({
      adBonusTicketsGrantedToday: 1,
      maximumAdBonusTickets: 2,
    })).toBe(true);
    expect(shouldPreloadAdAfterClaimSuccess({
      adBonusTicketsGrantedToday: 2,
      maximumAdBonusTickets: 2,
    })).toBe(false);
    expect(shouldPreloadAdAfterClaimSuccess({
      adBonusTicketsGrantedToday: 20,
      maximumAdBonusTickets: 0,
    })).toBe(true);
  });
});
