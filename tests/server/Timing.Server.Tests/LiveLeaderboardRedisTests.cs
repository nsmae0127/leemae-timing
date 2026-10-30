using System.Text.Json;
using Microsoft.Extensions.Options;
using StackExchange.Redis;
using Timing.Server.Authentication;
using Timing.Server.Leaderboard;
using Timing.Server.Progression;

namespace Timing.Server.Tests;

public sealed partial class RedisLeaderboardRepositoryIntegrationTests
{
    [Fact]
    public Task LivePointReadsKeepDurableScoresUnchangedAndReconcilePartialSettlement() => WithRedisAsync(async connection =>
    {
        var database = connection.GetDatabase();
        var prefix = "test:live";
        var repository = new RedisLeaderboardRepository(new StaticRedisConnectionProvider(connection),
            Options.Create(new LeaderboardOptions { KeyPrefix = prefix }));
        var source = LiveSource(connection, prefix);
        var period = Period("weekly", "2026-10-27T03:00:00Z");
        await repository.SubmitScoreAsync("daily:20261026", "apple-user-a", 0, default);
        await repository.SubmitScoreAsync("daily:20261027", "apple-user-b", 0, default);
        var before = await source.ReadAsync(period, default);
        Assert.Equal(100, before.Single(row => row.UserId == "apple-user-a").Score);
        Assert.Equal(100, before.Single(row => row.UserId == "apple-user-a").BaselineScore);
        Assert.Equal(0, before.Single(row => row.UserId == "apple-user-b").BaselineScore);
        Assert.False(await database.KeyExistsAsync(prefix + ":{weekly_points:20261026}:scores"));
        Assert.False(await database.KeyExistsAsync(prefix + ":{weekly_points:20261026}:point-operations"));
        var award = new PointLedgerEntry("20261026", "apple-user-a", 1, 100,
            PointLedgerReasons.DailyRankingSettlement, "daily:20261026", "weekly_points:20261026",
            "monthly_points:202610", "alltime_points", DateTimeOffset.Parse("2026-10-26T15:02:00Z").ToUnixTimeMilliseconds());
        await database.HashSetAsync("test:live-ledger:daily-ranking:20261026", "apple-user-a",
            JsonSerializer.Serialize(award, new JsonSerializerOptions(JsonSerializerDefaults.Web)));
        var recordedOnly = await source.ReadAsync(period, default);
        Assert.Equal(100, recordedOnly.Single(row => row.UserId == "apple-user-a").Score);
        await repository.IncrementPointsOnceAsync(period.LeaderboardId, award.UserId, award.Points,
            "daily-ranking:20261026:apple-user-a", default);
        var delivered = await source.ReadAsync(period, default);
        Assert.Equal(100, delivered.Single(row => row.UserId == "apple-user-a").Score);
        Assert.Equal(100, delivered.Single(row => row.UserId == "apple-user-a").BaselineScore);
        Assert.Equal(before.Select(row => (row.UserId, row.Score)).OrderBy(row => row.UserId),
            delivered.Select(row => (row.UserId, row.Score)).OrderBy(row => row.UserId));
        Assert.Equal(100, (await repository.GetPlayerStandingAsync(period.LeaderboardId, "apple-user-a", default))!.ScoreMs);
    });

    [Fact]
    public Task NewMonthStartsWithTodaysRankingAndPriorWeekUsesItsOwnRecords() => WithRedisAsync(async connection =>
    {
        var prefix = "test:live-boundary";
        var repository = new RedisLeaderboardRepository(new StaticRedisConnectionProvider(connection), Options.Create(new LeaderboardOptions { KeyPrefix = prefix }));
        var source = LiveSource(connection, prefix);
        await repository.IncrementPointsAsync("monthly_points:202610", "apple-user-a", 600, default);
        await repository.IncrementPointsAsync("weekly_points:20261026", "apple-user-a", 300, default);
        await repository.IncrementPointsAsync("weekly_points:20261019", "apple-user-old", 500, default);
        await repository.SubmitScoreAsync("daily:20261101", "apple-user-a", 0, default);
        var month = await source.ReadAsync(Period("monthly", "2026-11-01T03:00:00Z"), default);
        Assert.Equal(100, Assert.Single(month).Score);
        Assert.Equal(0, month[0].BaselineScore);
        var week = await source.ReadAsync(Period("weekly", "2026-11-01T03:00:00Z"), default);
        Assert.Equal(400, Assert.Single(week).Score);
        Assert.Equal(300, week[0].BaselineScore);
        var previous = await source.ReadAsync(Period("weekly", "2026-11-01T03:00:00Z", true), default);
        Assert.Equal("apple-user-old", Assert.Single(previous).UserId);
        Assert.Equal(500, previous[0].Score);
    });

    [Fact]
    public Task LiveProjectionExcludesErasedAccountsAndDoesNotPromoteTheirOldResult() => WithRedisAsync(async connection =>
    {
        var database = connection.GetDatabase();
        const string prefix = "test:live-deletion";
        var repository = new RedisLeaderboardRepository(new StaticRedisConnectionProvider(connection), Options.Create(new LeaderboardOptions { KeyPrefix = prefix }));
        await repository.SubmitScoreAsync("daily:20261027", "apple-user-a", 0, default);
        var recorded = await repository.SubmitScoreAsync("daily:20261027", "apple-user-erased", 1, default);
        await database.StringSetAsync("timing:ios:auth:v1:erased-at:apple-user-erased", recorded.AchievedAtUnixMs);
        await repository.SubmitScoreAsync("daily:20261027", "apple-user-deleting", 2, default);
        await database.StringSetAsync("timing:ios:auth:v1:deleting:apple-user-deleting", "1");
        var result = await LiveSource(connection, prefix).ReadAsync(Period("weekly", "2026-10-27T03:00:00Z"), default);
        Assert.Equal("apple-user-a", Assert.Single(result).UserId);
    });

    [Fact]
    public Task OnlyEligibleDailyRanksContributeAndDailyPersonalRankCanExceedOnePage() => WithRedisAsync(async connection =>
    {
        const string prefix = "test:live-top100";
        var repository = new RedisLeaderboardRepository(new StaticRedisConnectionProvider(connection), Options.Create(new LeaderboardOptions { KeyPrefix = prefix }));
        for (var index = 0; index < 130; index++)
            await repository.SubmitScoreAsync("daily:20261027", $"apple-user-{index:D3}", index, default);
        var source = LiveSource(connection, prefix);
        var weekly = await source.ReadAsync(Period("weekly", "2026-10-27T03:00:00Z"), default);
        Assert.Equal(100, weekly.Count);
        Assert.Equal(100, weekly.Single(row => row.UserId == "apple-user-000").Score);
        Assert.Equal(10, weekly.Single(row => row.UserId == "apple-user-099").Score);
        var daily = await source.ReadAsync(Period("daily", "2026-10-27T03:00:00Z"), default);
        Assert.Equal(101, daily.Count);
        var standing = await source.ReadDailyStandingAsync("daily:20261027", "apple-user-129", default);
        Assert.Equal(130, standing!.Rank);
        Assert.Equal(129, standing.ScoreMs);
    });

    private static RedisLiveLeaderboardSource LiveSource(IConnectionMultiplexer connection, string prefix) => new(
        new StaticRedisConnectionProvider(connection), Options.Create(new LeaderboardOptions { KeyPrefix = prefix }),
        Options.Create(new PointLedgerOptions { KeyPrefix = "test:live-ledger" }), Options.Create(new AppleOptions()),
        Options.Create(new GameCalendarOptions()));

    private static LiveLeaderboardPeriod Period(string kind, string time, bool previous = false)
    {
        var clock = new ManualTimeProvider(DateTimeOffset.Parse(time));
        var snapshot = new GameCalendar(clock, Options.Create(new GameCalendarOptions())).GetCurrent();
        return LiveLeaderboardPeriod.Resolve(kind, previous, snapshot, TimeZoneInfo.FindSystemTimeZoneById("Asia/Seoul"))!;
    }
}
