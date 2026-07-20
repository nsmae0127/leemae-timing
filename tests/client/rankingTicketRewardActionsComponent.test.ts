import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RankingTicketRewardActions } from "../../src/client/src/components/RankingTicketRewardActions";

const baseProps = {
  remainingTickets: 0,
  canClaimShareTicket: true,
  shareTicketClaiming: false,
  shareTicketRewardPending: false,
  shareRewardsRemaining: 2,
  hasExhaustedShareRewardsToday: false,
  onClaimShareTicket: vi.fn(),
  canClaimAdTicket: true,
  adTicketClaiming: false,
  adTicketStatus: "ready" as const,
  adTicketRewardPending: false,
  hasClaimedAdTicketToday: false,
  onClaimAdTicket: vi.fn(),
};

describe("ranking ticket reward action UI", () => {
  it("renders only the ad CTA while a fresh ad reward is available", () => {
    const markup = renderToStaticMarkup(createElement(
      RankingTicketRewardActions,
      baseProps,
    ));

    expect(markup).toContain("광고 보고 티켓 받기");
    expect(markup).not.toContain("공유하고 티켓 받기");
    expect(markup.match(/<button/g)).toHaveLength(1);
  });

  it("falls back to one share CTA and states today's remaining reward count", () => {
    const markup = renderToStaticMarkup(createElement(
      RankingTicketRewardActions,
      {
        ...baseProps,
        canClaimAdTicket: false,
        shareRewardsRemaining: 2,
      },
    ));

    expect(markup).toContain("공유하고 티켓 받기");
    expect(markup).toContain("남은 2장");
    expect(markup).toContain("친구 한 명당 랭킹전 티켓 1장 받기");
    expect(markup).not.toContain("광고 보고 티켓 받기");
    expect(markup.match(/<button/g)).toHaveLength(1);
  });

  it("prioritizes a persisted share reward claim over a fresh ad", () => {
    const markup = renderToStaticMarkup(createElement(
      RankingTicketRewardActions,
      {
        ...baseProps,
        shareTicketRewardPending: true,
        shareRewardsRemaining: 1,
      },
    ));

    expect(markup).toContain("공유 보상 티켓 받기");
    expect(markup).toContain("남은 1장");
    expect(markup).not.toContain("광고 보고 티켓 받기");
    expect(markup.match(/<button/g)).toHaveLength(1);
  });
});
