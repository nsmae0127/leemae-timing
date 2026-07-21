import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  RankingPromotionStartAction,
  shouldShowRankingPromotionInvitation,
} from "../../src/client/src/components/RankingPromotion";

describe("ranking promotion UI", () => {
  it("keeps ranking entry as one fixed primary action without reward details", () => {
    const markup = renderToStaticMarkup(createElement(RankingPromotionStartAction, {
      disabled: false,
      label: "게임 시작하기",
      onStart: vi.fn(),
    }));

    expect(markup).toContain("게임 시작하기");
    expect(markup).toContain("clay-button-blue");
    expect(markup.match(/<button/g)).toHaveLength(1);
    expect(markup).not.toContain("🎁");
    expect(markup).not.toContain("10P");
    expect(markup).not.toContain('role="group"');
    expect(markup).not.toContain('aria-haspopup="dialog"');
    expect(markup).not.toContain("자세히");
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

  it("only invites users while the campaign is available", () => {
    expect(shouldShowRankingPromotionInvitation("available")).toBe(true);
    expect(shouldShowRankingPromotionInvitation("pending")).toBe(false);
    expect(shouldShowRankingPromotionInvitation("granted")).toBe(false);
    expect(shouldShowRankingPromotionInvitation("ended")).toBe(false);
    expect(shouldShowRankingPromotionInvitation("exhausted")).toBe(false);
  });

  it("does not render point-delivery status UI from the game shell", async () => {
    const timingGameSource = await import("node:fs/promises").then(fs =>
      fs.readFile(
        new URL("../../src/client/src/components/TimingGame.tsx", import.meta.url),
        "utf8",
      ),
    );
    const resultViewSource = await import("node:fs/promises").then(fs =>
      fs.readFile(
        new URL("../../src/client/src/components/ResultView.tsx", import.meta.url),
        "utf8",
      ),
    );

    expect(timingGameSource).not.toContain("RankingPromotionResultStatus");
    expect(timingGameSource).not.toContain("showPersistentRankingPromotionStatus");
    expect(resultViewSource).not.toContain("rankingPromotionStatus");
    expect(`${timingGameSource}\n${resultViewSource}`).not.toContain(
      "토스 포인트 지급 상태를 확인해 주세요",
    );
  });
});
