import { describe, expect, it } from "vitest";
import { resolveRankingTicketRewardActions } from "../../src/client/src/game/rankingTicketRewardActions";

describe("ranking ticket reward actions", () => {
  it("keeps reward actions hidden while a retry ticket remains", () => {
    expect(resolveRankingTicketRewardActions({
      remainingTickets: 1,
      canClaimShareTicket: true,
      canClaimAdTicket: true,
      shareTicketRewardPending: false,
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
      shareTicketRewardPending: false,
    })).toMatchObject({
      visible: true,
      showShare: true,
      showAd: false,
      showExhausted: false,
    });
  });

  it("shows only the ad when both fresh reward routes are available", () => {
    expect(resolveRankingTicketRewardActions({
      remainingTickets: 0,
      canClaimShareTicket: true,
      canClaimAdTicket: true,
      shareTicketRewardPending: false,
    })).toMatchObject({
      showShare: false,
      showAd: true,
      showExhausted: false,
    });
  });

  it("prioritizes a persisted verified share claim over a fresh ad", () => {
    expect(resolveRankingTicketRewardActions({
      remainingTickets: 0,
      canClaimShareTicket: true,
      canClaimAdTicket: true,
      shareTicketRewardPending: true,
    })).toMatchObject({
      showShare: true,
      showAd: false,
      showExhausted: false,
    });
  });

  it("shows only the ad when no share reward remains", () => {
    expect(resolveRankingTicketRewardActions({
      remainingTickets: 0,
      canClaimShareTicket: false,
      canClaimAdTicket: true,
      shareTicketRewardPending: false,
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
      shareTicketRewardPending: false,
    })).toMatchObject({
      visible: true,
      showShare: false,
      showAd: false,
      showExhausted: true,
    });
  });
});
