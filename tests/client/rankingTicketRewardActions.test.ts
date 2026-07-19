import { describe, expect, it } from "vitest";
import { resolveRankingTicketRewardActions } from "../../src/client/src/game/rankingTicketRewardActions";

describe("ranking ticket reward actions", () => {
  it("keeps reward actions hidden while a retry ticket remains", () => {
    expect(resolveRankingTicketRewardActions({
      remainingTickets: 1,
      canClaimShareTicket: true,
      canClaimAdTicket: true,
    })).toEqual({
      visible: false,
      showShare: false,
      showAd: false,
      showExhausted: false,
    });
  });

  it("shows share immediately after the final ticket is consumed", () => {
    expect(resolveRankingTicketRewardActions({
      remainingTickets: 0,
      canClaimShareTicket: true,
      canClaimAdTicket: false,
    })).toMatchObject({
      visible: true,
      showShare: true,
      showAd: false,
      showExhausted: false,
    });
  });

  it("keeps share primary and also exposes the ad reward when both are available", () => {
    expect(resolveRankingTicketRewardActions({
      remainingTickets: 0,
      canClaimShareTicket: true,
      canClaimAdTicket: true,
    })).toMatchObject({
      showShare: true,
      showAd: true,
      showExhausted: false,
    });
  });

  it("shows only the ad after the share reward has already been claimed", () => {
    expect(resolveRankingTicketRewardActions({
      remainingTickets: 0,
      canClaimShareTicket: false,
      canClaimAdTicket: true,
    })).toMatchObject({
      showShare: false,
      showAd: true,
      showExhausted: false,
    });
  });

  it("shows an exhausted state when no reward route remains", () => {
    expect(resolveRankingTicketRewardActions({
      remainingTickets: 0,
      canClaimShareTicket: false,
      canClaimAdTicket: false,
    })).toMatchObject({
      visible: true,
      showShare: false,
      showAd: false,
      showExhausted: true,
    });
  });
});
