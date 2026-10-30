namespace Timing.Server.Leaderboard;

public sealed class InMemoryLeaderboardRepository(TimeProvider timeProvider) : ILeaderboardRepository
{
    private readonly object _lock = new();
    private readonly Dictionary<(string SeasonId, string UserId), StoredScore> _scores = new();
    private readonly HashSet<string> _settlementLocks = new(StringComparer.Ordinal);
    private readonly HashSet<(string SeasonId, string OperationId)> _pointOperations = new();

    public Task<LeaderboardSubmission> SubmitScoreAsync(
        string seasonId,
        string userId,
        double scoreMs,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            var key = (seasonId, userId);
            var isPersonalBest = !_scores.TryGetValue(key, out var existing) || scoreMs < existing.ScoreMs;
            int? previousRank = existing is null ? null :
                GetOrderedScores(seasonId).FindIndex(entry => entry.UserId == userId) + 1;
            if (isPersonalBest)
            {
                existing = new StoredScore(scoreMs, timeProvider.GetUtcNow().ToUnixTimeMilliseconds());
                _scores[key] = existing;
            }

            var ordered = GetOrderedScores(seasonId);
            var rank = ordered.FindIndex(entry => entry.UserId == userId) + 1;
            return Task.FromResult(new LeaderboardSubmission(isPersonalBest, rank, existing!.AchievedAtUnixMs, previousRank));
        }
    }

    public Task<IReadOnlyList<LeaderboardEntry>> GetTopAsync(
        string seasonId,
        int limit,
        CancellationToken cancellationToken) =>
        GetPageAsync(seasonId, 0, limit, cancellationToken);

    public Task<IReadOnlyList<LeaderboardEntry>> GetPageAsync(
        string seasonId,
        int offset,
        int limit,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            IReadOnlyList<LeaderboardEntry> result = GetOrderedScores(seasonId)
                .Skip(offset)
                .Take(limit)
                .Select((entry, index) => new LeaderboardEntry(
                    offset + index + 1,
                    entry.UserId,
                    entry.Score.ScoreMs,
                    entry.Score.AchievedAtUnixMs))
                .ToList();
            return Task.FromResult(result);
        }
    }

    public Task<LeaderboardStanding?> GetPlayerStandingAsync(
        string seasonId,
        string userId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            if (!_scores.TryGetValue((seasonId, userId), out var score))
            {
                return Task.FromResult<LeaderboardStanding?>(null);
            }

            var ordered = GetOrderedScores(seasonId);
            var rank = ordered.FindIndex(entry => entry.UserId == userId) + 1;
            return Task.FromResult<LeaderboardStanding?>(new LeaderboardStanding(
                rank,
                score.ScoreMs,
                score.AchievedAtUnixMs));
        }
    }

    public Task IncrementPointsAsync(
        string seasonId,
        string userId,
        double points,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            var key = (seasonId, userId);
            if (_scores.TryGetValue(key, out var existing))
            {
                _scores[key] = new StoredScore(existing.ScoreMs + points, existing.AchievedAtUnixMs);
            }
            else
            {
                _scores[key] = new StoredScore(points, timeProvider.GetUtcNow().ToUnixTimeMilliseconds());
            }
        }

        return Task.CompletedTask;
    }

    public Task<bool> IncrementPointsOnceAsync(
        string seasonId,
        string userId,
        double points,
        string operationId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            if (!_pointOperations.Add((seasonId, operationId)))
            {
                return Task.FromResult(false);
            }

            var key = (seasonId, userId);
            if (_scores.TryGetValue(key, out var existing))
            {
                _scores[key] = new StoredScore(existing.ScoreMs + points, existing.AchievedAtUnixMs);
            }
            else
            {
                _scores[key] = new StoredScore(
                    points,
                    timeProvider.GetUtcNow().ToUnixTimeMilliseconds());
            }

            return Task.FromResult(true);
        }
    }

    public Task<bool> TryAcquireSettlementLockAsync(
        string dayId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            return Task.FromResult(_settlementLocks.Add(dayId));
        }
    }

    public Task ReleaseSettlementLockAsync(
        string dayId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            _settlementLocks.Remove(dayId);
        }

        return Task.CompletedTask;
    }

    private List<(string UserId, StoredScore Score)> GetOrderedScores(string seasonId)
    {
        var isPoints = seasonId.Contains("points", StringComparison.OrdinalIgnoreCase);
        var query = _scores
            .Where(entry => entry.Key.SeasonId == seasonId)
            .Select(entry => (entry.Key.UserId, Score: entry.Value));

        return isPoints
            ? query
                .OrderByDescending(entry => entry.Score.ScoreMs)
                .ThenBy(entry => entry.Score.AchievedAtUnixMs)
                .ThenBy(entry => entry.UserId, StringComparer.Ordinal)
                .ToList()
            : query
                .OrderBy(entry => entry.Score.ScoreMs)
                .ThenBy(entry => entry.Score.AchievedAtUnixMs)
                .ThenBy(entry => entry.UserId, StringComparer.Ordinal)
                .ToList();
    }

    private sealed record StoredScore(double ScoreMs, long AchievedAtUnixMs);
}
