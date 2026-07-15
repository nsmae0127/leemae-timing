namespace Timing.Server.Progression;

public interface IStageProgressRepository
{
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
