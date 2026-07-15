import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

interface Stage {
  stageId: number;
  targetDurationMs: number;
  blindStartMs: number;
  toleranceStar1Ms: number;
  toleranceStar2Ms: number;
  toleranceStar3Ms: number;
  gimmickType: string;
}

interface StageWorld {
  worldId: number;
  worldName: string;
  stages: Stage[];
}

interface StageDocument {
  worlds: StageWorld[];
}

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const stages = JSON.parse(
  readFileSync(resolve(repositoryRoot, "src/client/public/data/stages.json"), "utf8"),
) as StageDocument;

describe("stage balance data", () => {
  it("contains the expected 30 sequential story stages", () => {
    const allStages = stages.worlds.flatMap(world => world.stages);

    expect(stages.worlds).toHaveLength(3);
    expect(allStages).toHaveLength(30);
    expect(allStages.map(stage => stage.stageId)).toEqual(
      Array.from({ length: 30 }, (_, index) => 101 + index),
    );
  });

  it("keeps numeric timing data valid for server validation and star scoring", () => {
    for (const stage of stages.worlds.flatMap(world => world.stages)) {
      expect(stage.targetDurationMs).toBeGreaterThan(0);
      expect(stage.blindStartMs).toBeGreaterThanOrEqual(0);
      expect(stage.blindStartMs).toBeLessThanOrEqual(stage.targetDurationMs);
      expect(stage.toleranceStar1Ms).toBeGreaterThanOrEqual(stage.toleranceStar2Ms);
      expect(stage.toleranceStar2Ms).toBeGreaterThanOrEqual(stage.toleranceStar3Ms);
      expect(stage.toleranceStar3Ms).toBeGreaterThanOrEqual(30);
    }
  });

  it("follows the world-by-world difficulty rollout", () => {
    const [world1, world2, world3] = stages.worlds;
    const allowedGimmicks = new Set([
      "None",
      "Blind",
      "TotalDarkness",
      "Shake",
      "BlurGlitch",
      "GhostTrail",
      "Pulse",
      "ComplexGlitch",
    ]);
    const allStages = stages.worlds.flatMap(world => world.stages);

    expect(allStages.every(stage => allowedGimmicks.has(stage.gimmickType))).toBe(true);
    expect(allStages.some(stage => ["BgmTempoShift", "RandomTickSound"].includes(stage.gimmickType))).toBe(false);
    expect(world1.stages.map(stage => stage.gimmickType))
      .toEqual(["None", "None", "None", "None", "Blind", "None", "Shake", "None", "None", "Blind"]);
    expect(world2.stages.every(stage => ["None", "Blind", "TotalDarkness", "BlurGlitch", "GhostTrail"].includes(stage.gimmickType))).toBe(true);
    expect(world2.stages.filter(stage => stage.gimmickType === "TotalDarkness").map(stage => stage.stageId))
      .toEqual([115, 120]);

    expect(world3.stages.find(stage => stage.stageId === 122)?.gimmickType).toBe("Shake");
    expect(world3.stages.find(stage => stage.stageId === 124)?.gimmickType).toBe("BlurGlitch");
    expect(world3.stages.find(stage => stage.stageId === 127)?.gimmickType).toBe("GhostTrail");
    expect(world3.stages.find(stage => stage.stageId === 129)?.gimmickType).toBe("Pulse");
    expect(world3.stages.find(stage => stage.stageId === 130)?.gimmickType).toBe("ComplexGlitch");
  });

  it("places recovery stages after non-boss gimmick stages", () => {
    const allStages = stages.worlds.flatMap(world => world.stages);
    const stageById = new Map(allStages.map(stage => [stage.stageId, stage]));

    for (const [gimmickStageId, recoveryStageId] of [
      [107, 108],
      [112, 113],
      [117, 118],
      [122, 123],
      [127, 128],
    ]) {
      expect(stageById.get(gimmickStageId)?.gimmickType).not.toBe("None");
      expect(stageById.get(recoveryStageId)?.gimmickType).toBe("None");
      expect(stageById.get(recoveryStageId)?.blindStartMs).toBe(stageById.get(recoveryStageId)?.targetDurationMs);
    }
  });

  it("keeps the first three tutorial stages fully visible with no gimmick pressure", () => {
    const tutorialStages = stages.worlds.flatMap(world => world.stages).slice(0, 3);

    expect(tutorialStages.map(stage => stage.stageId)).toEqual([101, 102, 103]);
    for (const stage of tutorialStages) {
      expect(stage.gimmickType).toBe("None");
      expect(stage.blindStartMs).toBe(stage.targetDurationMs);
    }
  });

  it("keeps final boss harder than the preceding pulse gate", () => {
    const allStages = stages.worlds.flatMap(world => world.stages);
    const stage129 = allStages.find(stage => stage.stageId === 129);
    const stage130 = allStages.find(stage => stage.stageId === 130);

    expect(stage129?.targetDurationMs).toBe(12_000);
    expect(stage129?.gimmickType).toBe("Pulse");
    expect(stage129?.toleranceStar3Ms).toBe(35);
    expect(stage130?.gimmickType).toBe("ComplexGlitch");
    expect(stage130?.toleranceStar1Ms).toBeLessThan(stage129!.toleranceStar1Ms);
    expect(stage130?.toleranceStar2Ms).toBeLessThan(stage129!.toleranceStar2Ms);
    expect(stage130?.toleranceStar3Ms).toBeLessThan(stage129!.toleranceStar3Ms);
  });
});
