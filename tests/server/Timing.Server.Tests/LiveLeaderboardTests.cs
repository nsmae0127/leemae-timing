using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Timing.Contracts;
using Timing.Server.Leaderboard;
using Timing.Server.Progression;

namespace Timing.Server.Tests;

public sealed class LiveLeaderboardTests
{
    private static readonly DateTimeOffset Tuesday = new(2026, 10, 27, 3, 0, 0, TimeSpan.Zero);

    [Fact]
    public async Task ConcurrentViewersShareOneSnapshotAndRepliesRemainUserSpecific()
    {
        var clock = new ManualTimeProvider(Tuesday);
        var source = new FakeSource
        {
            Values = [new("apple-user-a", 180, 1, 80), new("apple-user-b", 180, 2, 100), new("apple-user-c", 60, 3, 0)],
        };
        using var factory = new TestApplicationFactory(timeProvider: clock);
        var service = Create(factory, source, clock);
        var requests = Enumerable.Range(0, 1_000).Select(index => service.TryCreateAsync(
            Request(), index % 2 == 0 ? "apple-user-a" : "apple-user-b", true, 0, 100, default));
        var results = await Task.WhenAll(requests);
        Assert.Equal(1, source.Reads);
        var first = results[0]!;
        Assert.Equal(1, first.CurrentPlayerRank);
        Assert.Equal(2, first.CurrentPlayerPreviousRank);
        Assert.Equal(1, first.CurrentPlayerRankDelta);
        Assert.Equal(-1, results[1]!.CurrentPlayerRankDelta);
        Assert.True(first.Entries[0].IsCurrentUser);
        Assert.False(results[1]!.Entries[0].IsCurrentUser);
        Assert.True(first.Entries[2].IsNew);
        Assert.Null(first.Entries[2].RankDelta);
        Assert.Equal("20261026", first.ComparisonDayId);
        Assert.Equal("previousDay", first.RankChangeBasis);
        Assert.DoesNotContain(first.Entries, entry => entry.UserId.StartsWith("apple-user-"));

        var unchanged = await service.TryCreateAsync(Request(first.Revision), "apple-user-a", true, 0, 100, default);
        Assert.True(unchanged!.Unchanged);
        Assert.Empty(unchanged.Entries);
        Assert.Equal(180, unchanged.CurrentPlayerScore);
        var otherUser = await service.TryCreateAsync(Request(first.Revision), "apple-user-b", true, 0, 100, default);
        Assert.False(otherUser!.Unchanged);

        clock.Advance(TimeSpan.FromSeconds(5));
        var refreshed = await service.TryCreateAsync(Request(first.Revision), "apple-user-a", true, 0, 100, default);
        Assert.Equal(2, source.Reads);
        Assert.True(refreshed!.Unchanged); // Wall-clock refresh alone does not resend the list.
    }

    [Fact]
    public async Task LegacyTossAndUnsupportedRequestsDoNotReadTheLiveStore()
    {
        var clock = new ManualTimeProvider(Tuesday);
        var source = new FakeSource();
        using var factory = new TestApplicationFactory(timeProvider: clock);
        var service = Create(factory, source, clock);
        Assert.Null(await service.TryCreateAsync(new() { LeaderboardId = "weekly" }, "apple-user-a", true, 0, 100, default));
        Assert.Null(await service.TryCreateAsync(Request(), "toss-user", true, 0, 100, default));
        Assert.Null(await service.TryCreateAsync(Request(), "apple-user-a", false, 0, 100, default));
        Assert.Null(await service.TryCreateAsync(new() { Live = true, LeaderboardId = "alltime" }, "apple-user-a", true, 0, 100, default));
        Assert.Null(await service.TryCreateAsync(new() { Live = true, LeaderboardId = "weekly_points:evil" }, "apple-user-a", true, 0, 100, default));
        Assert.Equal(0, source.Reads);
    }

    [Fact]
    public async Task MidnightInvalidatesCacheAndPreviousWeekDoesNotBorrowCurrentWeekComparison()
    {
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 10, 25, 14, 59, 59, TimeSpan.Zero));
        var source = new FakeSource { Values = [new("apple-user-a", 100, 1, 0)] };
        using var factory = new TestApplicationFactory(timeProvider: clock);
        var service = Create(factory, source, clock);
        var sunday = await service.TryCreateAsync(Request(), "apple-user-a", true, 0, 100, default);
        clock.Advance(TimeSpan.FromSeconds(2));
        var monday = await service.TryCreateAsync(Request(sunday!.Revision), "apple-user-a", true, 0, 100, default);
        Assert.Equal(2, source.Reads);
        Assert.Equal("weekly_points:20261026", monday!.SeasonId);
        Assert.False(monday.Unchanged);
        Assert.True(monday.CurrentPlayerIsNew);
        var previous = await service.TryCreateAsync(new() { Live = true, LeaderboardId = "weekly", PreviousPeriod = true },
            "apple-user-a", true, 0, 100, default);
        Assert.Equal("weekly_points:20261019", previous!.SeasonId);
        Assert.Equal("none", previous.RankChangeBasis);
        Assert.Null(previous.CurrentPlayerRankDelta);
    }

    [Fact]
    public async Task DailyUsesAscendingErrorsAndKeepsPersonalRankOutsideVisiblePage()
    {
        var clock = new ManualTimeProvider(Tuesday);
        var source = new FakeSource
        {
            Values = [new("apple-user-a", 50, 10, 0), new("apple-user-b", 0, 20, 0)],
            DailyStanding = new(450, 350, 30),
        };
        using var factory = new TestApplicationFactory(timeProvider: clock);
        var service = Create(factory, source, clock);
        var result = await service.TryCreateAsync(new() { Live = true, LeaderboardId = "daily" },
            "apple-user-outside", true, 0, 100, default);
        Assert.Equal(0, result!.Entries[0].ScoreMs);
        Assert.Equal(450, result.CurrentPlayerRank);
        Assert.Equal("previousRefresh", result.RankChangeBasis);
        Assert.All(result.Entries, entry => Assert.Null(entry.RankDelta));
    }

    private static GetLeaderboardPayload Request(string? revision = null) => new()
    {
        Live = true, LeaderboardId = "weekly", KnownRevision = revision,
    };

    private static LiveLeaderboardService Create(TestApplicationFactory factory, ILiveLeaderboardSource source, TimeProvider clock) =>
        new(source, factory.Services.GetRequiredService<LeaderboardPayloadFactory>(),
            new GameCalendar(clock, Options.Create(new GameCalendarOptions())), Options.Create(new GameCalendarOptions()),
            Options.Create(new LiveLeaderboardOptions { Enabled = true }), clock);

    private sealed class FakeSource : ILiveLeaderboardSource
    {
        public int Reads;
        public IReadOnlyList<LiveLeaderboardValue> Values { get; init; } = [];
        public LeaderboardStanding? DailyStanding { get; init; }
        public async Task<IReadOnlyList<LiveLeaderboardValue>> ReadAsync(LiveLeaderboardPeriod period, CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref Reads);
            await Task.Delay(10, cancellationToken);
            return Values;
        }
        public Task<LeaderboardStanding?> ReadDailyStandingAsync(string leaderboardId, string userId, CancellationToken cancellationToken) =>
            Task.FromResult(DailyStanding);
    }
}
