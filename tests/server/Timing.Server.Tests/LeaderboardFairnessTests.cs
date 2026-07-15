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
}
