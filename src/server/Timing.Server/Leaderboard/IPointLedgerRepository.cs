namespace Timing.Server.Leaderboard;

public interface IPointLedgerRepository
{
    Task<bool> TryRecordDailyRankingAwardAsync(
        PointLedgerEntry entry,
        CancellationToken cancellationToken);

    Task<PointLedgerEntry?> GetDailyRankingAwardAsync(
        string dayId,
        string userId,
        CancellationToken cancellationToken);
}

public sealed record PointLedgerEntry(
    string DayId,
    string UserId,
    int Rank,
    int Points,
    string Reason,
    string DailyLeaderboardId,
    string WeeklyLeaderboardId,
    string MonthlyLeaderboardId,
    string AlltimeLeaderboardId,
    long AwardedAtUnixMs);

public static class PointLedgerReasons
{
    public const string DailyRankingSettlement = "daily_ranking_settlement";
}

public sealed class PointLedgerUnavailableException(string message, Exception? innerException = null)
    : Exception(message, innerException);
