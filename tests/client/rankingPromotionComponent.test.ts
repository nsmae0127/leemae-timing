import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  RankingPromotionStartAction,
  RankingPromotionResultStatus,
  RankingPromotionSheet,
  shouldPersistRankingPromotionStatus,
  shouldShowRankingPromotionInvitation,
} from "../../src/client/src/components/RankingPromotion";

describe("ranking promotion UI", () => {
  it("keeps the fixed benefit inside one compact start action", () => {
    const markup = renderToStaticMarkup(createElement(RankingPromotionStartAction, {
      amount: 10,
      disabled: false,
      isDetailsOpen: false,
      label: "게임 시작하기",
      onOpenDetails: vi.fn(),
      onStart: vi.fn(),
    }));

    expect(markup).toContain("게임 시작하기");
    expect(markup).toContain("🎁");
    expect(markup).toContain("10P");
    expect(markup).not.toContain("기간 중 1회 · 완료 즉시 지급");
    expect(markup).toContain('role="group"');
    expect(markup.match(/<button/g)).toHaveLength(2);
    expect(markup).toContain('aria-haspopup="dialog"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).not.toContain("등 이내");
    expect(markup).not.toContain("점 이상");
  });

  it("keeps the home promotion non-interactive inside the two mode buttons", async () => {
    vi.stubGlobal("__TIMING_APP_VERSION__", "test");
    const { HomeScreen } = await import(
      "../../src/client/src/components/HomeScreen"
    );
    const markup = renderToStaticMarkup(createElement(HomeScreen, {
      rank: 4,
      currentStageNumber: 1,
      rankingPromotionAmount: 10,
      onSelectMode: vi.fn(),
    }));

    expect(markup).toContain("데일리 랭킹전");
    expect(markup).toContain('h-[94px]');
    expect(markup).toContain('min-[380px]:h-[102px]');
    expect(markup).toContain('pointer-events-none absolute -top-2 left-4');
    expect(markup).toContain('-rotate-[12deg]');
    expect(markup).toContain('<span class="sr-only">토스 포인트 10P</span>');
    expect(markup).not.toContain('aria-label="토스 포인트 10P"');
    expect(markup).toContain(">P</span>");
    expect(markup).toContain(">10</span>");
    expect(markup).not.toContain(">+</span>");
    expect(markup).not.toContain('class="min-w-0 pt-8"');
    expect(markup).not.toContain("첫 완료 시");
    expect(markup).not.toContain("🎁");
    expect(markup.match(/<button/g)).toHaveLength(2);
    expect(markup).not.toContain("자세히");
    vi.unstubAllGlobals();
  });

  it("renders the required terms in an accessible detail sheet", () => {
    const markup = renderToStaticMarkup(createElement(RankingPromotionSheet, {
      amount: 10,
      onClose: vi.fn(),
    }));

    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('aria-modal="true"');
    expect(markup).toContain("유효한 일일 랭킹전 완료");
    expect(markup).toContain("토스 포인트 10P");
    expect(markup).toContain("서버 검증 완료 즉시");
    expect(markup).toContain("프로모션 기간 중 계정당 1회");
    expect(markup).toContain("점수·순위·승패는 지급 조건에 영향을 주지 않아요");
    expect(markup).toContain("비정상·중복 참여 또는 서버 검증에 실패한 기록은 지급되지 않습니다");
    expect(markup).toContain("본 프로모션은 사전 고지 없이 중단될 수 있습니다");
    expect(markup.match(/<button/g)).toHaveLength(2);
    expect(markup).toContain('aria-hidden="true" class="absolute inset-0 cursor-default"');
  });

  it("only invites users while the campaign is available", () => {
    expect(shouldShowRankingPromotionInvitation("available")).toBe(true);
    expect(shouldShowRankingPromotionInvitation("pending")).toBe(false);
    expect(shouldShowRankingPromotionInvitation("granted")).toBe(false);
    expect(shouldShowRankingPromotionInvitation("ended")).toBe(false);
    expect(shouldShowRankingPromotionInvitation("exhausted")).toBe(false);
  });

  it("persists unresolved states but never a completed grant", () => {
    expect(shouldPersistRankingPromotionStatus("pending")).toBe(true);
    expect(shouldPersistRankingPromotionStatus("unsupported")).toBe(true);
    expect(shouldPersistRankingPromotionStatus("misconfigured")).toBe(true);
    expect(shouldPersistRankingPromotionStatus("granted")).toBe(false);
    expect(shouldPersistRankingPromotionStatus("available")).toBe(false);
  });

  it("renders a fresh grant separately from an already completed campaign", () => {
    const freshMarkup = renderToStaticMarkup(createElement(
      RankingPromotionResultStatus,
      {
        amount: 10,
        status: "granted",
        outcome: { status: "granted", source: "fresh" },
        onRetry: vi.fn(),
      },
    ));
    const cachedMarkup = renderToStaticMarkup(createElement(
      RankingPromotionResultStatus,
      {
        amount: 10,
        status: "granted",
        outcome: { status: "granted", source: "alreadyGranted" },
        onRetry: vi.fn(),
      },
    ));

    expect(freshMarkup).toContain("토스 포인트 10P 지급 완료");
    expect(cachedMarkup).toContain("이미 지급된 프로모션이에요");
    expect(cachedMarkup).toContain("계정당 1회 지급돼요");

    const restoredMarkup = renderToStaticMarkup(createElement(
      RankingPromotionResultStatus,
      {
        amount: 10,
        status: "granted",
        outcome: { status: "granted", source: "cache" },
        onRetry: vi.fn(),
      },
    ));
    expect(restoredMarkup).toBe("");

  });

  it("offers a retry only after a retryable pending failure", () => {
    const waitingMarkup = renderToStaticMarkup(createElement(
      RankingPromotionResultStatus,
      {
        amount: 10,
        status: "pending",
        outcome: { status: "pending" },
        onRetry: vi.fn(),
      },
    ));
    const retryMarkup = renderToStaticMarkup(createElement(
      RankingPromotionResultStatus,
      {
        amount: 10,
        status: "pending",
        outcome: { status: "pending", errorCode: "BRIDGE_TIMEOUT" },
        onRetry: vi.fn(),
      },
    ));

    expect(waitingMarkup).toContain("토스 포인트 지급 확인 중");
    expect(waitingMarkup).not.toContain("다시 확인");
    expect(retryMarkup).toContain("토스 포인트 지급 상태를 확인해 주세요");
    expect(retryMarkup).toContain("다시 확인");
  });

  it("keeps unavailable states concise and non-blocking", () => {
    const unsupportedMarkup = renderToStaticMarkup(createElement(
      RankingPromotionResultStatus,
      {
        amount: 10,
        status: "unsupported",
        outcome: { status: "unsupported" },
        onRetry: vi.fn(),
      },
    ));
    const exhaustedMarkup = renderToStaticMarkup(createElement(
      RankingPromotionResultStatus,
      {
        amount: 10,
        status: "exhausted",
        outcome: { status: "exhausted" },
        onRetry: vi.fn(),
      },
    ));

    expect(unsupportedMarkup).toContain("토스 앱 업데이트가 필요해요");
    expect(exhaustedMarkup).toContain("프로모션 예산이 소진됐어요");
    expect(exhaustedMarkup).not.toContain("다시 확인");
  });
});
