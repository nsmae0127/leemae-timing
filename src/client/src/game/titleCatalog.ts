export type TitleCategory = "Tier" | "Mastery" | "Achievement" | "Meme";

export type TitleConditionType =
  | "AbsoluteDiffMs"
  | "DiffCumulative"
  | "DiffStreak"
  | "StageClear"
  | "StageStars"
  | "Metric"
  | "SpecialResult";

export interface Title {
  titleId: string;
  serverId: string;
  titleName: string;
  category: TitleCategory;
  rarity: string;
  description: string;
  conditionType: TitleConditionType;
  conditionValue: number;
  conditionCount?: number;
  conditionLabel: string;
  unlockModel: "Once";
  badgeColor: string;
  enabled?: boolean;
  isNew?: boolean;
}

export const titleCategoryPriority: Record<TitleCategory, number> = {
  Tier: 4,
  Mastery: 3,
  Achievement: 2,
  Meme: 1,
};

const localTitleToServerAchievement: Record<string, string> = {
  "ach-perfect": "perfectZero",
  "ach-miracle": "miracle001",
  "ach-perf": "humanStopwatch",
  "ach-gold": "nearMiss",
  "ach-silver": "silverTier",
  "ach-precision-rookie": "precisionApprentice",
  "ach-precision": "precisionMaster",
  "ach-avatar": "stopwatchAvatar",
  "ach-steady": "steadyStreak",
  "ach-golden-streak": "goldenStreak",
  "ach-firststep": "firstRound",
  "ach-timetraveler": "tenRounds",
  "ach-fifty": "fiftyRounds",
  "ach-hundred": "hundredRounds",
  "ach-metronome": "metronome100",
  "ach-darkness": "darkness110",
  "ach-ghost": "ghost120",
  "ach-grandmaster": "grandmaster130",
  "ach-rift-witness": "riftWitness131",
  "ach-frozen-world": "frozenWorld135",
  "ach-rift-master": "riftMaster140",
  "ach-story-runner": "storyRunner",
  "ach-star-collector": "starCollector",
  "ach-rift-perfect": "riftPerfect140",
  "ach-ranking-ace": "rankingAce",
  "ach-blind-starter": "blindStarter",
  "ach-blind-master": "blindMaster",
  "ach-shake": "shakeMaster",
  "ach-glitch": "glitchReader",
  "ach-ghost-conductor": "ghostConductor",
  "ach-pulse": "pulseKeeper",
  "ach-complex": "complexBreaker",
  "ach-pigeon": "pigeon",
  "ach-lucky": "lucky777",
};

export function isEnabledTitle(title: Title): boolean {
  return title.enabled !== false;
}

export function mapLocalTitleIdToServerAchievementId(titleId: string): string | undefined {
  return localTitleToServerAchievement[titleId];
}

export function titleMatchesServerAchievement(title: Title, achievementId: string): boolean {
  return title.serverId === achievementId || title.titleId === achievementId;
}

export function getTitleConditionLabel(title: Title): string {
  return title.conditionLabel;
}

export function findBestUnlockedTitle(titles: Title[], achievementIds: string[]): Title | undefined {
  const matched = titles
    .filter(isEnabledTitle)
    .filter(title => achievementIds.some(achievementId => titleMatchesServerAchievement(title, achievementId)));

  matched.sort((left, right) => {
    const priorityDiff = titleCategoryPriority[right.category] - titleCategoryPriority[left.category];
    if (priorityDiff !== 0) return priorityDiff;
    if (left.category === "Tier" && right.category === "Tier") {
      return left.conditionValue - right.conditionValue;
    }
    return 0;
  });

  return matched[0];
}

export function toLocalTitleIds(titles: Title[], achievementIds: string[]): string[] {
  return titles
    .filter(title => achievementIds.some(achievementId => titleMatchesServerAchievement(title, achievementId)))
    .map(title => title.titleId);
}
