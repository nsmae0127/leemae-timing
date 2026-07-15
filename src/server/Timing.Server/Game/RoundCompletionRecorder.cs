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
    IStageProgressRepository stageProgressRepository,
    StageProgressProtocolMapper stageProgressProtocolMapper,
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
        var rankedScoreMs = QuantizeRankingScore(resultPayload);
        resultPayload.Tier = tierEvaluator.Evaluate(rankedScoreMs);

        var stageProgress = await TryRecordStageProgressAsync(
            resultPayload,
            userId,
            cancellationToken);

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

        if (leaderboardSubmissionTask.Result is { } rankedSubmission)
        {
            var submission = rankedSubmission.Submission;
            resultPayload.LeaderboardRecorded = true;
            resultPayload.IsPersonalBest = submission.IsPersonalBest;
            resultPayload.LeaderboardRank = submission.Rank;
            resultPayload.PreviousLeaderboardRank = rankedSubmission.PreviousRank;
            resultPayload.LeaderboardRankDelta = rankedSubmission.PreviousRank.HasValue
                ? rankedSubmission.PreviousRank.Value - submission.Rank
                : null;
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
            stageProgress,
            cancellationToken);
    }

    private Task<RankedLeaderboardSubmission?> CreateLeaderboardSubmissionTask(
        RoundResultPayload result,
        string userId,
        GameCalendarSnapshot calendar,
        CancellationToken cancellationToken)
    {
        if (result.GameMode == "story" || !result.IsRankedAttempt)
        {
            return Task.FromResult<RankedLeaderboardSubmission?>(null);
        }

        var leaderboardId = result.GameMode == "daily"
            ? $"daily:{calendar.DayId}"
            : result.SeasonId;

        return TrySubmitScoreAsync(leaderboardId, result, userId, cancellationToken);
    }

    private async Task<RankedLeaderboardSubmission?> TrySubmitScoreAsync(
        string leaderboardId,
        RoundResultPayload result,
        string userId,
        CancellationToken cancellationToken)
    {
        try
        {
            var previous = await leaderboardRepository.GetPlayerStandingAsync(
                leaderboardId,
                userId,
                cancellationToken);
            var submission = await leaderboardRepository.SubmitScoreAsync(
                leaderboardId,
                userId,
                QuantizeRankingScore(result),
                cancellationToken);
            return new RankedLeaderboardSubmission(submission, previous?.Rank);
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
                stageStars,
                result.IsRankedAttempt);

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
        StageProgressProfile? stageProgress,
        CancellationToken cancellationToken)
    {
        if (!string.Equals(result.GameMode, "story", StringComparison.Ordinal) ||
            result.StageId is not { } stageId ||
            !stageCatalog.TryGet(stageId, out _) ||
            stageProgress is null)
        {
            return;
        }

        var stageStars = result.StageStars ?? 0;
        if (stageStars <= 0)
        {
            return;
        }

        try
        {
            var grant = await ticketRepository.GrantStageStarMilestoneBonusAsync(
                userId,
                calendar.DayId,
                stageProgress.TotalStars,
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

    private async Task<StageProgressProfile?> TryRecordStageProgressAsync(
        RoundResultPayload result,
        string userId,
        CancellationToken cancellationToken)
    {
        if (!string.Equals(result.GameMode, "story", StringComparison.Ordinal) ||
            result.StageId is not { } stageId ||
            !stageCatalog.TryGet(stageId, out var stageDefinition))
        {
            return null;
        }

        var stageStars = CalculateStageStars(result.ScoreMs, stageDefinition);
        result.StageStars = stageStars;
        try
        {
            var profile = await stageProgressRepository.RecordResultAsync(
                userId,
                stageId,
                stageStars,
                result.ScoreMs,
                cancellationToken);
            result.StageMaxStars = profile.Stages
                .First(stage => stage.StageId == stageId)
                .MaxStars;
            result.StageProgress = stageProgressProtocolMapper.ToPayload(profile);
            return profile;
        }
        catch (StageProgressStoreUnavailableException exception)
        {
            logger.LogWarning(
                exception,
                "Stage progress recording failed for user {UserId} and round {RoundId}",
                userId,
                result.RoundId);
            return null;
        }
    }

    private static double QuantizeRankingScore(RoundResultPayload result) =>
        string.Equals(result.GameMode, "daily", StringComparison.Ordinal)
            ? Math.Round(result.ScoreMs, 0, MidpointRounding.AwayFromZero)
            : result.ScoreMs;

    private static int[] CreateStarMilestoneThresholds(int totalPossibleStars) =>
        Enumerable.Range(1, totalPossibleStars / StarMilestoneStep)
            .Select(index => index * StarMilestoneStep)
            .ToArray();

    private sealed record RankedLeaderboardSubmission(
        LeaderboardSubmission Submission,
        int? PreviousRank);
}
