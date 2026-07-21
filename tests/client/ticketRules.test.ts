import { describe, expect, it } from "vitest";
import {
  AD_TICKET_DAILY_LIMIT,
  canClaimAdTicketReward,
  canClaimShareTicketReward,
  RANKING_TICKET_TOAST_LABEL,
  SHARE_TICKET_DAILY_LIMIT,
} from "../../src/client/src/game/ticketRules";

describe("ranking ticket presentation", () => {
  it("uses a stable description instead of repeating the current count", () => {
    expect(RANKING_TICKET_TOAST_LABEL).toBe("데일리 랭킹전 티켓");
    expect(RANKING_TICKET_TOAST_LABEL).not.toContain("보유수량");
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
  it("allows one independently limited claim only at zero tickets", () => {
    expect(AD_TICKET_DAILY_LIMIT).toBe(1);
    expect(canClaimAdTicketReward({
      rewardEnabled: true,
      remainingTickets: 0,
      adBonusTicketsGrantedToday: 0,
    })).toBe(true);

    expect(canClaimAdTicketReward({
      rewardEnabled: true,
      remainingTickets: 1,
      adBonusTicketsGrantedToday: 0,
    })).toBe(false);
  });

  it("blocks disabled rewards and a second ad claim", () => {
    expect(canClaimAdTicketReward({
      rewardEnabled: false,
      remainingTickets: 0,
      adBonusTicketsGrantedToday: 0,
    })).toBe(false);

    expect(canClaimAdTicketReward({
      rewardEnabled: true,
      remainingTickets: 0,
      adBonusTicketsGrantedToday: 1,
    })).toBe(false);
  });
});
