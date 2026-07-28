import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CollectionView } from "../../src/client/src/components/CollectionView";
import type { Title } from "../../src/client/src/game/titleCatalog";

const newLockedTitle: Title = {
  titleId: "ach-rift-witness",
  serverId: "riftWitness131",
  titleName: "균열의 목격자",
  category: "Achievement",
  rarity: "일반",
  description: "새로운 월드의 시작을 기록했습니다.",
  conditionType: "StageClear",
  conditionValue: 131,
  conditionLabel: "131 스테이지 클리어",
  unlockModel: "Once",
  badgeColor: "#a5b4fc",
  enabled: true,
  isNew: true,
};

describe("new content badges", () => {
  it("marks the stage action without changing the number of primary actions", async () => {
    vi.stubGlobal("__TIMING_APP_VERSION__", "test");
    const { HomeScreen } = await import(
      "../../src/client/src/components/HomeScreen"
    );
    const markup = renderToStaticMarkup(createElement(HomeScreen, {
      currentStageNumber: 30,
      totalStageCount: 40,
      showNewStageBadge: true,
      onSelectMode: vi.fn(),
    }));

    expect(markup).toContain('<span class="sr-only">신규 월드가 추가됐어요.</span>');
    expect(markup).toContain("신규 추가");
    expect(markup).toContain("-rotate-[12deg]");
    expect(markup.match(/<button/g)).toHaveLength(2);
    vi.unstubAllGlobals();
  });

  it("keeps a NEW marker visible and announced on a locked title", () => {
    const markup = renderToStaticMarkup(createElement(CollectionView, {
      onClose: vi.fn(),
      equippedTitle: "",
      onEquip: vi.fn(),
      titles: [newLockedTitle],
      loadState: "ready",
      unlockedAchievementIds: [],
    }));

    expect(markup).toContain('aria-label="신규, 균열의 목격자, 잠김"');
    expect(markup).toContain(">NEW</span>");
    expect(markup).toContain("text-[9px]");
    expect(markup).not.toContain("opacity-40");
  });
});
