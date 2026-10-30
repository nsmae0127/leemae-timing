namespace Timing.Server.Progression;

public interface IStageProgressRepository
{
    Task InitializeLeaderboardAsync(CancellationToken cancellationToken);

    Task<StageLeaderboardPage> GetLeaderboardAsync(
        string currentUserId, int offset, int limit, CancellationToken cancellationToken);

    Task<StageProgressProfile> GetAsync(
        string userId,
        CancellationToken cancellationToken);

    Task<StageProgressProfile> RecordResultAsync(
        string userId,
        int stageId,
        int stars,
        double scoreMs,
        CancellationToken cancellationToken);
}

public sealed record StageLeaderboardEntry(int Rank, string UserId, int HighestUnlockedStageId);
public sealed record StageLeaderboardPage(
    IReadOnlyList<StageLeaderboardEntry> Entries, int? PlayerRank, int? PlayerHighestUnlockedStageId);

public sealed record StageProgressEntry(
    int StageId,
    int MaxStars,
    double? BestScoreMs);

public sealed record StageProgressProfile(
    IReadOnlyList<StageProgressEntry> Stages)
{
    public int TotalStars => Stages.Sum(stage => stage.MaxStars);
}

public sealed class StageProgressStoreUnavailableException(
    string message,
    Exception? innerException = null) : Exception(message, innerException);
