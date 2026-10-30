// Authoritative C# representation of the WebSocket JSON protocol.
#nullable enable
using System.Collections.Generic;

namespace Timing.Contracts
{

    public static class ProtocolConstants
    {
        public const int Version = 2;
        public const int MaximumMessageBytes = 16 * 1024;
    }

    public static class MessageTypes
    {
        public const string Hello = "hello";
        public const string Authenticate = "authenticate";
        public const string Authenticated = "authenticated";
        public const string Ping = "ping";
        public const string Pong = "pong";
        public const string LatencyProbe = "latencyProbe";
        public const string LatencyProbeAck = "latencyProbeAck";
        public const string StartRound = "startRound";
        public const string RoundStarted = "roundStarted";
        public const string StopRound = "stopRound";
        public const string RoundResult = "roundResult";
        public const string GetLeaderboard = "getLeaderboard";
        public const string Leaderboard = "leaderboard";
        public const string GetPlayerState = "getPlayerState";
        public const string PlayerState = "playerState";
        public const string GetBootstrap = "getBootstrap";
        public const string Bootstrap = "bootstrap";
        public const string ClaimShareReward = "claimShareReward";
        public const string ShareRewardGranted = "shareRewardGranted";
        public const string ClaimAdReward = "claimAdReward";
        public const string AdRewardGranted = "adRewardGranted";
        public const string GetAchievementProfile = "getAchievementProfile";
        public const string AchievementProfile = "achievementProfile";
        public const string EquipTitle = "equipTitle";
        public const string TitleEquipped = "titleEquipped";
        public const string Error = "error";
    }

    public static class ProtocolErrorCodes
    {
        public const string InvalidMessage = "invalidMessage";
        public const string UnknownMessageType = "unknownMessageType";
        public const string RoundAlreadyActive = "roundAlreadyActive";
        public const string RoundNotStarted = "roundNotStarted";
        public const string RoundNotActive = "roundNotActive";
        public const string RoundIdMismatch = "roundIdMismatch";
        public const string RoundExpired = "roundExpired";
        public const string RoundCoordinationUnavailable = "roundCoordinationUnavailable";
        public const string InvalidLeaderboardLimit = "invalidLeaderboardLimit";
        public const string InvalidLeaderboardOffset = "invalidLeaderboardOffset";
        public const string LeaderboardUnavailable = "leaderboardUnavailable";
        public const string TicketsUnavailable = "ticketsUnavailable";
        public const string NoTicketsRemaining = "noTicketsRemaining";
        public const string InvalidShareRewardClaim = "invalidShareRewardClaim";
        public const string ShareAlreadyClaimed = "shareAlreadyClaimed";
        public const string ShareRequiresNoTickets = "shareRequiresNoTickets";
        public const string ShareBonusLimitReached = "shareBonusLimitReached";
        public const string InvalidAdRewardClaim = "invalidAdRewardClaim";
        public const string AdRequiresNoTickets = "adRequiresNoTickets";
        public const string AdBonusLimitReached = "adBonusLimitReached";
        public const string AchievementsUnavailable = "achievementsUnavailable";
        public const string AchievementNotUnlocked = "achievementNotUnlocked";
        public const string ProgressionUnavailable = "progressionUnavailable";
        public const string StageLocked = "stageLocked";
    }

    public static class TimingTiers
    {
        public const string TimeMaster = "timeMaster";
        public const string Gold = "gold";
        public const string Silver = "silver";
        public const string Bronze = "bronze";
        public const string Participant = "participant";
        public const string Unranked = "unranked";
    }

    public sealed class ProtocolEnvelope<TPayload>
    {
        public string Type { get; set; } = string.Empty;

        public string? RequestId { get; set; }

        public long SentAtUnixMs { get; set; }

        public TPayload? Payload { get; set; }
    }

    public sealed class HelloPayload
    {
        public int ProtocolVersion { get; set; }

        public long ServerTimeUnixMs { get; set; }
    }

    public sealed class AuthenticatePayload
    {
        public string Token { get; set; } = string.Empty;

        public bool IosRewardTickets { get; set; }
    }

    public sealed class AuthenticatedPayload
    {
        public string UserId { get; set; } = string.Empty;

        public string SessionId { get; set; } = string.Empty;
    }

    public sealed class PingPayload
    {
        public long ClientTimeUnixMs { get; set; }
    }

    public sealed class PongPayload
    {
        public long ClientTimeUnixMs { get; set; }

        public long ServerReceivedAtUnixMs { get; set; }

        public long ServerSentAtUnixMs { get; set; }
    }

    public sealed class LatencyProbePayload
    {
        public string ProbeId { get; set; } = string.Empty;

        public long ServerSentAtUnixMs { get; set; }
    }

    public sealed class LatencyProbeAckPayload
    {
        public string ProbeId { get; set; } = string.Empty;
    }

    public sealed class StartRoundPayload
    {
        public string? GameMode { get; set; }
        public int? StageId { get; set; }
    }

    public sealed class RoundStartedPayload
    {
        public string RoundId { get; set; } = string.Empty;

        public int TargetDurationMs { get; set; }

        public long StartedAtUnixMs { get; set; }

        public string SeasonId { get; set; } = string.Empty;

        public int RemainingTickets { get; set; }

        public string? GameMode { get; set; }

        public int? StageId { get; set; }

        public int BlindStartMs { get; set; } = 3000;

        public string GimmickType { get; set; } = DailyGimmickTypes.None;

        public int GimmickStartMs { get; set; } = 3000;

        public bool IsRankedAttempt { get; set; }
    }

    public sealed class StopRoundPayload
    {
        public string RoundId { get; set; } = string.Empty;
    }

    public sealed class RoundResultPayload
    {
        public string RoundId { get; set; } = string.Empty;

        public int TargetDurationMs { get; set; }

        public double ElapsedMs { get; set; }

        public double RawElapsedMs { get; set; }

        public double LatencyCompensationMs { get; set; }

        public double? NetworkRoundTripMs { get; set; }

        public double ScoreMs { get; set; }

        public bool IsPerfect { get; set; }

        public long StoppedAtUnixMs { get; set; }

        public bool LeaderboardRecorded { get; set; }

        public bool IsPersonalBest { get; set; }

        public int? LeaderboardRank { get; set; }

        public int? PreviousLeaderboardRank { get; set; }

        public int? LeaderboardRankDelta { get; set; }

        public string SeasonId { get; set; } = string.Empty;

        public string Tier { get; set; } = TimingTiers.Unranked;

        public bool AchievementsRecorded { get; set; }

        public int TotalRoundsPlayed { get; set; }

        public List<AchievementPayload> NewAchievements { get; set; } = new();

        public bool StarMilestoneTicketGranted { get; set; }

        public int? StarMilestoneThreshold { get; set; }

        public int? RemainingTickets { get; set; }

        public string? GameMode { get; set; }

        public int? StageId { get; set; }

        public string? GimmickType { get; set; }

        public bool IsRankedAttempt { get; set; }

        public int? StageStars { get; set; }

        public int? StageMaxStars { get; set; }

        public StageProgressPayload? StageProgress { get; set; }
    }

    public sealed class GetLeaderboardPayload
    {
        public int? Limit { get; set; }
        public string? LeaderboardId { get; set; }
        public int? Offset { get; set; }
        public bool Live { get; set; }
        public bool PreviousPeriod { get; set; }
        public string? KnownRevision { get; set; }
    }

    public sealed class LeaderboardPayload
    {
        public bool? Live { get; set; }
        public bool? PreviousPeriod { get; set; }
        public bool? Unchanged { get; set; }
        public string? Revision { get; set; }
        public int? RefreshAfterMs { get; set; }
        public long? PeriodStartsAtUnixMs { get; set; }
        public string? DayId { get; set; }
        public string? ComparisonDayId { get; set; }
        public string? RankChangeBasis { get; set; }
        public int? CurrentPlayerRank { get; set; }
        public double? CurrentPlayerScore { get; set; }
        public int? CurrentPlayerPreviousRank { get; set; }
        public int? CurrentPlayerRankDelta { get; set; }
        public bool? CurrentPlayerIsNew { get; set; }
        public List<LeaderboardEntryPayload> Entries { get; set; } = new();
        public int Offset { get; set; }
        public int? NextOffset { get; set; }
        public int? CurrentPlayerStageRank { get; set; }
        public int? CurrentPlayerStageNumber { get; set; }

        public long GeneratedAtUnixMs { get; set; }

        public string SeasonId { get; set; } = string.Empty;

        public long SeasonEndsAtUnixMs { get; set; }
    }

    public sealed class LeaderboardEntryPayload
    {
        public int? PreviousRank { get; set; }
        public int? RankDelta { get; set; }
        public bool? IsNew { get; set; }
        public int? StageNumber { get; set; }
        public int Rank { get; set; }

        public string UserId { get; set; } = string.Empty;

        public string DisplayName { get; set; } = string.Empty;

        public bool IsCurrentUser { get; set; }

        public double ScoreMs { get; set; }

        public long AchievedAtUnixMs { get; set; }

        public string Tier { get; set; } = TimingTiers.Unranked;

        public string? EquippedTitle { get; set; }
    }

    public sealed class GetPlayerStatePayload
    {
    }

    public sealed class GetBootstrapPayload
    {
        public int? LeaderboardLimit { get; set; }
        public string? LeaderboardId { get; set; }
    }

    public sealed class BootstrapPayload
    {
        public PlayerStatePayload PlayerState { get; set; } = new PlayerStatePayload();

        public LeaderboardPayload Leaderboard { get; set; } = new LeaderboardPayload();

        public DailyRankingPointPolicyPayload DailyRankingPointPolicy { get; set; } =
            new DailyRankingPointPolicyPayload();

        public AchievementProfilePayload AchievementProfile { get; set; } =
            new AchievementProfilePayload();

        public DailyChallengePayload DailyChallenge { get; set; } = new DailyChallengePayload();

        public DailyChallengePayload NextDailyChallenge { get; set; } = new DailyChallengePayload();

        public StageProgressPayload StageProgress { get; set; } = new StageProgressPayload();
    }

    public sealed class DailyRankingPointPolicyPayload
    {
        public int TopEligibleRank { get; set; }

        public List<DailyRankingPointBandPayload> Bands { get; set; } =
            new List<DailyRankingPointBandPayload>();

        public RankingPointSettlementPayload Settlement { get; set; } =
            new RankingPointSettlementPayload();
    }

    public sealed class DailyRankingPointBandPayload
    {
        public int RankFrom { get; set; }

        public int? RankTo { get; set; }

        public int Points { get; set; }
    }

    public sealed class RankingPointSettlementPayload
    {
        public string SourceLeaderboard { get; set; } = string.Empty;

        public string Timing { get; set; } = string.Empty;

        public string ScoreSelection { get; set; } = string.Empty;

        public string SourceTieBreak { get; set; } = string.Empty;

        public string TargetTieBreak { get; set; } = string.Empty;

        public List<string> TargetLeaderboards { get; set; } = new List<string>();
    }

    public static class DailyGimmickTypes
    {
        public const string None = "None";
        public const string Blind = "DailyBlind";
        public const string Shake = "DailyShake";
        public const string Glitch = "DailyGlitch";
        public const string Pulse = "DailyPulse";
    }

    public sealed class DailyChallengePayload
    {
        public string DayId { get; set; } = string.Empty;

        public int TargetDurationMs { get; set; }

        public int BlindStartMs { get; set; }

        public int GimmickStartMs { get; set; }

        public string GimmickType { get; set; } = DailyGimmickTypes.None;

        public string Title { get; set; } = string.Empty;

        public string Description { get; set; } = string.Empty;
    }

    public sealed class PlayerStatePayload
    {
        public bool StageLeaderboardEnabled { get; set; }
        public string DayId { get; set; } = string.Empty;

        public int RemainingTickets { get; set; }

        public int DailyBaseTickets { get; set; }

        public int ShareBonusTicketsGrantedToday { get; set; }

        public bool ShareRewardEnabled { get; set; }

        public int AdBonusTicketsGrantedToday { get; set; }

        public int MaximumAdBonusTickets { get; set; }

        public bool AdRewardEnabled { get; set; }

        public string? AdRewardAdGroupId { get; set; }

        public StoryInterstitialAdPolicyPayload StoryInterstitialAd { get; set; } = new();

        public int RankedAttemptsRemaining { get; set; }

        public string SeasonId { get; set; } = string.Empty;

        public long SeasonEndsAtUnixMs { get; set; }

        public double? PersonalBestScoreMs { get; set; }

        public int? LeaderboardRank { get; set; }

        public double WeeklyPoints { get; set; }

        public int? WeeklyPointRank { get; set; }

        public double MonthlyPoints { get; set; }

        public int? MonthlyPointRank { get; set; }

        public double AlltimePoints { get; set; }

        public int? AlltimePointRank { get; set; }

        public string Tier { get; set; } = TimingTiers.Unranked;

        public string? EquippedTitle { get; set; }

        public string DisplayName { get; set; } = string.Empty;
    }

    public sealed class StoryInterstitialAdPolicyPayload
    {
        public bool Enabled { get; set; }

        public string? AdGroupId { get; set; }

        public int FirstEligibleTransition { get; set; }

        public int TransitionInterval { get; set; }

        public int MaximumImpressionsPerDay { get; set; }

        public int MinimumIntervalSeconds { get; set; }

        public int RewardedAdSuppressionSeconds { get; set; }
    }

    public sealed class StageProgressPayload
    {
        public int TotalStars { get; set; }

        public int HighestUnlockedStageId { get; set; }

        public List<StageProgressEntryPayload> Stages { get; set; } = new();
    }

    public sealed class StageProgressEntryPayload
    {
        public int StageId { get; set; }

        public int MaxStars { get; set; }

        public double? BestScoreMs { get; set; }
    }

    public sealed class ClaimShareRewardPayload
    {
        public string Source { get; set; } = string.Empty;

        public string DayId { get; set; } = string.Empty;

        public string ClaimId { get; set; } = string.Empty;

        public string ReceiptToken { get; set; } = string.Empty;

        public int RewardAmount { get; set; }

        public string RewardUnit { get; set; } = string.Empty;
    }

    public sealed class ShareRewardGrantedPayload
    {
        public string DayId { get; set; } = string.Empty;

        public int RemainingTickets { get; set; }

        public int TicketsGranted { get; set; }

        public int ShareBonusTicketsGrantedToday { get; set; }
    }

    public sealed class ClaimAdRewardPayload
    {
        public string DayId { get; set; } = string.Empty;

        public string ClaimId { get; set; } = string.Empty;

        public string ReceiptToken { get; set; } = string.Empty;

        public string AdGroupId { get; set; } = string.Empty;

        public int RewardAmount { get; set; }

        public string RewardUnit { get; set; } = string.Empty;
    }

    public sealed class AdRewardGrantedPayload
    {
        public string DayId { get; set; } = string.Empty;

        public int RemainingTickets { get; set; }

        public int AdBonusTicketsGrantedToday { get; set; }
    }

    public sealed class GetAchievementProfilePayload
    {
    }

    public sealed class AchievementProfilePayload
    {
        public List<AchievementPayload> UnlockedAchievements { get; set; } = new();

        public string? EquippedAchievementId { get; set; }

        public string? EquippedTitle { get; set; }

        public int TotalRoundsPlayed { get; set; }
    }

    public sealed class AchievementPayload
    {
        public string Id { get; set; } = string.Empty;

        public string Title { get; set; } = string.Empty;

        public string Description { get; set; } = string.Empty;

        public long UnlockedAtUnixMs { get; set; }
    }

    public sealed class EquipTitlePayload
    {
        public string AchievementId { get; set; } = string.Empty;
    }

    public sealed class TitleEquippedPayload
    {
        public string AchievementId { get; set; } = string.Empty;

        public string Title { get; set; } = string.Empty;
    }

    public sealed class ErrorPayload
    {
        public string Code { get; set; } = string.Empty;

        public string Message { get; set; } = string.Empty;
    }

    public sealed class HealthStatusResponse
    {
        public string Status { get; set; } = string.Empty;

        public long CheckedAtUnixMs { get; set; }

        public string? Dependency { get; set; }

        public string ReleaseId { get; set; } = string.Empty;

        public bool ShareRewardEnabled { get; set; }

        public bool AdRewardEnabled { get; set; }

        public bool StoryInterstitialAdEnabled { get; set; }

        public int? DailyBaseTickets { get; set; }

        public int? MaximumAdBonusTickets { get; set; }

        public int? MaximumConnectionsPerUser { get; set; }
    }
}
