namespace Timing.Server.Observability;

/// <summary>
/// Accepts privacy-preserving product analytics without adding I/O to gameplay paths.
/// Implementations must not throw or wait for a remote dependency from these methods.
/// </summary>
public interface IGameAnalyticsRecorder
{
    void AuthenticationSucceeded(string dayId, string userId);

    void AuthenticationFailed(string dayId, string reason);

    void RoundStarted(GameAnalyticsRoundStartedRecord record);

    void RoundCompleted(GameAnalyticsRoundCompletedRecord record);

    void RoundEnriched(GameAnalyticsRoundEnrichedRecord record);

    void ProgressSnapshot(GameAnalyticsProgressSnapshotRecord record);

    void ShareRewardClaim(string dayId, string status, int ticketsGranted = 0);

    void AdRewardClaim(string dayId, string status);
}

/// <summary>
/// Server-authoritative dimensions known when a round is accepted.
/// </summary>
public sealed record GameAnalyticsRoundStartedRecord(
    string DayId,
    string UserId,
    string GameMode,
    int? StageId,
    string? GimmickType,
    bool IsRankedAttempt,
    bool TicketConsumed);

/// <summary>
/// Server-authoritative dimensions and measurements known after a valid stop.
/// </summary>
public sealed record GameAnalyticsRoundCompletedRecord(
    string DayId,
    string UserId,
    string GameMode,
    int? StageId,
    string? GimmickType,
    bool IsRankedAttempt,
    double ScoreMs,
    double ElapsedMs,
    int TargetDurationMs,
    double? NetworkRoundTripMs);

/// <summary>
/// Best-effort progression and leaderboard dimensions known after durable
/// round post-processing. Core completion analytics is emitted separately so
/// cancellation or a dependency failure cannot turn a valid stop into a false
/// abandonment.
/// </summary>
public sealed record GameAnalyticsRoundEnrichedRecord(
    string DayId,
    string UserId,
    string GameMode,
    int? StageId,
    string? Tier,
    int? Stars,
    bool StageCleared,
    bool LeaderboardRecorded,
    bool IsPersonalBest,
    bool StarMilestoneTicketGranted);

/// <summary>
/// Privacy-preserving daily progression snapshot. Reached stage identifiers are
/// converted into per-stage HyperLogLogs, so duplicate bootstraps and later
/// progress on the same Korean day do not overcount a player.
/// </summary>
public sealed record GameAnalyticsProgressSnapshotRecord(
    string DayId,
    string UserId,
    IReadOnlyCollection<int> ReachedStageIds);
