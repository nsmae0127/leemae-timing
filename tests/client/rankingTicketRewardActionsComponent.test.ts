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
  adBonusTicketsGrantedToday: 0,
  maximumAdBonusTickets: 2,
  onClaimAdTicket: vi.fn(),
  onAlternativeRewardsOpen: vi.fn(),
};

describe("ranking ticket reward action UI", () => {
  it("puts the rewarded ad on the ranking screen as the direct primary CTA", () => {
    const markup = renderToStaticMarkup(createElement(
      RankingTicketRewardActions,
      baseProps,
    ));

    expect(markup).toContain("광고 보고 한 번 더 도전");
    expect(markup).toContain("시청 완료 시 티켓 1장 · 오늘 0/2장");
    expect(markup).toContain("다른 방법으로 티켓 받기");
    expect(markup).not.toContain("친구에게 공유하고 받기");
    expect(markup.match(/<button/g)).toHaveLength(2);
    expect(markup).not.toContain('aria-haspopup="dialog" class="clay-button-blue');
  });

  it("shows an honest disabled loading state while the ad is prepared", () => {
    const markup = renderToStaticMarkup(createElement(
      RankingTicketRewardActions,
      { ...baseProps, adTicketStatus: "loading" },
    ));

    expect(markup).toContain("광고 불러오는 중…");
    expect(markup).toContain("광고를 준비하고 있어요");
    expect(markup).toContain("disabled");
    expect(markup).toContain("다른 방법으로 티켓 받기");
  });

  it("falls back to the alternative reward CTA after the daily ad cap", () => {
    const markup = renderToStaticMarkup(createElement(
      RankingTicketRewardActions,
      {
        ...baseProps,
        canClaimAdTicket: false,
        adTicketStatus: "disabled",
        adBonusTicketsGrantedToday: 2,
      },
    ));

    expect(markup).toContain("광고 대신 공유 보상으로 티켓을 받을 수 있어요.");
    expect(markup).toContain("오늘 광고 보상 2/2장 · 내일 다시 가능");
    expect(markup).toContain("다른 방법으로 티켓 받기");
    expect(markup.match(/<button/g)).toHaveLength(1);
    expect(markup).toContain('aria-haspopup="dialog"');
  });

  it("prioritizes pending ticket recovery over the daily-cap message", () => {
    const markup = renderToStaticMarkup(createElement(
      RankingTicketRewardActions,
      {
        ...baseProps,
        adTicketStatus: "disabled",
        adTicketRewardPending: true,
        adBonusTicketsGrantedToday: 2,
      },
    ));

    expect(markup).toContain("광고 보상 티켓 받기");
    expect(markup).toContain("완료한 광고의 티켓 지급을 다시 확인할 수 있어요");
    expect(markup).not.toContain("내일 다시 가능");
    expect(markup).not.toMatch(/<button[^>]*\sdisabled(?:=|>)/);
  });

  it("does not describe a temporary ad outage as an exhausted daily reward", () => {
    const markup = renderToStaticMarkup(createElement(
      RankingTicketRewardActions,
      {
        ...baseProps,
        canClaimAdTicket: false,
        canClaimShareTicket: false,
        adTicketStatus: "unavailable",
      },
    ));

    expect(markup).toContain("지금은 티켓을 받을 수 없어요");
    expect(markup).toContain("지금은 광고를 이용할 수 없어요");
    expect(markup).not.toContain("오늘 받을 수 있는 티켓을 모두 받았어요");
  });

  it("keeps only the independent share reward in the alternative sheet", () => {
    const markup = renderToStaticMarkup(createElement(
      RankingTicketRewardSheet,
      { ...baseProps, onClose: vi.fn() },
    ));

    expect(markup).toContain("다른 방법으로 티켓 받기");
    expect(markup).toContain("공유 보상은 광고 티켓과 별도로 운영돼요.");
    expect(markup).not.toContain("광고 보고 한 번 더 도전");
    expect(markup).not.toContain("횟수 제한 없음");
    expect(markup).toContain("친구에게 공유하기");
    expect(markup).toContain("오늘 2/5장 받음");
  });

  it("renders an honest exhausted share state without implying an ad route", () => {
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
    expect(markup).not.toContain("광고 보고 한 번 더 도전");
  });
});
