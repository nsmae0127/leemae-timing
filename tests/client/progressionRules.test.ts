import { describe, expect, it } from "vitest";
import {
  clampStoryStageIdToCatalog,
  isStoryStageLocked,
  isStoryStageSelectable,
  resolveNextUnlockedStoryStageId,
} from "../../src/client/src/game/progressionRules";
import type { Stage, World } from "../../src/client/src/game/stageTypes";

function stage(stageId: number): Stage {
  return {
    stageId,
    stageName: `Stage ${stageId}`,
    targetDurationMs: 1_000,
    blindStartMs: 1_000,
    toleranceStar1Ms: 100,
    toleranceStar2Ms: 50,
    toleranceStar3Ms: 30,
    gimmickType: "None",
    guideText: "",
  };
}

const worlds = [
  {
    worldId: 3,
    worldName: "신의 타이밍",
    stages: [
      stage(130),
    ],
  },
  {
    worldId: 4,
    worldName: "시간의 균열",
    stages: [
      stage(131),
      stage(132),
      stage(140),
    ],
  },
] satisfies World[];

describe("story stage locking", () => {
  it("allows completed and currently unlocked stages", () => {
    expect(isStoryStageLocked(101, 103)).toBe(false);
    expect(isStoryStageLocked(103, 103)).toBe(false);
  });

  it("keeps future preview stages locked for play", () => {
    expect(isStoryStageLocked(104, 103)).toBe(true);
  });

  it("rejects missing and server-locked stages even when the client catalog is newer", () => {
    expect(isStoryStageSelectable(worlds, 130, 130)).toBe(true);
    expect(isStoryStageSelectable(worlds, 131, 130)).toBe(false);
    expect(isStoryStageSelectable(worlds, 131, 131)).toBe(true);
    expect(isStoryStageSelectable(worlds, 133, 140)).toBe(false);
  });

  it("clamps a future server stage to the newest stage known by the client", () => {
    expect(clampStoryStageIdToCatalog(worlds, 145)).toBe(140);
    expect(clampStoryStageIdToCatalog(worlds, 129)).toBe(130);
    expect(clampStoryStageIdToCatalog([], 145)).toBe(145);
  });

  it("only exposes the next-stage action after the server unlocks that stage", () => {
    expect(resolveNextUnlockedStoryStageId(worlds, 130, 130)).toBeUndefined();
    expect(resolveNextUnlockedStoryStageId(worlds, 130, 131)).toBe(131);
    expect(resolveNextUnlockedStoryStageId(worlds, 140, 140)).toBeUndefined();
  });
});
