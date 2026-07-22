import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ResultView } from "../../src/client/src/components/ResultView";
import type { RoundResultPayload } from "../../src/client/src/protocol";

const result: RoundResultPayload = {
  roundId: "round-retry-pending",
  targetDurationMs: 8_000,
  elapsedMs: 8_042,
  rawElapsedMs: 8_045,
  latencyCompensationMs: 3,
  scoreMs: 42,
  isPerfect: false,
  stoppedAtUnixMs: 1_784_700_000_000,
  leaderboardRecorded: true,
  isPersonalBest: false,
  seasonId: "daily:20260722",
  tier: "gold",
  achievementsRecorded: true,
  totalRoundsPlayed: 3,
  newAchievements: [],
  remainingTickets: 1,
  gameMode: "daily",
  isRankedAttempt: true,
};

describe("result retry presentation", () => {
  it("keeps the result visible while exposing only a locked retry status", () => {
    const markup = renderToStaticMarkup(createElement(ResultView, {
      result,
      gameMode: "ranking",
      retryPending: true,
      onRetry: vi.fn(),
      rankingTicketRewardActions: createElement(
        "button",
        { type: "button" },
        "공유하고 티켓 받기",
      ),
      catalogTitles: [],
    }));

    expect(markup).toContain("랭킹전 결과");
    expect(markup).toContain("8.042초");
    expect(markup).toContain("재도전 준비 중…");
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain("disabled");
    expect(markup).not.toContain("다시 도전");
    expect(markup).not.toContain("다음 단계");
    expect(markup).not.toContain("공유하고 티켓 받기");
  });
});
