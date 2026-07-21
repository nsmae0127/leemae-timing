import { describe, expect, it } from "vitest";
import {
  isRankingTicketRewardWindowOpen,
  resolveRankingTicketRewardActions,
} from "../../src/client/src/game/rankingTicketRewardActions";

describe("ranking ticket reward window", () => {
  it.each(["STARTING", "PLAYING", "CALCULATING"] as const)(
    "stays closed during the active round state %s",
    gameState => {
      expect(isRankingTicketRewardWindowOpen({
        gameMode: "ranking",
        gameState,
      })).toBe(false);
    },
  );

  it("stays closed when a pending start exists before React has rendered", () => {
    expect(isRankingTicketRewardWindowOpen({
      gameMode: "ranking",
      gameState: "RESULT",
      hasPendingStart: true,
    })).toBe(false);
  });

  it("opens only on a stable ready or completed result screen", () => {
    expect(isRankingTicketRewardWindowOpen({
      gameMode: "ranking",
      gameState: "READY",
    })).toBe(true);
    expect(isRankingTicketRewardWindowOpen({
      gameMode: "ranking",
      gameState: "RESULT",
    })).toBe(true);
    expect(isRankingTicketRewardWindowOpen({
      gameMode: "ranking",
      gameState: "RESULT",
      hasActiveRound: true,
    })).toBe(false);
  });

  it("stays closed outside ranking mode and during any scheduled start", () => {
    expect(isRankingTicketRewardWindowOpen({
      gameMode: "story",
      gameState: "READY",
    })).toBe(false);
    expect(isRankingTicketRewardWindowOpen({
      gameMode: "ranking",
      gameState: "RESULT",
      hasScheduledStart: true,
    })).toBe(false);
  });
});

describe("ranking ticket reward actions", () => {
  it("keeps reward actions hidden while a retry ticket remains", () => {
    expect(resolveRankingTicketRewardActions({
      remainingTickets: 1,
      canClaimShareTicket: true,
      canClaimAdTicket: true,
      shareTicketRewardPending: false,
    })).toEqual({
      visible: false,
      shareAvailable: false,
      adAvailable: false,
      hasAvailableReward: false,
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
      shareAvailable: true,
      adAvailable: false,
      hasAvailableReward: true,
    });
  });

  it("keeps both reward choices available in the picker", () => {
    expect(resolveRankingTicketRewardActions({
      remainingTickets: 0,
      canClaimShareTicket: true,
      canClaimAdTicket: true,
      shareTicketRewardPending: false,
    })).toMatchObject({
      shareAvailable: true,
      adAvailable: true,
      hasAvailableReward: true,
    });
  });

  it("keeps a persisted verified share claim recoverable next to the ad", () => {
    expect(resolveRankingTicketRewardActions({
      remainingTickets: 0,
      canClaimShareTicket: true,
      canClaimAdTicket: true,
      shareTicketRewardPending: true,
    })).toMatchObject({
      shareAvailable: true,
      adAvailable: true,
      hasAvailableReward: true,
    });
  });

  it("shows only the ad when no share reward remains", () => {
    expect(resolveRankingTicketRewardActions({
      remainingTickets: 0,
      canClaimShareTicket: false,
      canClaimAdTicket: true,
      shareTicketRewardPending: false,
    })).toMatchObject({
      shareAvailable: false,
      adAvailable: true,
      hasAvailableReward: true,
    });
  });

  it("reports when neither picker route is currently available", () => {
    expect(resolveRankingTicketRewardActions({
      remainingTickets: 0,
      canClaimShareTicket: false,
      canClaimAdTicket: false,
      shareTicketRewardPending: false,
    })).toMatchObject({
      visible: true,
      shareAvailable: false,
      adAvailable: false,
      hasAvailableReward: false,
    });
  });
});
