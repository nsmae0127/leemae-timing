using Timing.Server.Game;

namespace Timing.Server.Progression;

public sealed class InMemoryStageProgressRepository(StageCatalog stageCatalog) : IStageProgressRepository
{
    private readonly object _lock = new();
    private readonly Dictionary<(string UserId, int StageId), StageProgressEntry> _entries = new();

    public Task InitializeLeaderboardAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    public Task<StageLeaderboardPage> GetLeaderboardAsync(
        string currentUserId, int offset, int limit, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            var ordered = _entries.Keys.Select(key => key.UserId).Distinct(StringComparer.Ordinal)
                .Select(user => (UserId: user, StageId: stageCatalog.GetHighestUnlockedStageId(CreateProfile(user))))
                .OrderByDescending(entry => entry.StageId).ThenBy(entry => entry.UserId, StringComparer.Ordinal)
                .ToList();
            var entries = ordered.Select(entry => new StageLeaderboardEntry(
                ordered.Count(other => other.StageId > entry.StageId) + 1, entry.UserId, entry.StageId)).ToList();
            var player = entries.Find(entry => entry.UserId == currentUserId);
            return Task.FromResult(new StageLeaderboardPage(entries.Skip(offset).Take(limit).ToList(), player?.Rank, player?.HighestUnlockedStageId));
        }
    }

    public Task<StageProgressProfile> GetAsync(
        string userId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            return Task.FromResult(CreateProfile(userId));
        }
    }

    public Task<StageProgressProfile> RecordResultAsync(
        string userId,
        int stageId,
        int stars,
        double scoreMs,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (stars is < 0 or > 3 || !double.IsFinite(scoreMs) || scoreMs < 0)
        {
            throw new ArgumentOutOfRangeException(nameof(stars), "Stage result values are invalid.");
        }

        lock (_lock)
        {
            var key = (userId, stageId);
            if (_entries.TryGetValue(key, out var existing))
            {
                _entries[key] = existing with
                {
                    MaxStars = Math.Max(existing.MaxStars, stars),
                    BestScoreMs = existing.BestScoreMs.HasValue
                        ? Math.Min(existing.BestScoreMs.Value, scoreMs)
                        : scoreMs,
                };
            }
            else
            {
                _entries[key] = new StageProgressEntry(stageId, stars, scoreMs);
            }

            return Task.FromResult(CreateProfile(userId));
        }
    }

    private StageProgressProfile CreateProfile(string userId) =>
        new(_entries
            .Where(pair => string.Equals(pair.Key.UserId, userId, StringComparison.Ordinal))
            .Select(pair => pair.Value)
            .OrderBy(entry => entry.StageId)
            .ToList());
}
