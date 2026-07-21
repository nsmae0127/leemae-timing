import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  RankingTicketRewardActions,
  RankingTicketRewardSheet,
} from "../../src/client/src/components/RankingTicketRewardActions";

const baseProps = {
  remainingTickets: 0,
  canClaimShareTicket: true,
  shareTicketClaiming: false,
  shareTicketRewardPending: false,
  shareRewardsRemaining: 3,
  hasExhaustedShareRewardsToday: false,
  onClaimShareTicket: vi.fn(),
  canClaimAdTicket: true,
  adTicketClaiming: false,
  adTicketStatus: "ready" as const,
  adTicketRewardPending: false,
  onClaimAdTicket: vi.fn(),
};

describe("ranking ticket reward action UI", () => {
  it("keeps the ranking screen to one compact ticket picker CTA", () => {
    const markup = renderToStaticMarkup(createElement(
      RankingTicketRewardActions,
      baseProps,
    ));

    expect(markup).toContain("티켓 받기");
    expect(markup).not.toContain("광고 보고 1장 받기");
    expect(markup).not.toContain("친구에게 공유하고 받기");
    expect(markup.match(/<button/g)).toHaveLength(1);
    expect(markup).toContain('aria-haspopup="dialog"');
  });

  it("shows ad and share choices together inside the picker sheet", () => {
    const markup = renderToStaticMarkup(createElement(
      RankingTicketRewardSheet,
      { ...baseProps, onClose: vi.fn() },
    ));

    expect(markup).toContain("랭킹전 티켓 받기");
    expect(markup).toContain("광고 보고 1장 받기");
    expect(markup).toContain("횟수 제한 없음");
    expect(markup).toContain("친구에게 공유하고 받기");
    expect(markup).toContain("오늘 2/5장 받음");
  });

  it("renders an honest exhausted share state while preserving the ad route", () => {
    const markup = renderToStaticMarkup(createElement(
      RankingTicketRewardSheet,
      {
        ...baseProps,
        canClaimShareTicket: false,
        shareRewardsRemaining: 0,
        hasExhaustedShareRewardsToday: true,
        onClose: vi.fn(),
      },
    ));

    expect(markup).toContain("오늘의 공유 보상 완료");
    expect(markup).toContain("오늘 5/5장 받음");
    expect(markup).toContain("광고 보고 1장 받기");
  });
});
