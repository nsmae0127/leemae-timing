namespace Timing.Server.Achievements;

public interface IAchievementRepository
{
    Task<AchievementRecording> RecordRoundAsync(
        string userId,
        AchievementRoundMetrics metrics,
        IReadOnlyList<string> candidateAchievementIds,
        CancellationToken cancellationToken);

    Task<AchievementProfile> GetProfileAsync(string userId, CancellationToken cancellationToken);

    Task<bool> EquipTitleAsync(
        string userId,
        string achievementId,
        CancellationToken cancellationToken);

    Task<IReadOnlyDictionary<string, string>> GetEquippedAchievementIdsAsync(
        IReadOnlyList<string> userIds,
        CancellationToken cancellationToken);
}

public sealed record AchievementRecording(
    int TotalRoundsPlayed,
    IReadOnlyList<UnlockedAchievement> NewlyUnlocked);

public sealed record AchievementProfile(
    int TotalRoundsPlayed,
    IReadOnlyList<UnlockedAchievement> Unlocked,
    string? EquippedAchievementId);

public sealed record UnlockedAchievement(string Id, long UnlockedAtUnixMs);

public sealed record AchievementRoundMetrics(
    double ScoreMs,
    double ElapsedMs,
    string? GameMode,
    int? StageId,
    bool StageCleared,
    string? GimmickType = null,
    int StageStars = 0,
    bool IsRankedAttempt = true);

public sealed class AchievementStoreUnavailableException(string message, Exception? innerException = null)
    : Exception(message, innerException);
