import type { Stage, World } from "./stageTypes";

export function calculateStageStars(scoreMs: number, stage: Stage) {
  if (scoreMs <= stage.toleranceStar3Ms) return 3;
  if (scoreMs <= stage.toleranceStar2Ms) return 2;
  if (scoreMs <= stage.toleranceStar1Ms) return 1;
  return 0;
}

export function resolveSelectedStage(worlds: World[], selectedStageId: number) {
  for (const world of worlds) {
    const match = world.stages.find(stage => stage.stageId === selectedStageId);
    if (match) return match;
  }
  return undefined;
}

export function resolveCurrentStageId(worlds: World[], stars: Record<number, number>) {
  const stages = worlds.flatMap(world => world.stages);
  if (stages.length === 0) return 101;

  const firstUncleared = stages.find(stage => !stars[stage.stageId] || stars[stage.stageId] === 0);
  return firstUncleared ? firstUncleared.stageId : stages[stages.length - 1].stageId;
}

export function isStoryStageLocked(stageId: number, highestUnlockedStageId: number) {
  return stageId > highestUnlockedStageId;
}
