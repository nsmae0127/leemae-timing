import type { BootstrapPayload, DailyChallengePayload, LeaderboardEntryPayload, LeaderboardPayload } from "../protocol";
import type { World } from "./stageTypes";
import { isClientFallbackEnabled } from "./clientStateStore";

export function createFallbackDailyChallenge(): DailyChallengePayload {
  return {
    dayId: getKoreanDayId(),
    targetDurationMs: 10_000,
    blindStartMs: 7_000,
    gimmickStartMs: 7_000,
    gimmickType: "DailyBlind",
    title: "블라인드",
    description: "마지막 3초 구간에서 숫자가 가려집니다.",
  };
}

export function createFallbackNextDailyChallenge(): DailyChallengePayload {
  return {
    dayId: getKoreanDayId(1),
    targetDurationMs: 8_000,
    blindStartMs: 8_000,
    gimmickStartMs: 5_000,
    gimmickType: "DailyShake",
    title: "흔들림",
    description: "마지막 3초 구간에서 초 표시가 흔들립니다.",
  };
}

export function createFallbackBootstrap({
  tickets,
  leaderboard,
  equippedTitle,
  points,
}: {
  tickets: number;
  leaderboard: LeaderboardPayload;
  equippedTitle: string;
  points: number;
}): BootstrapPayload {
  const fallbackEnabled = isClientFallbackEnabled();
  const dailyChallenge = createFallbackDailyChallenge();
  const nextDailyChallenge = createFallbackNextDailyChallenge();

  return {
    playerState: {
      dayId: dailyChallenge.dayId,
      remainingTickets: tickets,
      dailyBaseTickets: 3,
      shareBonusTicketsGrantedToday: 0,
      adBonusTicketsGrantedToday: 0,
      maximumAdBonusTickets: 2,
      rankedAttemptsRemaining: tickets,
      seasonId: "season-1",
      seasonEndsAtUnixMs: Date.now() + 86400000 * 7,
      personalBestScoreMs: fallbackEnabled ? 15.0 : undefined,
      leaderboardRank: fallbackEnabled ? 4 : undefined,
      weeklyPoints: points,
      weeklyPointRank: fallbackEnabled ? 4 : undefined,
      monthlyPoints: points,
      monthlyPointRank: fallbackEnabled ? 4 : undefined,
      alltimePoints: points,
      alltimePointRank: fallbackEnabled ? 4 : undefined,
      tier: fallbackEnabled ? "gold" : "unranked",
      equippedTitle,
      displayName: "연습 플레이어",
    },
    leaderboard,
    dailyRankingPointPolicy: {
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
    },
    achievementProfile: {
      unlockedAchievements: fallbackEnabled
        ? [
            { id: "firstRound", title: "첫 발걸음", description: "첫 번째 타이밍 도전을 완료했습니다.", unlockedAtUnixMs: Date.now() },
            { id: "humanStopwatch", title: "신의 경지", description: "오차 10ms 이하를 달성했습니다.", unlockedAtUnixMs: Date.now() },
          ]
        : [],
      equippedAchievementId: fallbackEnabled ? "firstRound" : undefined,
      equippedTitle,
      totalRoundsPlayed: fallbackEnabled ? 12 : 0,
    },
    dailyChallenge,
    nextDailyChallenge,
    stageProgress: {
      totalStars: 0,
      highestUnlockedStageId: 101,
      stages: [],
    },
  };
}

function getKoreanDayId(dayOffset = 0) {
  const date = new Date(Date.now() + dayOffset * 86_400_000);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}${values.month}${values.day}`;
}

export function createFallbackLeaderboard(
  leaderboardId: string,
  equippedTitle: string,
  points: number,
): LeaderboardPayload {
  const entries = isClientFallbackEnabled()
    ? createFallbackLeaderboardEntries(leaderboardId, equippedTitle, points)
    : [];

  return {
    entries,
    generatedAtUnixMs: Date.now(),
    seasonId: "season-1",
    seasonEndsAtUnixMs: Date.now() + 86400000 * 7,
  };
}

export function createFallbackWorlds(): World[] {
  return [
    {
      worldId: 1,
      worldName: "감각의 각성",
      stages: [
        {
          stageId: 101,
          stageName: "눈을 뜨세요 (Tutorial)",
          targetDurationMs: 5000,
          blindStartMs: 5000,
          toleranceStar1Ms: 500,
          toleranceStar2Ms: 250,
          toleranceStar3Ms: 100,
          gimmickType: "None",
          guideText: "하단 버튼을 누르면 시작해요! 정확히 5초가 되었을 때 [정지]를 눌러보세요.",
        },
        {
          stageId: 102,
          stageName: "감을 잡아라 (Tutorial)",
          targetDurationMs: 8000,
          blindStartMs: 8000,
          toleranceStar1Ms: 450,
          toleranceStar2Ms: 220,
          toleranceStar3Ms: 80,
          gimmickType: "None",
          guideText: "기믹 없이 8초를 온전히 보며 맞추는 튜토리얼입니다. 끝까지 호흡을 유지해 보세요.",
        },
        {
          stageId: 103,
          stageName: "타이밍의 정석 (Tutorial)",
          targetDurationMs: 10000,
          blindStartMs: 10000,
          toleranceStar1Ms: 400,
          toleranceStar2Ms: 200,
          toleranceStar3Ms: 70,
          gimmickType: "None",
          guideText: "10초 감각을 익히는 기본 관문입니다. 숫자를 끝까지 보면서 정확한 정지 타이밍을 익혀보세요.",
        },
        {
          stageId: 104,
          stageName: "순발력 테스트",
          targetDurationMs: 3000,
          blindStartMs: 3000,
          toleranceStar1Ms: 300,
          toleranceStar2Ms: 150,
          toleranceStar3Ms: 60,
          gimmickType: "None",
          guideText: "짧은 목표 시간입니다. 숫자를 끝까지 보면서 3초 순발력을 익혀보세요.",
        },
        {
          stageId: 105,
          stageName: "집중의 정점 (Boss)",
          targetDurationMs: 7000,
          blindStartMs: 3500,
          toleranceStar1Ms: 150,
          toleranceStar2Ms: 100,
          toleranceStar3Ms: 45,
          gimmickType: "Blind",
          guideText: "첫 블라인드 보스입니다. 절반은 숫자를 보고, 남은 시간은 내면의 박자로 7초를 맞춰보세요.",
        },
      ],
    },
  ];
}

function createFallbackLeaderboardEntries(
  leaderboardId: string,
  equippedTitle: string,
  points: number,
): LeaderboardEntryPayload[] {
  if (leaderboardId === "daily") {
    return [
      { rank: 1, userId: "fallback-1", displayName: "초정밀타이머", isCurrentUser: false, scoreMs: 1.25, achievedAtUnixMs: Date.now(), tier: "timeMaster", equippedTitle: "신의 경지" },
      { rank: 2, userId: "fallback-2", displayName: "시계토끼", isCurrentUser: false, scoreMs: 8.5, achievedAtUnixMs: Date.now(), tier: "timeMaster", equippedTitle: "무오차의 순간" },
      { rank: 3, userId: "fallback-3", displayName: "토스매니아", isCurrentUser: false, scoreMs: 15.0, achievedAtUnixMs: Date.now(), tier: "gold", equippedTitle: "황금빛 조율자" },
      { rank: 4, userId: "fallback-4", displayName: "오차제로", isCurrentUser: false, scoreMs: 35.1, achievedAtUnixMs: Date.now(), tier: "gold" },
      { rank: 5, userId: "fallback-5", displayName: "도전자A", isCurrentUser: false, scoreMs: 60.4, achievedAtUnixMs: Date.now(), tier: "silver" },
      { rank: 6, userId: "fallback-me", displayName: "나의최고기록", isCurrentUser: true, scoreMs: 120.0, achievedAtUnixMs: Date.now(), tier: "silver", equippedTitle },
    ];
  }

  const entries = [
    { userId: "초정밀타이머", points: 480, tier: "timeMaster" as const, title: "신의 경지" },
    { userId: "시계토끼", points: 350, tier: "timeMaster" as const, title: "무오차의 순간" },
    { userId: "토스매니아", points: 290, tier: "gold" as const, title: "황금빛 조율자" },
    { userId: "나 (플레이어)", points, tier: points > 300 ? "timeMaster" as const : points > 150 ? "gold" as const : "silver" as const, title: equippedTitle },
    { userId: "도전자A", points: 120, tier: "silver" as const },
  ];

  entries.sort((a, b) => b.points - a.points);

  return entries.map((entry, index) => ({
    rank: index + 1,
    userId: entry.userId,
    displayName: entry.userId,
    isCurrentUser: entry.userId === "나 (플레이어)",
    scoreMs: entry.points,
    achievedAtUnixMs: Date.now(),
    tier: entry.tier,
    equippedTitle: entry.title,
  }));
}
