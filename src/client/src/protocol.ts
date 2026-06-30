export const protocolVersion = 2;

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
  getAchievementProfile: "getAchievementProfile",
  achievementProfile: "achievementProfile",
  equipTitle: "equipTitle",
  titleEquipped: "titleEquipped",
  error: "error",
} as const;

export type MessageType = (typeof messageTypes)[keyof typeof messageTypes];

export interface ProtocolEnvelope<TPayload = unknown> {
  type: string;
  requestId?: string;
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
  gameMode?: string;
  stageId?: number;
  blindStartMs?: number;
  gimmickType?: DailyGimmickType | string;
  gimmickStartMs?: number;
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
  networkRoundTripMs?: number;
  scoreMs: number;
  isPerfect: boolean;
  stoppedAtUnixMs: number;
  leaderboardRecorded: boolean;
  isPersonalBest: boolean;
  leaderboardRank?: number;
  seasonId: string;
  tier: TimingTier;
  achievementsRecorded: boolean;
  totalRoundsPlayed: number;
  newAchievements: AchievementPayload[];
  starMilestoneTicketGranted?: boolean;
  starMilestoneThreshold?: number;
  remainingTickets?: number;
  gameMode?: string;
  stageId?: number;
  gimmickType?: string;
}

export type TimingTier =
  | "timeMaster"
  | "gold"
  | "silver"
  | "bronze"
  | "participant"
  | "unranked";

export interface LeaderboardEntryPayload {
  rank: number;
  userId: string;
  scoreMs: number;
  achievedAtUnixMs: number;
  tier: TimingTier;
  equippedTitle?: string;
}

export interface LeaderboardPayload {
  entries: LeaderboardEntryPayload[];
  generatedAtUnixMs: number;
  seasonId: string;
  seasonEndsAtUnixMs: number;
}

export interface PlayerStatePayload {
  dayId: string;
  remainingTickets: number;
  dailyBaseTickets: number;
  shareBonusTicketsGrantedToday: number;
  seasonId: string;
  seasonEndsAtUnixMs: number;
  personalBestScoreMs?: number;
  leaderboardRank?: number;
  weeklyPoints: number;
  weeklyPointRank?: number;
  monthlyPoints: number;
  monthlyPointRank?: number;
  alltimePoints: number;
  alltimePointRank?: number;
  tier: TimingTier;
  equippedTitle?: string;
}

export interface AchievementProfilePayload {
  unlockedAchievements: AchievementPayload[];
  equippedAchievementId?: string;
  equippedTitle?: string;
  totalRoundsPlayed: number;
}

export interface BootstrapPayload {
  playerState: PlayerStatePayload;
  leaderboard: LeaderboardPayload;
  achievementProfile: AchievementProfilePayload;
  dailyChallenge: DailyChallengePayload;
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
  shareBonusTicketsGrantedToday: number;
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
  achievementProfile: AchievementProfilePayload;
  titleEquipped: TitleEquippedPayload;
  error: ErrorPayload;
}

export type ServerMessageType = keyof ServerMessagePayloads;

export function isProtocolEnvelope(value: unknown): value is ProtocolEnvelope {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<ProtocolEnvelope>;
  return typeof candidate.type === "string" && "payload" in candidate;
}
