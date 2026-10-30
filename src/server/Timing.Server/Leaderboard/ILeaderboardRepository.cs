namespace Timing.Server.Leaderboard;

public interface ILeaderboardRepository
{
    Task<LeaderboardSubmission> SubmitScoreAsync(
        string seasonId,
        string userId,
        double scoreMs,
        CancellationToken cancellationToken);

    Task<IReadOnlyList<LeaderboardEntry>> GetTopAsync(
        string seasonId,
        int limit,
        CancellationToken cancellationToken);

    Task<IReadOnlyList<LeaderboardEntry>> GetPageAsync(
        string seasonId,
        int offset,
        int limit,
        CancellationToken cancellationToken);

    Task<LeaderboardStanding?> GetPlayerStandingAsync(
        string seasonId,
        string userId,
        CancellationToken cancellationToken);

    Task IncrementPointsAsync(
        string seasonId,
        string userId,
        double points,
        CancellationToken cancellationToken);

    Task<bool> IncrementPointsOnceAsync(
        string seasonId,
        string userId,
        double points,
        string operationId,
        CancellationToken cancellationToken);

    Task<bool> TryAcquireSettlementLockAsync(
        string dayId,
        CancellationToken cancellationToken);

    Task ReleaseSettlementLockAsync(
        string dayId,
        CancellationToken cancellationToken);
}

public sealed record LeaderboardSubmission(
    bool IsPersonalBest,
    int Rank,
    long AchievedAtUnixMs,
    int? PreviousRank = null);

public sealed record LeaderboardEntry(
    int Rank,
    string UserId,
    double ScoreMs,
    long AchievedAtUnixMs);

public sealed record LeaderboardStanding(
    int Rank,
    double ScoreMs,
    long AchievedAtUnixMs);

public sealed class LeaderboardUnavailableException(string message, Exception? innerException = null)
    : Exception(message, innerException);
