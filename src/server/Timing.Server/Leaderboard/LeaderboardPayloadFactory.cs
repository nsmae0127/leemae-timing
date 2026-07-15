using Timing.Contracts;
using Timing.Server.Achievements;
using Timing.Server.Progression;

namespace Timing.Server.Leaderboard;

public sealed class LeaderboardPayloadFactory(
    TimeProvider timeProvider,
    IAchievementRepository achievementRepository,
    AchievementCatalog achievementCatalog,
    TimingTierEvaluator tierEvaluator,
    ILogger<LeaderboardPayloadFactory> logger)
{
    public async Task<LeaderboardPayload> CreateAsync(
        string leaderboardId,
        long seasonEndsAtUnixMs,
        IReadOnlyList<LeaderboardEntry> entries,
        CancellationToken cancellationToken)
        => await CreateAsync(
            leaderboardId,
            seasonEndsAtUnixMs,
            entries,
            currentUserId: null,
            cancellationToken);

    public async Task<LeaderboardPayload> CreateAsync(
        string leaderboardId,
        long seasonEndsAtUnixMs,
        IReadOnlyList<LeaderboardEntry> entries,
        string? currentUserId,
        CancellationToken cancellationToken)
    {
        var equippedIds = await GetEquippedAchievementIdsBestEffortAsync(entries, cancellationToken);

        return new LeaderboardPayload
        {
            Entries = entries.Select(entry => new LeaderboardEntryPayload
            {
                Rank = entry.Rank,
                UserId = PlayerDisplayName.Create(entry.UserId).PublicId,
                DisplayName = PlayerDisplayName.Create(entry.UserId).DisplayName,
                IsCurrentUser = string.Equals(
                    entry.UserId,
                    currentUserId,
                    StringComparison.Ordinal),
                ScoreMs = entry.ScoreMs,
                AchievedAtUnixMs = entry.AchievedAtUnixMs,
                Tier = tierEvaluator.Evaluate(entry.ScoreMs),
                EquippedTitle = equippedIds.TryGetValue(entry.UserId, out var achievementId) &&
                    achievementCatalog.TryGet(achievementId, out var definition)
                        ? definition.Title
                        : null,
            }).ToList(),
            GeneratedAtUnixMs = timeProvider.GetUtcNow().ToUnixTimeMilliseconds(),
            SeasonId = leaderboardId,
            SeasonEndsAtUnixMs = seasonEndsAtUnixMs,
        };
    }

    private async Task<IReadOnlyDictionary<string, string>> GetEquippedAchievementIdsBestEffortAsync(
        IReadOnlyList<LeaderboardEntry> entries,
        CancellationToken cancellationToken)
    {
        try
        {
            return await achievementRepository.GetEquippedAchievementIdsAsync(
                entries.Select(entry => entry.UserId).ToList(),
                cancellationToken);
        }
        catch (AchievementStoreUnavailableException exception)
        {
            logger.LogWarning(exception, "Leaderboard title query failed");
            return new Dictionary<string, string>();
        }
    }
}
