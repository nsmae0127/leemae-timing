import { describe, expect, it } from "vitest";
import {
  canClaimAdTicketReward,
  canClaimShareTicketReward,
  millisecondsUntilNextKoreanDay,
  RANKING_AD_NEW_SHOW_DAY_BOUNDARY_GUARD_MS,
  RANKING_AD_TICKET_DAILY_LIMIT,
  RANKING_TICKET_TOAST_LABEL,
  resolveAdOpportunityIndex,
  SHARE_TICKET_DAILY_LIMIT,
} from "../../src/client/src/game/ticketRules";

describe("ranking ticket presentation", () => {
  it("uses a stable description instead of repeating the current count", () => {
    expect(RANKING_TICKET_TOAST_LABEL).toBe("데일리 랭킹전 티켓");
    expect(RANKING_TICKET_TOAST_LABEL).not.toContain("보유수량");
  });
});

describe("rewarded-ad Korean day boundary", () => {
  it("uses an inclusive three-minute guard for new ad shows", () => {
    expect(RANKING_AD_NEW_SHOW_DAY_BOUNDARY_GUARD_MS).toBe(180_000);

    const justBeforeGuard = Date.UTC(2026, 6, 29, 14, 56, 59, 999);
    const exactGuardStart = Date.UTC(2026, 6, 29, 14, 57, 0, 0);
    expect(millisecondsUntilNextKoreanDay(justBeforeGuard)).toBe(180_001);
    expect(millisecondsUntilNextKoreanDay(exactGuardStart)).toBe(180_000);
  });

  it("measures from the next midnight after an exact KST midnight", () => {
    const exactMidnight = Date.UTC(2026, 6, 29, 15, 0, 0, 0);
    expect(millisecondsUntilNextKoreanDay(exactMidnight)).toBe(
      24 * 60 * 60 * 1000,
    );
    expect(millisecondsUntilNextKoreanDay(Number.NaN)).toBeNaN();
  });
});

describe("share ticket reward eligibility", () => {
  it("allows up to five rewards only after all tickets are exhausted", () => {
    expect(SHARE_TICKET_DAILY_LIMIT).toBe(5);
    expect(canClaimShareTicketReward({
      rewardEnabled: true,
      remainingTickets: 0,
      shareBonusTicketsGrantedToday: 0,
    })).toBe(true);

    expect(canClaimShareTicketReward({
      rewardEnabled: true,
      remainingTickets: 1,
      shareBonusTicketsGrantedToday: 0,
    })).toBe(false);
  });

  it("allows the fifth reward but blocks claims at the limit and disabled builds", () => {
    expect(canClaimShareTicketReward({
      rewardEnabled: true,
      remainingTickets: 0,
      shareBonusTicketsGrantedToday: 4,
    })).toBe(true);

    expect(canClaimShareTicketReward({
      rewardEnabled: true,
      remainingTickets: 0,
      shareBonusTicketsGrantedToday: 5,
    })).toBe(false);

    expect(canClaimShareTicketReward({
      rewardEnabled: false,
      remainingTickets: 0,
      shareBonusTicketsGrantedToday: 0,
    })).toBe(false);
  });
});

describe("rewarded-ad ticket eligibility", () => {
  it("uses a two-ad compatibility cap for servers without the additive field", () => {
    expect(RANKING_AD_TICKET_DAILY_LIMIT).toBe(2);
  });

  it("allows verified claims only after all tickets are exhausted", () => {
    expect(canClaimAdTicketReward({
      rewardEnabled: true,
      remainingTickets: 0,
      adBonusTicketsGrantedToday: 0,
      maximumAdBonusTickets: 2,
    })).toBe(true);

    expect(canClaimAdTicketReward({
      rewardEnabled: true,
      remainingTickets: 1,
      adBonusTicketsGrantedToday: 0,
      maximumAdBonusTickets: 2,
    })).toBe(false);
  });

  it("blocks the third daily ad reward while retaining legacy unlimited support", () => {
    expect(canClaimAdTicketReward({
      rewardEnabled: false,
      remainingTickets: 0,
      adBonusTicketsGrantedToday: 0,
      maximumAdBonusTickets: 2,
    })).toBe(false);

    expect(canClaimAdTicketReward({
      rewardEnabled: true,
      remainingTickets: 0,
      adBonusTicketsGrantedToday: 1,
      maximumAdBonusTickets: 2,
    })).toBe(true);

    expect(canClaimAdTicketReward({
      rewardEnabled: true,
      remainingTickets: 0,
      adBonusTicketsGrantedToday: 2,
      maximumAdBonusTickets: 2,
    })).toBe(false);

    expect(canClaimAdTicketReward({
      rewardEnabled: true,
      remainingTickets: 0,
      adBonusTicketsGrantedToday: 2,
      maximumAdBonusTickets: 2,
      rewardPending: true,
    })).toBe(true);

    expect(canClaimAdTicketReward({
      rewardEnabled: true,
      remainingTickets: 0,
      adBonusTicketsGrantedToday: 20,
      maximumAdBonusTickets: 0,
    })).toBe(true);
  });

  it("keeps pre-grant and post-grant steps on the same opportunity index", () => {
    expect(resolveAdOpportunityIndex(0, {
      maximumAdBonusTickets: 2,
    })).toBe(1);
    expect(resolveAdOpportunityIndex(1, {
      countIncludesCurrentGrant: true,
    })).toBe(1);
    expect(resolveAdOpportunityIndex(1, {
      maximumAdBonusTickets: 2,
    })).toBe(2);
    expect(resolveAdOpportunityIndex(2, {
      countIncludesCurrentGrant: true,
    })).toBe(2);
    expect(resolveAdOpportunityIndex(2, {
      maximumAdBonusTickets: 2,
      rewardPending: true,
    })).toBe(2);
  });
});
