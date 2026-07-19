import { describe, expect, it } from "vitest";
import {
  canClaimShareTicketReward,
  SHARE_TICKET_DAILY_LIMIT,
} from "../../src/client/src/game/ticketRules";

describe("share ticket reward eligibility", () => {
  it("allows one claim only after all tickets are exhausted", () => {
    expect(SHARE_TICKET_DAILY_LIMIT).toBe(1);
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

  it("blocks a second claim and disabled builds", () => {
    expect(canClaimShareTicketReward({
      rewardEnabled: true,
      remainingTickets: 0,
      shareBonusTicketsGrantedToday: 1,
    })).toBe(false);

    expect(canClaimShareTicketReward({
      rewardEnabled: false,
      remainingTickets: 0,
      shareBonusTicketsGrantedToday: 0,
    })).toBe(false);
  });
});
