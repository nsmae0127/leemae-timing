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

        for (var rank = 1; rank <= 101; rank++)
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
        await AssertStandingAsync(repository, "weekly_points:20260629", "player-100", 10, 100);
        Assert.Null(await repository.GetPlayerStandingAsync(
            "weekly_points:20260629",
            "player-101",
            CancellationToken.None));

        await AssertStandingAsync(repository, "monthly_points:202606", "player-001", 100, 1);
        await AssertStandingAsync(repository, "alltime_points", "player-001", 100, 1);
    }

    [Fact]
    public async Task RetryAfterPartialDeliveryCompletesMissingDestinationsWithoutDoublePaying()
    {
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 6, 30, 15, 5, 0, TimeSpan.Zero));
        var calendar = new GameCalendar(
            clock,
            Options.Create(new GameCalendarOptions { TimeZoneId = "Asia/Seoul" }));
        var inner = new InMemoryLeaderboardRepository(clock);
        var repository = new FailMonthlyDeliveryOnceRepository(inner);
        var service = new DailyLeaderboardSettlementService(
            calendar,
            repository,
            new InMemoryPointLedgerRepository(),
            clock,
            NullLogger<DailyLeaderboardSettlementService>.Instance);
        await inner.SubmitScoreAsync(
            "daily:20260630",
            "player-001",
            1,
            CancellationToken.None);

        await service.SettlePreviousDaysAsync(CancellationToken.None);
        await inner.SubmitScoreAsync(
            "daily:20260630",
            "late-player",
            0.5,
            CancellationToken.None);
        await service.SettlePreviousDaysAsync(CancellationToken.None);

        // The injected late player receives the same placement points and sorts first
        // under the deterministic tie-break. The original player's points must stay
        // at 100 rather than being delivered twice during the retry.
        await AssertStandingAsync(inner, "weekly_points:20260629", "player-001", 100, 2);
        await AssertStandingAsync(inner, "monthly_points:202606", "player-001", 100, 2);
        await AssertStandingAsync(inner, "alltime_points", "player-001", 100, 2);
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

    private sealed class FailMonthlyDeliveryOnceRepository(
        ILeaderboardRepository inner) : ILeaderboardRepository
    {
        private int _failureRemaining = 1;

        public Task<LeaderboardSubmission> SubmitScoreAsync(
            string seasonId,
            string userId,
            double scoreMs,
            CancellationToken cancellationToken) =>
            inner.SubmitScoreAsync(seasonId, userId, scoreMs, cancellationToken);

        public Task<IReadOnlyList<LeaderboardEntry>> GetPageAsync(
            string seasonId, int offset, int limit, CancellationToken cancellationToken) =>
            inner.GetPageAsync(seasonId, offset, limit, cancellationToken);

        public Task<IReadOnlyList<LeaderboardEntry>> GetTopAsync(
            string seasonId,
            int limit,
            CancellationToken cancellationToken) =>
            inner.GetTopAsync(seasonId, limit, cancellationToken);

        public Task<LeaderboardStanding?> GetPlayerStandingAsync(
            string seasonId,
            string userId,
            CancellationToken cancellationToken) =>
            inner.GetPlayerStandingAsync(seasonId, userId, cancellationToken);

        public Task IncrementPointsAsync(
            string seasonId,
            string userId,
            double points,
            CancellationToken cancellationToken) =>
            inner.IncrementPointsAsync(seasonId, userId, points, cancellationToken);

        public Task<bool> IncrementPointsOnceAsync(
            string seasonId,
            string userId,
            double points,
            string operationId,
            CancellationToken cancellationToken)
        {
            if (seasonId.StartsWith("monthly_points:", StringComparison.Ordinal) &&
                Interlocked.Exchange(ref _failureRemaining, 0) == 1)
            {
                throw new LeaderboardUnavailableException("Injected delivery failure.");
            }

            return inner.IncrementPointsOnceAsync(
                seasonId,
                userId,
                points,
                operationId,
                cancellationToken);
        }

        public Task<bool> TryAcquireSettlementLockAsync(
            string dayId,
            CancellationToken cancellationToken) =>
            inner.TryAcquireSettlementLockAsync(dayId, cancellationToken);

        public Task ReleaseSettlementLockAsync(
            string dayId,
            CancellationToken cancellationToken) =>
            inner.ReleaseSettlementLockAsync(dayId, cancellationToken);
    }
}
