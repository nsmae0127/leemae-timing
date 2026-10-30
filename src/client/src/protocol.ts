export const protocolVersion = 2;

export interface AuthenticatePayload {
  token: string;
  iosRewardTickets?: boolean;
}

export const messageTypes = {
  hello: "hello",
  authenticate: "authenticate",
  authenticated: "authenticated",
  ping: "ping",
  pong: "pong",
  latencyProbe: "latencyProbe",
  latencyProbeAck: "latencyProbeAck",
  startRound: "startRound",
  roundStarted: "roundStarted",
  stopRound: "stopRound",
  roundResult: "roundResult",
  getLeaderboard: "getLeaderboard",
  leaderboard: "leaderboard",
  getBootstrap: "getBootstrap",
  bootstrap: "bootstrap",
  getPlayerState: "getPlayerState",
  playerState: "playerState",
  claimShareReward: "claimShareReward",
  shareRewardGranted: "shareRewardGranted",
  claimAdReward: "claimAdReward",
  adRewardGranted: "adRewardGranted",
  getAchievementProfile: "getAchievementProfile",
  achievementProfile: "achievementProfile",
  equipTitle: "equipTitle",
  titleEquipped: "titleEquipped",
  error: "error",
} as const;

export interface ProtocolEnvelope<TPayload = unknown> {
  type: string;
  requestId?: string | null;
  sentAtUnixMs: number;
  payload: TPayload;
}

export interface HelloPayload {
  protocolVersion: number;
  serverTimeUnixMs: number;
}

export interface AuthenticatedPayload {
  userId: string;
  sessionId: string;
}

export interface PongPayload {
  clientTimeUnixMs: number;
  serverReceivedAtUnixMs: number;
  serverSentAtUnixMs: number;
}

export interface LatencyProbePayload {
  probeId: string;
  serverSentAtUnixMs: number;
}

export interface RoundStartedPayload {
  roundId: string;
  targetDurationMs: number;
  startedAtUnixMs: number;
  seasonId: string;
  remainingTickets: number;
  gameMode?: string | null;
  stageId?: number | null;
  blindStartMs?: number;
  gimmickType?: DailyGimmickType | string;
  gimmickStartMs?: number;
  isRankedAttempt: boolean;
}

export interface AchievementPayload {
  id: string;
  title: string;
  description: string;
  unlockedAtUnixMs: number;
}

export interface RoundResultPayload {
  roundId: string;
  targetDurationMs: number;
  elapsedMs: number;
  rawElapsedMs: number;
  latencyCompensationMs: number;
  networkRoundTripMs?: number | null;
  scoreMs: number;
  isPerfect: boolean;
  stoppedAtUnixMs: number;
  leaderboardRecorded: boolean;
  isPersonalBest: boolean;
  leaderboardRank?: number | null;
  previousLeaderboardRank?: number | null;
  leaderboardRankDelta?: number | null;
  seasonId: string;
  tier: TimingTier;
  achievementsRecorded: boolean;
  totalRoundsPlayed: number;
  newAchievements: AchievementPayload[];
  starMilestoneTicketGranted?: boolean;
  starMilestoneThreshold?: number | null;
  remainingTickets?: number | null;
  gameMode?: string | null;
  stageId?: number | null;
  gimmickType?: string | null;
  stageStars?: number | null;
  stageMaxStars?: number | null;
  stageProgress?: StageProgressPayload | null;
  isRankedAttempt: boolean;
}

export type TimingTier =
  | "timeMaster"
  | "gold"
  | "silver"
  | "bronze"
  | "participant"
  | "unranked";

export interface LeaderboardEntryPayload {
  previousRank?: number | null;
  rankDelta?: number | null;
  isNew?: boolean | null;
  stageNumber?: number | null;
  rank: number;
  userId: string;
  scoreMs: number;
  achievedAtUnixMs: number;
  tier: TimingTier;
  equippedTitle?: string | null;
  displayName: string;
  isCurrentUser: boolean;
}

export interface LeaderboardPayload {
  live?: boolean | null;
  previousPeriod?: boolean | null;
  unchanged?: boolean | null;
  revision?: string | null;
  refreshAfterMs?: number | null;
  periodStartsAtUnixMs?: number | null;
  dayId?: string | null;
  comparisonDayId?: string | null;
  rankChangeBasis?: "previousRefresh" | "previousDay" | "none" | null;
  currentPlayerRank?: number | null;
  currentPlayerScore?: number | null;
  currentPlayerPreviousRank?: number | null;
  currentPlayerRankDelta?: number | null;
  currentPlayerIsNew?: boolean | null;
  currentPlayerStageRank?: number | null;
  currentPlayerStageNumber?: number | null;
  offset?: number;
  nextOffset?: number | null;
  entries: LeaderboardEntryPayload[];
  generatedAtUnixMs: number;
  seasonId: string;
  seasonEndsAtUnixMs: number;
}

export interface DailyRankingPointBandPayload {
  rankFrom: number;
  rankTo: number | null;
  points: number;
}

export interface RankingPointSettlementPayload {
  sourceLeaderboard: "daily";
  timing: "afterDayClose";
  scoreSelection: "bestVerifiedDailyResult";
  sourceTieBreak: "earlierAchievement";
  targetTieBreak: "earlierFirstPointAward";
  targetLeaderboards: Array<"weekly" | "monthly" | "alltime">;
}

export interface DailyRankingPointPolicyPayload {
  topEligibleRank: number;
  bands: DailyRankingPointBandPayload[];
  settlement: RankingPointSettlementPayload;
}

export interface PlayerStatePayload {
  stageLeaderboardEnabled?: boolean;
  dayId: string;
  remainingTickets: number;
  dailyBaseTickets: number;
  shareBonusTicketsGrantedToday: number;
  shareRewardEnabled?: boolean;
  adBonusTicketsGrantedToday?: number;
  maximumAdBonusTickets?: number;
  adRewardEnabled?: boolean;
  adRewardAdGroupId?: string | null;
  storyInterstitialAd?: StoryInterstitialAdPolicyPayload | null;
  seasonId: string;
  seasonEndsAtUnixMs: number;
  personalBestScoreMs?: number | null;
  leaderboardRank?: number | null;
  weeklyPoints: number;
  weeklyPointRank?: number | null;
  monthlyPoints: number;
  monthlyPointRank?: number | null;
  alltimePoints: number;
  alltimePointRank?: number | null;
  tier: TimingTier;
  equippedTitle?: string | null;
  displayName: string;
  rankedAttemptsRemaining: number;
}

export interface StoryInterstitialAdPolicyPayload {
  enabled: boolean;
  adGroupId?: string | null;
  firstEligibleTransition: number;
  transitionInterval: number;
  maximumImpressionsPerDay: number;
  minimumIntervalSeconds: number;
  rewardedAdSuppressionSeconds: number;
}

export interface AchievementProfilePayload {
  unlockedAchievements: AchievementPayload[];
  equippedAchievementId?: string | null;
  equippedTitle?: string | null;
  totalRoundsPlayed: number;
}

export interface BootstrapPayload {
  playerState: PlayerStatePayload;
  leaderboard: LeaderboardPayload;
  dailyRankingPointPolicy?: DailyRankingPointPolicyPayload;
  achievementProfile: AchievementProfilePayload;
  dailyChallenge: DailyChallengePayload;
  nextDailyChallenge?: DailyChallengePayload;
  stageProgress: StageProgressPayload;
}

export interface StageProgressEntryPayload {
  stageId: number;
  maxStars: number;
  bestScoreMs?: number | null;
}

export interface StageProgressPayload {
  totalStars: number;
  highestUnlockedStageId: number;
  stages: StageProgressEntryPayload[];
}

export type DailyGimmickType =
  | "None"
  | "DailyBlind"
  | "DailyShake"
  | "DailyGlitch"
  | "DailyPulse";

export interface DailyChallengePayload {
  dayId: string;
  targetDurationMs: number;
  blindStartMs: number;
  gimmickStartMs: number;
  gimmickType: DailyGimmickType | string;
  title: string;
  description: string;
}

export interface ShareRewardGrantedPayload {
  dayId: string;
  remainingTickets: number;
  ticketsGranted: number;
  shareBonusTicketsGrantedToday: number;
}

export type ClaimShareRewardPayload =
  | {
    source: "development";
    dayId: string;
    receiptToken: string;
    rewardAmount: number;
    rewardUnit: string;
  }
  | {
    source: "contactsViral" | "iosShare";
    dayId: string;
    claimId: string;
    receiptToken: string;
    rewardAmount: number;
    rewardUnit: string;
  };

export interface ClaimAdRewardPayload {
  dayId: string;
  claimId: string;
  receiptToken: string;
  adGroupId: string;
  rewardAmount: number;
  rewardUnit: string;
}

export interface AdRewardGrantedPayload {
  dayId: string;
  remainingTickets: number;
  adBonusTicketsGrantedToday: number;
}

export interface TitleEquippedPayload {
  achievementId: string;
  title: string;
}

export interface ErrorPayload {
  code: string;
  message: string;
}

export interface ServerMessagePayloads {
  hello: HelloPayload;
  authenticated: AuthenticatedPayload;
  pong: PongPayload;
  latencyProbe: LatencyProbePayload;
  roundStarted: RoundStartedPayload;
  roundResult: RoundResultPayload;
  leaderboard: LeaderboardPayload;
  bootstrap: BootstrapPayload;
  playerState: PlayerStatePayload;
  shareRewardGranted: ShareRewardGrantedPayload;
  adRewardGranted: AdRewardGrantedPayload;
  achievementProfile: AchievementProfilePayload;
  titleEquipped: TitleEquippedPayload;
  error: ErrorPayload;
}

export type ServerMessageType = keyof ServerMessagePayloads;

export type ServerMessageEnvelope = {
  [TType in ServerMessageType]: ProtocolEnvelope<ServerMessagePayloads[TType]> & { type: TType };
}[ServerMessageType];

export function isProtocolEnvelope(value: unknown): value is ProtocolEnvelope {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<ProtocolEnvelope>;
  return typeof candidate.type === "string" &&
    isFiniteInteger(candidate.sentAtUnixMs) &&
    (candidate.requestId === undefined || candidate.requestId === null || typeof candidate.requestId === "string") &&
    "payload" in candidate;
}

export function parseServerMessageEnvelope(value: unknown): ServerMessageEnvelope | undefined {
  if (!isProtocolEnvelope(value) || !isServerMessageType(value.type)) return undefined;
  return isServerPayload(value.type, value.payload) ? value as ServerMessageEnvelope : undefined;
}

export function hasActiveGimmick(gimmickType: string | null | undefined): boolean {
  return Boolean(gimmickType && gimmickType !== "None");
}

function isServerMessageType(value: string): value is ServerMessageType {
  return value in serverPayloadValidators;
}

function isServerPayload<TType extends ServerMessageType>(
  type: TType,
  payload: unknown,
): payload is ServerMessagePayloads[TType] {
  return serverPayloadValidators[type](payload);
}

type PayloadValidator = (payload: unknown) => boolean;

const timingTiers = new Set<TimingTier>([
  "timeMaster",
  "gold",
  "silver",
  "bronze",
  "participant",
  "unranked",
]);

const serverPayloadValidators: Record<ServerMessageType, PayloadValidator> = {
  hello: payload => isObject(payload) &&
    isFiniteInteger(payload.protocolVersion) &&
    isFiniteInteger(payload.serverTimeUnixMs),
  authenticated: payload => isObject(payload) &&
    isNonEmptyString(payload.userId) &&
    isNonEmptyString(payload.sessionId),
  pong: payload => isObject(payload) &&
    isFiniteInteger(payload.clientTimeUnixMs) &&
    isFiniteInteger(payload.serverReceivedAtUnixMs) &&
    isFiniteInteger(payload.serverSentAtUnixMs),
  latencyProbe: payload => isObject(payload) &&
    isNonEmptyString(payload.probeId) &&
    isFiniteInteger(payload.serverSentAtUnixMs),
  roundStarted: isRoundStartedPayload,
  roundResult: isRoundResultPayload,
  leaderboard: isLeaderboardPayload,
  bootstrap: payload => isObject(payload) &&
    isPlayerStatePayload(payload.playerState) &&
    isLeaderboardPayload(payload.leaderboard) &&
    (payload.dailyRankingPointPolicy === undefined ||
      isDailyRankingPointPolicyPayload(payload.dailyRankingPointPolicy)) &&
    isAchievementProfilePayload(payload.achievementProfile) &&
    isDailyChallengePayload(payload.dailyChallenge) &&
    (payload.nextDailyChallenge === undefined ||
      isDailyChallengePayload(payload.nextDailyChallenge)) &&
    isStageProgressPayload(payload.stageProgress),
  playerState: isPlayerStatePayload,
  shareRewardGranted: payload => isObject(payload) &&
    isNonEmptyString(payload.dayId) &&
    isNonNegativeInteger(payload.remainingTickets) &&
    isFiniteInteger(payload.ticketsGranted) &&
    payload.ticketsGranted >= 1 &&
    payload.ticketsGranted <= 5 &&
    isNonNegativeInteger(payload.shareBonusTicketsGrantedToday) &&
    payload.shareBonusTicketsGrantedToday <= 5,
  adRewardGranted: payload => isObject(payload) &&
    isNonEmptyString(payload.dayId) &&
    isNonNegativeInteger(payload.remainingTickets) &&
    isNonNegativeInteger(payload.adBonusTicketsGrantedToday),
  achievementProfile: isAchievementProfilePayload,
  titleEquipped: payload => isObject(payload) &&
    isNonEmptyString(payload.achievementId) &&
    isNonEmptyString(payload.title),
  error: payload => isObject(payload) &&
    isNonEmptyString(payload.code) &&
    isNonEmptyString(payload.message),
};

function isRoundStartedPayload(payload: unknown): payload is RoundStartedPayload {
  return isObject(payload) &&
    isNonEmptyString(payload.roundId) &&
    isFiniteInteger(payload.targetDurationMs) &&
    isFiniteInteger(payload.startedAtUnixMs) &&
    isNonEmptyString(payload.seasonId) &&
    isFiniteInteger(payload.remainingTickets) &&
    isOptionalNullable(payload.gameMode, isString) &&
    isOptionalNullable(payload.stageId, isFiniteInteger) &&
    isOptional(payload.blindStartMs, isFiniteInteger) &&
    isOptional(payload.gimmickType, isString) &&
    isOptional(payload.gimmickStartMs, isFiniteInteger) &&
    isBoolean(payload.isRankedAttempt);
}

function isRoundResultPayload(payload: unknown): payload is RoundResultPayload {
  return isObject(payload) &&
    isNonEmptyString(payload.roundId) &&
    isFiniteNumber(payload.targetDurationMs) &&
    isFiniteNumber(payload.elapsedMs) &&
    isFiniteNumber(payload.rawElapsedMs) &&
    isFiniteNumber(payload.latencyCompensationMs) &&
    isOptionalNullable(payload.networkRoundTripMs, isFiniteNumber) &&
    isFiniteNumber(payload.scoreMs) &&
    isBoolean(payload.isPerfect) &&
    isFiniteInteger(payload.stoppedAtUnixMs) &&
    isBoolean(payload.leaderboardRecorded) &&
    isBoolean(payload.isPersonalBest) &&
    isOptionalNullable(payload.leaderboardRank, isFiniteInteger) &&
    isOptionalNullable(payload.previousLeaderboardRank, isFiniteInteger) &&
    isOptionalNullable(payload.leaderboardRankDelta, isFiniteInteger) &&
    isNonEmptyString(payload.seasonId) &&
    isTimingTier(payload.tier) &&
    isBoolean(payload.achievementsRecorded) &&
    isFiniteInteger(payload.totalRoundsPlayed) &&
    Array.isArray(payload.newAchievements) && payload.newAchievements.every(isAchievementPayload) &&
    isOptional(payload.starMilestoneTicketGranted, isBoolean) &&
    isOptionalNullable(payload.starMilestoneThreshold, isFiniteInteger) &&
    isOptionalNullable(payload.remainingTickets, isFiniteInteger) &&
    isOptionalNullable(payload.gameMode, isString) &&
    isOptionalNullable(payload.stageId, isFiniteInteger) &&
    isOptionalNullable(payload.gimmickType, isString) &&
    isOptionalNullable(payload.stageStars, isFiniteInteger) &&
    isOptionalNullable(payload.stageMaxStars, isFiniteInteger) &&
    isOptionalNullable(payload.stageProgress, isStageProgressPayload) &&
    isBoolean(payload.isRankedAttempt);
}

function isLeaderboardPayload(payload: unknown): payload is LeaderboardPayload {
  return isObject(payload) &&
    isOptionalNullable(payload.live, isBoolean) &&
    isOptionalNullable(payload.previousPeriod, isBoolean) &&
    isOptionalNullable(payload.unchanged, isBoolean) &&
    isOptionalNullable(payload.revision, isNonEmptyString) &&
    isOptionalNullable(payload.refreshAfterMs, isPositiveInteger) &&
    isOptionalNullable(payload.periodStartsAtUnixMs, isFiniteInteger) &&
    isOptionalNullable(payload.dayId, isNonEmptyString) &&
    isOptionalNullable(payload.comparisonDayId, isNonEmptyString) &&
    isOptionalNullable(payload.rankChangeBasis, (value): value is "previousRefresh" | "previousDay" | "none" =>
      value === "previousRefresh" || value === "previousDay" || value === "none") &&
    isOptionalNullable(payload.currentPlayerRank, isPositiveInteger) &&
    isOptionalNullable(payload.currentPlayerScore, isFiniteNumber) &&
    isOptionalNullable(payload.currentPlayerPreviousRank, isPositiveInteger) &&
    isOptionalNullable(payload.currentPlayerRankDelta, isFiniteInteger) &&
    isOptionalNullable(payload.currentPlayerIsNew, isBoolean) &&
    isOptionalNullable(payload.currentPlayerStageRank, isPositiveInteger) &&
    isOptionalNullable(payload.currentPlayerStageNumber, isPositiveInteger) &&
    isOptionalNullable(payload.nextOffset, (value): value is number => isFiniteInteger(value) && value >= 0) &&
    (payload.offset === undefined || (isFiniteInteger(payload.offset) && payload.offset >= 0)) &&
    Array.isArray(payload.entries) && payload.entries.every(isLeaderboardEntryPayload) &&
    isFiniteInteger(payload.generatedAtUnixMs) &&
    isNonEmptyString(payload.seasonId) &&
    isFiniteInteger(payload.seasonEndsAtUnixMs);
}

function isLeaderboardEntryPayload(payload: unknown): payload is LeaderboardEntryPayload {
  return isObject(payload) &&
    isOptionalNullable(payload.previousRank, isPositiveInteger) &&
    isOptionalNullable(payload.rankDelta, isFiniteInteger) &&
    isOptionalNullable(payload.isNew, isBoolean) &&
    isOptionalNullable(payload.stageNumber, isPositiveInteger) &&
    isFiniteInteger(payload.rank) &&
    isNonEmptyString(payload.userId) &&
    isFiniteNumber(payload.scoreMs) &&
    isFiniteInteger(payload.achievedAtUnixMs) &&
    isTimingTier(payload.tier) &&
    isOptionalNullable(payload.equippedTitle, isString) &&
    isString(payload.displayName) &&
    isBoolean(payload.isCurrentUser);
}

function isDailyRankingPointPolicyPayload(
  payload: unknown,
): payload is DailyRankingPointPolicyPayload {
  if (!isObject(payload) ||
    !isFiniteInteger(payload.topEligibleRank) ||
    payload.topEligibleRank < 1 ||
    !Array.isArray(payload.bands) ||
    payload.bands.length === 0 ||
    !isRankingPointSettlementPayload(payload.settlement)) {
    return false;
  }

  let expectedRankFrom = 1;
  for (const band of payload.bands) {
    const rawRankTo = isObject(band) ? band.rankTo : undefined;
    if (!isObject(band) ||
      !isFiniteInteger(band.rankFrom) ||
      band.rankFrom !== expectedRankFrom ||
      !("rankTo" in band) ||
      !(rawRankTo === null || isFiniteInteger(rawRankTo)) ||
      !isFiniteInteger(band.points) ||
      band.points <= 0) {
      return false;
    }

    const rankTo = rawRankTo ?? payload.topEligibleRank;
    if (rankTo < band.rankFrom || rankTo > payload.topEligibleRank) {
      return false;
    }
    expectedRankFrom = rankTo + 1;
  }

  return expectedRankFrom === payload.topEligibleRank + 1;
}

function isRankingPointSettlementPayload(
  payload: unknown,
): payload is RankingPointSettlementPayload {
  if (!isObject(payload) ||
    payload.sourceLeaderboard !== "daily" ||
    payload.timing !== "afterDayClose" ||
    payload.scoreSelection !== "bestVerifiedDailyResult" ||
    payload.sourceTieBreak !== "earlierAchievement" ||
    payload.targetTieBreak !== "earlierFirstPointAward" ||
    !Array.isArray(payload.targetLeaderboards) ||
    payload.targetLeaderboards.length !== 3) {
    return false;
  }

  const targets = payload.targetLeaderboards;
  const allowedTargets = new Set<string>(["weekly", "monthly", "alltime"]);
  return new Set(targets).size === targets.length &&
    targets.every(target => typeof target === "string" && allowedTargets.has(target));
}

function isPlayerStatePayload(payload: unknown): payload is PlayerStatePayload {
  return isObject(payload) &&
    isOptional(payload.stageLeaderboardEnabled, isBoolean) &&
    isNonEmptyString(payload.dayId) &&
    isFiniteInteger(payload.remainingTickets) &&
    isFiniteInteger(payload.dailyBaseTickets) &&
    isNonNegativeInteger(payload.shareBonusTicketsGrantedToday) &&
    payload.shareBonusTicketsGrantedToday <= 5 &&
    isOptional(payload.shareRewardEnabled, isBoolean) &&
    isOptional(payload.adBonusTicketsGrantedToday, isNonNegativeInteger) &&
    isOptional(payload.maximumAdBonusTickets, isNonNegativeInteger) &&
    isOptional(payload.adRewardEnabled, isBoolean) &&
    isOptionalNullable(payload.adRewardAdGroupId, isCanonicalAdGroupId) &&
    isOptionalNullable(
      payload.storyInterstitialAd,
      isStoryInterstitialAdPolicyPayload,
    ) &&
    isNonEmptyString(payload.seasonId) &&
    isFiniteInteger(payload.seasonEndsAtUnixMs) &&
    isOptionalNullable(payload.personalBestScoreMs, isFiniteNumber) &&
    isOptionalNullable(payload.leaderboardRank, isFiniteInteger) &&
    isFiniteNumber(payload.weeklyPoints) &&
    isOptionalNullable(payload.weeklyPointRank, isFiniteInteger) &&
    isFiniteNumber(payload.monthlyPoints) &&
    isOptionalNullable(payload.monthlyPointRank, isFiniteInteger) &&
    isFiniteNumber(payload.alltimePoints) &&
    isOptionalNullable(payload.alltimePointRank, isFiniteInteger) &&
    isTimingTier(payload.tier) &&
    isOptionalNullable(payload.equippedTitle, isString) &&
    isString(payload.displayName) &&
    isFiniteInteger(payload.rankedAttemptsRemaining);
}

function isStoryInterstitialAdPolicyPayload(
  payload: unknown,
): payload is StoryInterstitialAdPolicyPayload {
  if (
    !isObject(payload) ||
    !isBoolean(payload.enabled) ||
    !isOptionalNullable(payload.adGroupId, isCanonicalAdGroupId) ||
    !isPositiveInteger(payload.firstEligibleTransition) ||
    !isPositiveInteger(payload.transitionInterval) ||
    !isPositiveInteger(payload.maximumImpressionsPerDay) ||
    !isNonNegativeInteger(payload.minimumIntervalSeconds) ||
    !isNonNegativeInteger(payload.rewardedAdSuppressionSeconds)
  ) {
    return false;
  }

  return payload.enabled
    ? isCanonicalAdGroupId(payload.adGroupId)
    : payload.adGroupId === undefined || payload.adGroupId === null;
}

function isAchievementProfilePayload(payload: unknown): payload is AchievementProfilePayload {
  return isObject(payload) &&
    Array.isArray(payload.unlockedAchievements) &&
    payload.unlockedAchievements.every(isAchievementPayload) &&
    isOptionalNullable(payload.equippedAchievementId, isString) &&
    isOptionalNullable(payload.equippedTitle, isString) &&
    isFiniteInteger(payload.totalRoundsPlayed);
}

function isAchievementPayload(payload: unknown): payload is AchievementPayload {
  return isObject(payload) &&
    isNonEmptyString(payload.id) &&
    isNonEmptyString(payload.title) &&
    isString(payload.description) &&
    isFiniteInteger(payload.unlockedAtUnixMs);
}

function isDailyChallengePayload(payload: unknown): payload is DailyChallengePayload {
  return isObject(payload) &&
    isNonEmptyString(payload.dayId) &&
    isFiniteInteger(payload.targetDurationMs) &&
    isFiniteInteger(payload.blindStartMs) &&
    isFiniteInteger(payload.gimmickStartMs) &&
    isNonEmptyString(payload.gimmickType) &&
    isNonEmptyString(payload.title) &&
    isNonEmptyString(payload.description);
}

function isStageProgressPayload(payload: unknown): payload is StageProgressPayload {
  return isObject(payload) &&
    isFiniteInteger(payload.totalStars) &&
    isFiniteInteger(payload.highestUnlockedStageId) &&
    Array.isArray(payload.stages) && payload.stages.every(isStageProgressEntryPayload);
}

function isStageProgressEntryPayload(payload: unknown): payload is StageProgressEntryPayload {
  return isObject(payload) &&
    isFiniteInteger(payload.stageId) &&
    isFiniteInteger(payload.maxStars) &&
    payload.maxStars >= 0 && payload.maxStars <= 3 &&
    isOptionalNullable(payload.bestScoreMs, isFiniteNumber);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNonEmptyString(value: unknown): value is string {
  return isString(value) && value.length > 0;
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isFiniteInteger(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isSafeInteger(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return isFiniteInteger(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return isFiniteInteger(value) && value > 0;
}

export function isCanonicalAdGroupId(value: unknown): value is string {
  return isString(value) && (/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value) ||
    /^ca-app-pub-\d{16}\/\d{10}$/.test(value));
}

function isTimingTier(value: unknown): value is TimingTier {
  return isString(value) && timingTiers.has(value as TimingTier);
}

function isOptional<T>(value: unknown, guard: (candidate: unknown) => candidate is T): boolean {
  return value === undefined || guard(value);
}

function isOptionalNullable<T>(value: unknown, guard: (candidate: unknown) => candidate is T): boolean {
  return value === undefined || value === null || guard(value);
}
