import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NextDailyChallengePreview } from "../../src/client/src/components/NextDailyChallengePreview";
import { RankingHeader } from "../../src/client/src/components/RankingHeader";

describe("ranking presentation", () => {
  it("keeps the next challenge details in a compact preview", () => {
    const markup = renderToStaticMarkup(createElement(
      NextDailyChallengePreview,
      {
        challenge: {
          dayId: "20260721",
          targetDurationMs: 8_000,
          blindStartMs: 4_000,
          gimmickStartMs: 4_000,
          gimmickType: "DailyShake",
          title: "흔들림",
          description: "4초부터 화면이 흔들려요.",
        },
      },
    ));

    expect(markup).toContain("내일의 랭킹전");
    expect(markup).toContain("8.000초 · 흔들림");
    expect(markup).toContain("4초부터 화면이 흔들려요.");
    expect(markup).toContain("px-3 py-2");
  });

  it("places one accessible ranking-score-policy button next to refresh", () => {
    const markup = renderToStaticMarkup(createElement(RankingHeader, {
      leaderboardLoading: false,
      serverReady: true,
      pointPolicyAvailable: true,
      pointPolicyOpen: false,
      onRefresh: vi.fn(),
      onOpenPointPolicy: vi.fn(),
      onClose: vi.fn(),
    }));

    expect(markup).toContain("실시간 랭킹");
    expect(markup).not.toContain("실시간 전광판");
    expect(markup).toContain('aria-label="랭킹 새로고침"');
    expect(markup).toContain('aria-label="일일 순위별 랭킹 점수 안내"');
    expect(markup).toContain('aria-haspopup="dialog"');
    expect(markup).toContain("h-11 w-11");
    expect(markup.match(/일일 순위별 랭킹 점수 안내/g)).toHaveLength(1);
    expect(markup.indexOf("랭킹 새로고침"))
      .toBeLessThan(markup.indexOf("일일 순위별 랭킹 점수 안내"));
  });
});
