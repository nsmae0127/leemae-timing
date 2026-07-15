namespace Timing.Server.Leaderboard;

public sealed class InMemoryPointLedgerRepository : IPointLedgerRepository
{
    private readonly object _lock = new();
    private readonly Dictionary<(string DayId, string UserId), PointLedgerEntry> _dailyRankingAwards = new();

    public Task<bool> TryRecordDailyRankingAwardAsync(
        PointLedgerEntry entry,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();

        lock (_lock)
        {
            return Task.FromResult(_dailyRankingAwards.TryAdd((entry.DayId, entry.UserId), entry));
        }
    }

    public Task<PointLedgerEntry?> GetDailyRankingAwardAsync(
        string dayId,
        string userId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            return Task.FromResult(
                _dailyRankingAwards.GetValueOrDefault((dayId, userId)));
        }
    }
}
