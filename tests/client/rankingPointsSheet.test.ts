import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  formatRankingPointBandLabel,
  RankingPointsSheet,
} from "../../src/client/src/components/RankingPointsSheet";
import type { DailyRankingPointPolicyPayload } from "../../src/client/src/protocol";

const policy: DailyRankingPointPolicyPayload = {
  topEligibleRank: 100,
  bands: [
    { rankFrom: 1, rankTo: 1, points: 100 },
    { rankFrom: 2, rankTo: 2, points: 80 },
    { rankFrom: 3, rankTo: 3, points: 60 },
    { rankFrom: 4, rankTo: 10, points: 40 },
    { rankFrom: 11, rankTo: 50, points: 20 },
    { rankFrom: 51, rankTo: 100, points: 10 },
  ],
  settlement: {
    sourceLeaderboard: "daily",
    timing: "afterDayClose",
    scoreSelection: "bestVerifiedDailyResult",
    sourceTieBreak: "earlierAchievement",
    targetTieBreak: "earlierFirstPointAward",
    targetLeaderboards: ["weekly", "monthly", "alltime"],
  },
};

describe("ranking points sheet", () => {
  it("renders the server-provided reward table and settlement rules", () => {
    const markup = renderToStaticMarkup(createElement(RankingPointsSheet, {
      policy,
      onClose: vi.fn(),
    }));

    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('aria-modal="true"');
    expect(markup).toContain("포인트 적립 안내");
    expect(markup).toContain("1위");
    expect(markup).toContain("100pt");
    expect(markup).toContain("51~100위");
    expect(markup).toContain("10pt");
    expect(markup).toContain("101위 이하");
    expect(markup).toContain("지급 없음");
    expect(markup).toContain("주간·월간·통산 랭킹에 모두 누적돼요");
    expect(markup).toContain("별도의 기간 종료 보너스 포인트를 지급하지 않아요");
    expect(markup).toContain("오차가 같으면 기록을 먼저 달성한 유저가 앞서요");
    expect(markup).toContain("포인트를 처음 받은 시각이 빠른 유저가 앞서요");
  });

  it("formats single, closed, and open-ended reward bands", () => {
    expect(formatRankingPointBandLabel({ rankFrom: 1, rankTo: 1, points: 100 }, 100)).toBe("1위");
    expect(formatRankingPointBandLabel({ rankFrom: 4, rankTo: 10, points: 40 }, 100)).toBe("4~10위");
    expect(formatRankingPointBandLabel({ rankFrom: 51, rankTo: null, points: 10 }, 100)).toBe("51~100위");
  });
});
