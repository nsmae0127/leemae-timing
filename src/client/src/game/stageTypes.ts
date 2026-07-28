export interface Stage {
  stageId: number;
  stageName: string;
  targetDurationMs: number;
  blindStartMs: number;
  toleranceStar1Ms: number;
  toleranceStar2Ms: number;
  toleranceStar3Ms: number;
  gimmickType: string;
  guideText: string;
}

export interface World {
  worldId: number;
  worldName: string;
  isNew?: boolean;
  stages: Stage[];
}
