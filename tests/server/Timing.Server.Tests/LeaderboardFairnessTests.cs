using Timing.Server.Leaderboard;

namespace Timing.Server.Tests;

public sealed class LeaderboardFairnessTests
{
    [Fact]
    public async Task EqualScoresUseEarlierAchievementAsTieBreaker()
    {
        var clock = new ManualTimeProvider(
            DateTimeOffset.FromUnixTimeMilliseconds(1_710_000_000_000));
        var repository = new InMemoryLeaderboardRepository(clock);
        _ = await repository.SubmitScoreAsync(
            "daily:20260622",
            "z-player",
            10,
            CancellationToken.None);
        clock.Advance(TimeSpan.FromMilliseconds(1));
        _ = await repository.SubmitScoreAsync(
            "daily:20260622",
            "a-player",
            10,
            CancellationToken.None);

        var entries = await repository.GetTopAsync(
            "daily:20260622",
            10,
            CancellationToken.None);

        Assert.Equal("z-player", entries[0].UserId);
        Assert.Equal("a-player", entries[1].UserId);
    }

    [Fact]
    public async Task IdempotentPointOperationCannotDoubleIncrement()
    {
        var repository = new InMemoryLeaderboardRepository(TimeProvider.System);

        var first = await repository.IncrementPointsOnceAsync(
            "alltime_points",
            "player",
            100,
            "daily-ranking:20260622:player",
            CancellationToken.None);
        var duplicate = await repository.IncrementPointsOnceAsync(
            "alltime_points",
            "player",
            100,
            "daily-ranking:20260622:player",
            CancellationToken.None);
        var standing = await repository.GetPlayerStandingAsync(
            "alltime_points",
            "player",
            CancellationToken.None);

        Assert.True(first);
        Assert.False(duplicate);
        Assert.Equal(100, standing?.ScoreMs);
    }

    [Fact]
    public async Task EqualPointTotalsUseEarlierFirstAwardAsTieBreaker()
    {
        const long firstAwardAtUnixMs = 1_710_000_000_000;
        var clock = new ManualTimeProvider(
            DateTimeOffset.FromUnixTimeMilliseconds(firstAwardAtUnixMs));
        var repository = new InMemoryLeaderboardRepository(clock);

        await repository.IncrementPointsAsync(
            "alltime_points",
            "first-player",
            40,
            CancellationToken.None);
        clock.Advance(TimeSpan.FromMilliseconds(1));
        await repository.IncrementPointsAsync(
            "alltime_points",
            "second-player",
            40,
            CancellationToken.None);

        var entries = await repository.GetTopAsync(
            "alltime_points",
            10,
            CancellationToken.None);

        Assert.Collection(
            entries,
            first =>
            {
                Assert.Equal(1, first.Rank);
                Assert.Equal("first-player", first.UserId);
                Assert.Equal(40, first.ScoreMs);
                Assert.Equal(firstAwardAtUnixMs, first.AchievedAtUnixMs);
            },
            second =>
            {
                Assert.Equal(2, second.Rank);
                Assert.Equal("second-player", second.UserId);
                Assert.Equal(40, second.ScoreMs);
                Assert.Equal(firstAwardAtUnixMs + 1, second.AchievedAtUnixMs);
            });
    }

    [Fact]
    public async Task EqualPointTotalsAtLimitUseEarliestSubsetAndContinuousRanks()
    {
        const long firstAwardAtUnixMs = 1_710_000_000_000;
        var clock = new ManualTimeProvider(
            DateTimeOffset.FromUnixTimeMilliseconds(firstAwardAtUnixMs));
        var repository = new InMemoryLeaderboardRepository(clock);

        await repository.IncrementPointsAsync(
            "weekly_points:20260713",
            "first-player",
            40,
            CancellationToken.None);
        clock.Advance(TimeSpan.FromMilliseconds(1));
        await repository.IncrementPointsAsync(
            "weekly_points:20260713",
            "second-player",
            40,
            CancellationToken.None);
        clock.Advance(TimeSpan.FromMilliseconds(1));
        await repository.IncrementPointsAsync(
            "weekly_points:20260713",
            "third-player",
            40,
            CancellationToken.None);

        var entries = await repository.GetTopAsync(
            "weekly_points:20260713",
            2,
            CancellationToken.None);

        Assert.Collection(
            entries,
            first =>
            {
                Assert.Equal(1, first.Rank);
                Assert.Equal("first-player", first.UserId);
            },
            second =>
            {
                Assert.Equal(2, second.Rank);
                Assert.Equal("second-player", second.UserId);
            });

        var standing = await repository.GetPlayerStandingAsync(
            "weekly_points:20260713",
            "third-player",
            CancellationToken.None);
        Assert.Equal(3, standing?.Rank);
        Assert.Equal(firstAwardAtUnixMs + 2, standing?.AchievedAtUnixMs);
    }

    [Fact]
    public async Task EqualPointTotalsAndFirstAwardTimesUseUserIdAsFinalTieBreaker()
    {
        var clock = new ManualTimeProvider(
            DateTimeOffset.FromUnixTimeMilliseconds(1_710_000_000_000));
        var repository = new InMemoryLeaderboardRepository(clock);

        await repository.IncrementPointsAsync(
            "monthly_points:202607",
            "beta-player",
            40,
            CancellationToken.None);
        await repository.IncrementPointsAsync(
            "monthly_points:202607",
            "alpha-player",
            40,
            CancellationToken.None);

        var entries = await repository.GetTopAsync(
            "monthly_points:202607",
            10,
            CancellationToken.None);

        Assert.Collection(
            entries,
            first => Assert.Equal("alpha-player", first.UserId),
            second => Assert.Equal("beta-player", second.UserId));
        Assert.Equal(
            2,
            (await repository.GetPlayerStandingAsync(
                "monthly_points:202607",
                "beta-player",
                CancellationToken.None))?.Rank);
    }
}
