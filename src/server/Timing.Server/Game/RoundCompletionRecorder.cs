using Timing.Contracts;
using Timing.Server.Achievements;
using Timing.Server.Leaderboard;
using Timing.Server.Progression;
using Timing.Server.Tickets;

namespace Timing.Server.Game;

public sealed class RoundCompletionRecorder(
    ILeaderboardRepository leaderboardRepository,
    IAchievementRepository achievementRepository,
    AchievementCatalog achievementCatalog,
    AchievementProtocolMapper achievementProtocolMapper,
    StageCatalog stageCatalog,
    TimingTierEvaluator tierEvaluator,
    IPlayTicketRepository ticketRepository,
    ILogger<RoundCompletionRecorder> logger)
{
    private const int StarMilestoneStep = 10;

    private readonly int[] starMilestoneThresholds = CreateStarMilestoneThresholds(
        stageCatalog.TotalPossibleStars);

    public async Task RecordAsync(
        RoundResultPayload resultPayload,
        string userId,
        GameCalendarSnapshot calendar,
        CancellationToken cancellationToken)
    {
        resultPayload.Tier = tierEvaluator.Evaluate(resultPayload.ScoreMs);

        var leaderboardSubmissionTask = CreateLeaderboardSubmissionTask(
            resultPayload,
            userId,
            calendar,
            cancellationToken);
        var achievementRecordingTask = TryRecordAchievementsAsync(
            resultPayload,
            userId,
            cancellationToken);
        await Task.WhenAll(leaderboardSubmissionTask, achievementRecordingTask);

        if (leaderboardSubmissionTask.Result is { } submission)
        {
            resultPayload.LeaderboardRecorded = true;
            resultPayload.IsPersonalBest = submission.IsPersonalBest;
            resultPayload.LeaderboardRank = submission.Rank;
        }

        if (achievementRecordingTask.Result is { } recording)
        {
            resultPayload.AchievementsRecorded = true;
            resultPayload.TotalRoundsPlayed = recording.TotalRoundsPlayed;
            resultPayload.NewAchievements = recording.NewlyUnlocked
                .Select(achievementProtocolMapper.ToPayload)
                .ToList();
        }

        await TryGrantStageStarMilestoneTicketAsync(
            resultPayload,
            userId,
            calendar,
            cancellationToken);
    }

    private Task<LeaderboardSubmission?> CreateLeaderboardSubmissionTask(
        RoundResultPayload result,
        string userId,
        GameCalendarSnapshot calendar,
        CancellationToken cancellationToken)
    {
        if (result.GameMode == "story")
        {
            return Task.FromResult<LeaderboardSubmission?>(null);
        }

        var leaderboardId = result.GameMode == "daily"
            ? $"daily:{calendar.DayId}"
            : result.SeasonId;

        return TrySubmitScoreAsync(leaderboardId, result, userId, cancellationToken);
    }

    private async Task<LeaderboardSubmission?> TrySubmitScoreAsync(
        string leaderboardId,
        RoundResultPayload result,
        string userId,
        CancellationToken cancellationToken)
    {
        try
        {
            return await leaderboardRepository.SubmitScoreAsync(
                leaderboardId,
                userId,
                result.ScoreMs,
                cancellationToken);
        }
        catch (LeaderboardUnavailableException exception)
        {
            logger.LogWarning(
                exception,
                "Leaderboard submission failed for user {UserId} and round {RoundId}",
                userId,
                result.RoundId);
            return null;
        }
    }

    private async Task<AchievementRecording?> TryRecordAchievementsAsync(
        RoundResultPayload result,
        string userId,
        CancellationToken cancellationToken)
    {
        try
        {
            var stageCleared = false;
            var stageStars = 0;
            var gimmickType = result.GimmickType;
            if (string.Equals(result.GameMode, "story", StringComparison.Ordinal) &&
                result.StageId is { } stageId &&
                stageCatalog.TryGet(stageId, out var stageDefinition))
            {
                stageStars = CalculateStageStars(result.ScoreMs, stageDefinition);
                stageCleared = stageStars > 0;
                gimmickType = stageDefinition.GimmickType;
            }

            var metrics = new AchievementRoundMetrics(
                result.ScoreMs,
                result.ElapsedMs,
                result.GameMode,
                result.StageId,
                stageCleared,
                gimmickType,
                stageStars);

            return await achievementRepository.RecordRoundAsync(
                userId,
                metrics,
                achievementCatalog.EvaluateRound(metrics),
                cancellationToken);
        }
        catch (AchievementStoreUnavailableException exception)
        {
            logger.LogWarning(
                exception,
                "Achievement recording failed for user {UserId} and round {RoundId}",
                userId,
                result.RoundId);
            return null;
        }
    }

    private async Task TryGrantStageStarMilestoneTicketAsync(
        RoundResultPayload result,
        string userId,
        GameCalendarSnapshot calendar,
        CancellationToken cancellationToken)
    {
        if (!string.Equals(result.GameMode, "story", StringComparison.Ordinal) ||
            result.StageId is not { } stageId ||
            !stageCatalog.TryGet(stageId, out var stageDefinition))
        {
            return;
        }

        var stageStars = CalculateStageStars(result.ScoreMs, stageDefinition);
        if (stageStars <= 0)
        {
            return;
        }

        try
        {
            var grant = await ticketRepository.GrantStageStarMilestoneBonusAsync(
                userId,
                calendar.DayId,
                stageId,
                stageStars,
                starMilestoneThresholds,
                cancellationToken);

            result.RemainingTickets = grant.RemainingTickets;
            result.StarMilestoneTicketGranted =
                grant.Status == StageStarMilestoneTicketGrantStatus.Granted;
            result.StarMilestoneThreshold = grant.GrantedThreshold;
        }
        catch (PlayTicketStoreUnavailableException exception)
        {
            logger.LogWarning(
                exception,
                "Stage star milestone ticket grant failed for user {UserId} and stage {StageId}",
                userId,
                stageId);
        }
    }

    private static int CalculateStageStars(double scoreMs, StageTimingDefinition stage) =>
        scoreMs <= stage.ToleranceStar3Ms ? 3 :
        scoreMs <= stage.ToleranceStar2Ms ? 2 :
        scoreMs <= stage.ToleranceStar1Ms ? 1 :
        0;

    private static int[] CreateStarMilestoneThresholds(int totalPossibleStars) =>
        Enumerable.Range(1, totalPossibleStars / StarMilestoneStep)
            .Select(index => index * StarMilestoneStep)
            .ToArray();
}
