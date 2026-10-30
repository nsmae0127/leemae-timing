using System.Globalization;
using Timing.Server.Authentication;
using Timing.Server.Progression;

namespace Timing.Server.Leaderboard;

public sealed class DailyLeaderboardSettlementService(
    GameCalendar gameCalendar,
    ILeaderboardRepository leaderboardRepository,
    IPointLedgerRepository pointLedgerRepository,
    TimeProvider timeProvider,
    ILogger<DailyLeaderboardSettlementService> logger,
    AppleSessionStore? appleSessions = null)
{
    public async Task SettlePreviousDaysAsync(CancellationToken cancellationToken)
    {
        var calendar = gameCalendar.GetCurrent();
        if (!DateTime.TryParseExact(
                calendar.DayId,
                "yyyyMMdd",
                CultureInfo.InvariantCulture,
                DateTimeStyles.None,
                out var currentDate))
        {
            return;
        }

        for (var i = 1; i <= 3; i++)
        {
            var targetDate = currentDate.AddDays(-i);
            var targetDayId = targetDate.ToString("yyyyMMdd", CultureInfo.InvariantCulture);

            var acquired = await leaderboardRepository.TryAcquireSettlementLockAsync(
                targetDayId,
                cancellationToken);
            if (!acquired)
            {
                continue;
            }

            logger.LogInformation("Starting daily settlement for DayId {DayId}", targetDayId);
            try
            {
                await SettleDayAsync(targetDate, targetDayId, cancellationToken);
            }
            catch (Exception exception)
            {
                logger.LogError(exception, "Failed to settle DayId {DayId}", targetDayId);
            }
            finally
            {
                try
                {
                    await leaderboardRepository.ReleaseSettlementLockAsync(
                        targetDayId,
                        CancellationToken.None);
                }
                catch (Exception exception)
                {
                    logger.LogWarning(
                        exception,
                        "Failed to release settlement lease for DayId {DayId}",
                        targetDayId);
                }
            }
        }
    }

    private async Task SettleDayAsync(
        DateTime targetDate,
        string targetDayId,
        CancellationToken cancellationToken)
    {
        var dailyLeaderboardId = $"daily:{targetDayId}";
        var topEntries = await leaderboardRepository.GetTopAsync(
            dailyLeaderboardId,
            DailyRankingPointPolicy.TopEligibleRank,
            cancellationToken);

        if (topEntries.Count == 0)
        {
            logger.LogInformation("No entries found for DayId {DayId} to settle", targetDayId);
            return;
        }

        var weekStart = targetDate.AddDays(-(((int)targetDate.DayOfWeek + 6) % 7));
        var weeklySeasonId = $"weekly_points:{weekStart.ToString("yyyyMMdd", CultureInfo.InvariantCulture)}";
        var monthlySeasonId = $"monthly_points:{targetDate.ToString("yyyyMM", CultureInfo.InvariantCulture)}";
        const string alltimeSeasonId = "alltime_points";

        foreach (var entry in topEntries)
        {
            if (appleSessions is not null && entry.UserId.StartsWith("apple-user-", StringComparison.Ordinal))
            {
                // Do not recreate an erased account from a settlement snapshot.
                var erasedAt = await appleSessions.GetAsync("erased-at:" + entry.UserId, cancellationToken);
                if (await appleSessions.GetAsync("deleting:" + entry.UserId, cancellationToken) is not null ||
                    (long.TryParse(erasedAt, out var timestamp) && entry.AchievedAtUnixMs <= timestamp)) continue;
            }
            var points = DailyRankingPointPolicy.ResolvePlacementPoints(entry.Rank);
            if (points == 0)
            {
                continue;
            }

            var proposedAward = new PointLedgerEntry(
                    DayId: targetDayId,
                    UserId: entry.UserId,
                    Rank: entry.Rank,
                    Points: points,
                    Reason: PointLedgerReasons.DailyRankingSettlement,
                    DailyLeaderboardId: dailyLeaderboardId,
                    WeeklyLeaderboardId: weeklySeasonId,
                    MonthlyLeaderboardId: monthlySeasonId,
                    AlltimeLeaderboardId: alltimeSeasonId,
                    AwardedAtUnixMs: timeProvider.GetUtcNow().ToUnixTimeMilliseconds());
            var ledgerRecorded = await pointLedgerRepository.TryRecordDailyRankingAwardAsync(
                proposedAward,
                cancellationToken);
            var award = ledgerRecorded
                ? proposedAward
                : await pointLedgerRepository.GetDailyRankingAwardAsync(
                    targetDayId,
                    entry.UserId,
                    cancellationToken) ?? throw new PointLedgerUnavailableException(
                        "The existing daily ranking award could not be loaded.");
            var operationId = $"daily-ranking:{award.DayId}:{award.UserId}";
            await leaderboardRepository.IncrementPointsOnceAsync(
                award.WeeklyLeaderboardId,
                award.UserId,
                award.Points,
                operationId,
                cancellationToken);
            await leaderboardRepository.IncrementPointsOnceAsync(
                award.MonthlyLeaderboardId,
                award.UserId,
                award.Points,
                operationId,
                cancellationToken);
            await leaderboardRepository.IncrementPointsOnceAsync(
                award.AlltimeLeaderboardId,
                award.UserId,
                award.Points,
                operationId,
                cancellationToken);
        }

        logger.LogInformation("Completed daily settlement for DayId {DayId}", targetDayId);
    }
}
