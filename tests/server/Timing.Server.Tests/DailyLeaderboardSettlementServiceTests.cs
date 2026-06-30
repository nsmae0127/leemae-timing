using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Timing.Server.Leaderboard;
using Timing.Server.Progression;

namespace Timing.Server.Tests;

public sealed class DailyLeaderboardSettlementServiceTests
{
    [Fact]
    public async Task SettlePreviousDaysAwardsPlacementPointsToWeeklyMonthlyAndAlltimeLeaderboards()
    {
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 6, 30, 15, 5, 0, TimeSpan.Zero));
        var calendar = new GameCalendar(
            clock,
            Options.Create(new GameCalendarOptions { TimeZoneId = "Asia/Seoul" }));
        var repository = new InMemoryLeaderboardRepository(clock);
        var pointLedgerRepository = new InMemoryPointLedgerRepository();
        var service = new DailyLeaderboardSettlementService(
            calendar,
            repository,
            pointLedgerRepository,
            clock,
            NullLogger<DailyLeaderboardSettlementService>.Instance);

        for (var rank = 1; rank <= 51; rank++)
        {
            await repository.SubmitScoreAsync(
                "daily:20260630",
                $"player-{rank:D3}",
                rank,
                CancellationToken.None);
        }

        await service.SettlePreviousDaysAsync(CancellationToken.None);
        await repository.ReleaseSettlementLockAsync("20260630", CancellationToken.None);
        await service.SettlePreviousDaysAsync(CancellationToken.None);

        await AssertStandingAsync(repository, "weekly_points:20260629", "player-001", 100, 1);
        await AssertStandingAsync(repository, "weekly_points:20260629", "player-002", 80, 2);
        await AssertStandingAsync(repository, "weekly_points:20260629", "player-003", 60, 3);
        await AssertStandingAsync(repository, "weekly_points:20260629", "player-004", 40, 4);
        await AssertStandingAsync(repository, "weekly_points:20260629", "player-011", 20, 11);
        await AssertStandingAsync(repository, "weekly_points:20260629", "player-051", 10, 51);

        await AssertStandingAsync(repository, "monthly_points:202606", "player-001", 100, 1);
        await AssertStandingAsync(repository, "alltime_points", "player-001", 100, 1);
    }

    private static async Task AssertStandingAsync(
        ILeaderboardRepository repository,
        string leaderboardId,
        string userId,
        double expectedPoints,
        int expectedRank)
    {
        var standing = await repository.GetPlayerStandingAsync(
            leaderboardId,
            userId,
            CancellationToken.None);

        Assert.NotNull(standing);
        Assert.Equal(expectedPoints, standing.ScoreMs);
        Assert.Equal(expectedRank, standing.Rank);
    }
}
