using System.Globalization;
using Timing.Server.Progression;

namespace Timing.Server.Leaderboard;

public sealed class DailyLeaderboardSettlementService(
    GameCalendar gameCalendar,
    ILeaderboardRepository leaderboardRepository,
    IPointLedgerRepository pointLedgerRepository,
    TimeProvider timeProvider,
    ILogger<DailyLeaderboardSettlementService> logger)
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
                await leaderboardRepository.ReleaseSettlementLockAsync(targetDayId, cancellationToken);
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
            100,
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
            var points = DailyRankingPointPolicy.ResolvePlacementPoints(entry.Rank);
            var ledgerRecorded = await pointLedgerRepository.TryRecordDailyRankingAwardAsync(
                new PointLedgerEntry(
                    DayId: targetDayId,
                    UserId: entry.UserId,
                    Rank: entry.Rank,
                    Points: points,
                    Reason: PointLedgerReasons.DailyRankingSettlement,
                    DailyLeaderboardId: dailyLeaderboardId,
                    WeeklyLeaderboardId: weeklySeasonId,
                    MonthlyLeaderboardId: monthlySeasonId,
                    AlltimeLeaderboardId: alltimeSeasonId,
                    AwardedAtUnixMs: timeProvider.GetUtcNow().ToUnixTimeMilliseconds()),
                cancellationToken);
            if (!ledgerRecorded)
            {
                continue;
            }

            await leaderboardRepository.IncrementPointsAsync(
                weeklySeasonId,
                entry.UserId,
                points,
                cancellationToken);
            await leaderboardRepository.IncrementPointsAsync(
                monthlySeasonId,
                entry.UserId,
                points,
                cancellationToken);
            await leaderboardRepository.IncrementPointsAsync(
                alltimeSeasonId,
                entry.UserId,
                points,
                cancellationToken);
        }

        logger.LogInformation("Completed daily settlement for DayId {DayId}", targetDayId);
    }
}
