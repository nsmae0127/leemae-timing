using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.DependencyInjection;
using StackExchange.Redis;
using Timing.Server.Infrastructure.Redis;
using Timing.Server.Leaderboard;
using Timing.Server.Game;
using Timing.Server.Progression;
using Timing.Server.Tickets;
using Timing.Server.Achievements;

namespace Timing.Server.Tests;

public sealed partial class RedisLeaderboardRepositoryIntegrationTests
{
    [Fact]
    public Task ScoreSubmissionReturnsPreviousRankAtomicallyAndPreservesExistingKeys() => WithRedisAsync(async connection =>
    {
        var database = connection.GetDatabase();
        var options = Options.Create(new LeaderboardOptions { KeyPrefix = "test:ranking" });
        var repository = new RedisLeaderboardRepository(new StaticRedisConnectionProvider(connection), options);
        const string board = "daily:test";
        var first = await repository.SubmitScoreAsync(board, "a", 30, default);
        Assert.Null(first.PreviousRank);
        await repository.SubmitScoreAsync(board, "b", 20, default);
        var improved = await repository.SubmitScoreAsync(board, "a", 10, default);
        Assert.True(improved.IsPersonalBest);
        Assert.Equal(2, improved.PreviousRank);
        Assert.Equal(1, improved.Rank);
        var equal = await repository.SubmitScoreAsync(board, "a", 10, default);
        var worse = await repository.SubmitScoreAsync(board, "a", 100, default);
        Assert.False(equal.IsPersonalBest);
        Assert.False(worse.IsPersonalBest);
        Assert.Equal(improved.AchievedAtUnixMs, worse.AchievedAtUnixMs);
        Assert.Equal(1, worse.PreviousRank);
        Assert.Equal(10, (await repository.GetPlayerStandingAsync(board, "a", default))!.ScoreMs);
        var member = await database.HashGetAsync("test:ranking:{daily:test}:users", "a");
        Assert.EndsWith(":a", member.ToString());
        Assert.Equal(10, await database.SortedSetScoreAsync("test:ranking:{daily:test}:scores", member));
        Assert.NotNull(await database.KeyTimeToLiveAsync("test:ranking:{daily:test}:scores"));

        // Concurrent submissions still retain exactly the best score and one member.
        await Task.WhenAll(Enumerable.Range(1, 30).Select(score => repository.SubmitScoreAsync(board, "c", score, default)));
        Assert.Equal(1, (await repository.GetPlayerStandingAsync(board, "c", default))!.ScoreMs);
        Assert.Equal(3, await database.SortedSetLengthAsync("test:ranking:{daily:test}:scores"));
        // An old users hash entry without a sorted-set member has no previous rank.
        await database.HashSetAsync("test:ranking:{daily:test}:users", "orphan", "1710000000000:orphan");
        Assert.Null((await repository.SubmitScoreAsync(board, "orphan", 5, default)).PreviousRank);
    });

    [Fact]
    public Task TitlesUseOneMgetAndHandleMissingAndRepeatedUsers() => WithRedisAsync(async connection =>
    {
        var database = connection.GetDatabase();
        var repository = new RedisAchievementRepository(new StaticRedisConnectionProvider(connection),
            Options.Create(new AchievementOptions { KeyPrefix = "test:titles" }));
        for (var index = 0; index < 99; index++)
            await database.StringSetAsync($"test:titles:{{user-{index}}}:title", $"title-{index}");
        var before = await CommandCallsAsync(database, "mget");
        var users = Enumerable.Range(0, 100).Select(index => $"user-{index}").Append("user-0").ToArray();
        var titles = await repository.GetEquippedAchievementIdsAsync(users, default);
        Assert.Equal(99, titles.Count);
        Assert.Equal("title-0", titles["user-0"]);
        Assert.Equal("title-98", titles["user-98"]);
        Assert.False(titles.ContainsKey("user-99"));
        Assert.Empty(await repository.GetEquippedAchievementIdsAsync([], default));
        Assert.Equal(before + 1, await CommandCallsAsync(database, "mget"));
    });

    [Fact]
    public Task EmptyProfileMigrationIsCheckedOnceAcrossRestartsAndLegacyProgressIsKept() => WithRedisAsync(async connection =>
    {
        using var factory = new TestApplicationFactory();
        var catalog = factory.Services.GetRequiredService<StageCatalog>();
        var database = connection.GetDatabase();
        const string prefix = "test:stages";
        RedisStageProgressRepository Create() => new(new StaticRedisConnectionProvider(connection),
            Options.Create(new StageProgressOptions { KeyPrefix = prefix }), Options.Create(new PlayTicketOptions()), catalog);
        var repository = Create();
        var before = await CommandCallsAsync(database, "mget");
        var emptyProfiles = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => repository.GetAsync("new", default)));
        Assert.All(emptyProfiles, profile => Assert.Empty(profile.Stages));
        var afterFirst = await CommandCallsAsync(database, "mget");
        Assert.Equal(before + 1, afterFirst);
        Assert.Empty((await repository.GetAsync("new", default)).Stages);
        Assert.Empty((await Create().GetAsync("new", default)).Stages);
        Assert.Equal(afterFirst, await CommandCallsAsync(database, "mget"));
        Assert.Equal("1", (string?)await database.StringGetAsync(prefix + ":{new}:legacy-migrated:v1"));
        var migrationTtl = await database.KeyTimeToLiveAsync(prefix + ":{new}:legacy-migrated:v1");
        Assert.NotNull(migrationTtl);
        Assert.InRange(migrationTtl.Value, TimeSpan.FromDays(29), TimeSpan.FromDays(30));
        Assert.False(await database.KeyExistsAsync(prefix + ":{new}:stars"));
        Assert.Null(await database.SortedSetScoreAsync(prefix + ":leaderboard", "new"));

        var ticketPrefix = new PlayTicketOptions().KeyPrefix;
        await database.StringSetAsync($"{ticketPrefix}:{{legacy}}:stage-stars:101", 3);
        await database.StringSetAsync($"{ticketPrefix}:{{legacy}}:stage-stars:102", 2);
        var migrated = await repository.GetAsync("legacy", default);
        Assert.Equal(5, migrated.TotalStars);
        Assert.Equal(103, (await repository.GetLeaderboardAsync("legacy", 0, 10, default)).PlayerHighestUnlockedStageId);
        Assert.Equal("3", (string?)await database.HashGetAsync(prefix + ":{legacy}:stars", "101"));
        // Existing legacy keys remain readable for rollback; migration never downgrades progress.
        Assert.Equal("3", (string?)await database.StringGetAsync($"{ticketPrefix}:{{legacy}}:stage-stars:101"));
        await repository.RecordResultAsync("legacy", 102, 3, 0, default);
        Assert.Equal(6, (await Create().GetAsync("legacy", default)).TotalStars);
    });

    [Fact]
    public Task StageBackfillRunsOnceAcrossReplicasAndRebuildsOnlyForChangedGeneration() => WithRedisAsync(async connection =>
    {
        using var factory = new TestApplicationFactory();
        var catalog = factory.Services.GetRequiredService<StageCatalog>();
        var database = connection.GetDatabase();
        const string prefix = "test:backfill";
        RedisStageProgressRepository Create() => new(new StaticRedisConnectionProvider(connection),
            Options.Create(new StageProgressOptions { KeyPrefix = prefix }), Options.Create(new PlayTicketOptions()), catalog);
        for (var index = 0; index < 150; index++)
            await database.HashSetAsync($"{prefix}:{{user-{index}}}:stars", 101, 3);
        var zadds = await CommandCallsAsync(database, "zadd");
        await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Create().InitializeLeaderboardAsync(default)));
        Assert.Equal(zadds + 150, await CommandCallsAsync(database, "zadd"));
        var scans = await CommandCallsAsync(database, "scan");
        var version = await database.StringGetAsync(prefix + ":leaderboard:initialized");
        Assert.StartsWith("contiguous-v1:", version.ToString());
        Assert.False(await database.KeyExistsAsync(prefix + ":leaderboard:initialization-lease"));
        Assert.Null(await database.KeyTimeToLiveAsync(prefix + ":leaderboard:initialized"));
        await Create().InitializeLeaderboardAsync(default);
        Assert.Equal(scans, await CommandCallsAsync(database, "scan"));

        await database.StringSetAsync(prefix + ":leaderboard:initialized", "old-generation");
        await Create().InitializeLeaderboardAsync(default);
        Assert.Equal(version, await database.StringGetAsync(prefix + ":leaderboard:initialized"));
        Assert.Equal(zadds + 300, await CommandCallsAsync(database, "zadd"));
    });

    [Fact]
    public Task FailedStageBackfillDoesNotPublishCompletionAndCanBeRetried() => WithRedisAsync(async connection =>
    {
        using var factory = new TestApplicationFactory();
        var catalog = factory.Services.GetRequiredService<StageCatalog>();
        var database = connection.GetDatabase();
        const string prefix = "test:failed-backfill";
        var repository = new RedisStageProgressRepository(new StaticRedisConnectionProvider(connection),
            Options.Create(new StageProgressOptions { KeyPrefix = prefix }), Options.Create(new PlayTicketOptions()), catalog);
        await database.HashSetAsync(prefix + ":{valid}:stars", 101, 3);
        await database.StringSetAsync(prefix + ":{invalid}:stars", "wrong-type");
        await Assert.ThrowsAsync<StageProgressStoreUnavailableException>(() => repository.InitializeLeaderboardAsync(default));
        Assert.False(await database.KeyExistsAsync(prefix + ":leaderboard:initialized"));
        Assert.False(await database.KeyExistsAsync(prefix + ":leaderboard:initialization-lease"));
        await database.KeyDeleteAsync(prefix + ":{invalid}:stars");
        await repository.InitializeLeaderboardAsync(default);
        Assert.True(await database.KeyExistsAsync(prefix + ":leaderboard:initialized"));
        Assert.Equal(102, (await repository.GetLeaderboardAsync("valid", 0, 10, default)).PlayerHighestUnlockedStageId);
    });

    [Fact]
    public Task CancelledBackfillWaitDoesNotDeleteAnotherOwnersLease() => WithRedisAsync(async connection =>
    {
        using var factory = new TestApplicationFactory();
        var catalog = factory.Services.GetRequiredService<StageCatalog>();
        var database = connection.GetDatabase();
        const string prefix = "test:cancelled-backfill";
        var repository = new RedisStageProgressRepository(new StaticRedisConnectionProvider(connection),
            Options.Create(new StageProgressOptions { KeyPrefix = prefix }), Options.Create(new PlayTicketOptions()), catalog);
        await database.StringSetAsync(prefix + ":leaderboard:initialization-lease", "other-owner", TimeSpan.FromSeconds(30));
        using var cancellation = new CancellationTokenSource(TimeSpan.FromMilliseconds(100));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => repository.InitializeLeaderboardAsync(cancellation.Token));
        Assert.Equal("other-owner", (string?)await database.StringGetAsync(prefix + ":leaderboard:initialization-lease"));
        Assert.False(await database.KeyExistsAsync(prefix + ":leaderboard:initialized"));
        await database.KeyDeleteAsync(prefix + ":leaderboard:initialization-lease");
        await repository.InitializeLeaderboardAsync(default);
        Assert.True(await database.KeyExistsAsync(prefix + ":leaderboard:initialized"));
    });

    private static async Task<long> CommandCallsAsync(IDatabase database, string command)
    {
        var info = (await database.ExecuteAsync("INFO", "commandstats")).ToString();
        var line = info.Split('\n').FirstOrDefault(line => line.StartsWith($"cmdstat_{command}:calls=", StringComparison.Ordinal));
        return line is null ? 0 : long.Parse(line.Split('=')[1].Split(',')[0], System.Globalization.CultureInfo.InvariantCulture);
    }

    private static async Task WithRedisAsync(Func<ConnectionMultiplexer, Task> test)
    {
        var executable = ResolveRedisServerPath();
        Assert.NotNull(executable);
        var directory = Directory.CreateTempSubdirectory("timing-performance-test-");
        var port = ReserveTcpPort();
        using var redis = StartRedis(executable, directory.FullName, port);
        try
        {
            using var connection = await ConnectWithRetryAsync(port);
            await test(connection);
        }
        finally
        {
            if (!redis.HasExited) { redis.Kill(entireProcessTree: true); await redis.WaitForExitAsync(); }
            directory.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task StageBoardBackfillsExistingProfilesAndKeepsTiesAcrossPages()
    {
        var executable = ResolveRedisServerPath();
        Assert.NotNull(executable);
        var directory = Directory.CreateTempSubdirectory("timing-stage-ranking-test-");
        var port = ReserveTcpPort();
        using var redis = StartRedis(executable, directory.FullName, port);
        try
        {
            using var connection = await ConnectWithRetryAsync(port);
            using var factory = new TestApplicationFactory();
            var catalog = factory.Services.GetRequiredService<StageCatalog>();
            var database = connection.GetDatabase();
            const string prefix = "timing:ios:test-stages";
            // Seed old profiles directly: they must appear without playing or logging in again.
            for (var user = 0; user < 15; user++)
                await database.HashSetAsync($"{prefix}:{{player-{user:D2}}}:stars",
                    Enumerable.Range(101, user < 12 ? 4 : 1).Select(stage => new HashEntry(stage, 1)).ToArray());
            await database.HashSetAsync("timing:toss:stages:{outside}:stars", 101, 3);
            var repository = new RedisStageProgressRepository(new StaticRedisConnectionProvider(connection),
                Options.Create(new StageProgressOptions { KeyPrefix = prefix }), Options.Create(new PlayTicketOptions()), catalog);
            await repository.InitializeLeaderboardAsync(default);
            var all = await repository.GetLeaderboardAsync("player-14", 0, 100, default);
            Assert.Equal(15, all.Entries.Count);
            Assert.Equal(13, all.PlayerRank);
            Assert.All(all.Entries.Take(12), entry => { Assert.Equal(1, entry.Rank); Assert.Equal(105, entry.HighestUnlockedStageId); });
            var collected = new List<StageLeaderboardEntry>();
            foreach (var offset in new[] { 0, 5, 10, 15 })
                collected.AddRange((await repository.GetLeaderboardAsync("player-14", offset, 5, default)).Entries);
            Assert.Equal(all.Entries, collected);
            Assert.Equal(15, collected.Select(entry => entry.UserId).Distinct().Count());
            Assert.Null(await database.KeyTimeToLiveAsync(prefix + ":leaderboard"));
            foreach (var stage in Enumerable.Range(102, 4))
                await repository.RecordResultAsync("player-14", stage, 1, 10, default);
            await repository.RecordResultAsync("player-14", 101, 0, 5000, default);
            var advanced = await repository.GetLeaderboardAsync("player-14", 0, 2, default);
            Assert.Equal(1, advanced.PlayerRank);
            Assert.Equal(106, advanced.PlayerHighestUnlockedStageId);
            Assert.Equal(2, advanced.Entries[1].Rank);
            // The current final stage is capped even after its successful clear.
            foreach (var stage in catalog.OrderedStageIds)
                await repository.RecordResultAsync("finisher", stage, 3, 0, default);
            Assert.Equal(catalog.OrderedStageIds[^1], (await repository.GetLeaderboardAsync("finisher", 0, 1, default)).PlayerHighestUnlockedStageId);
            // Legacy records migrated after warmup must also enter the board.
            var ticketPrefix = new PlayTicketOptions().KeyPrefix;
            await database.StringSetAsync($"{ticketPrefix}:{{legacy-player}}:stage-stars:101", 3);
            await repository.GetAsync("legacy-player", default);
            Assert.Equal(102, (await repository.GetLeaderboardAsync("legacy-player", 0, 1, default)).PlayerHighestUnlockedStageId);
        }
        finally
        {
            if (!redis.HasExited) { redis.Kill(entireProcessTree: true); await redis.WaitForExitAsync(); }
            directory.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task PagesPreservePointTieOrderAndReachEveryRanker()
    {
        var executable = ResolveRedisServerPath();
        if (executable is null) return;
        var directory = Directory.CreateTempSubdirectory("timing-redis-ranking-test-");
        var port = ReserveTcpPort();
        using var redis = StartRedis(executable, directory.FullName, port);
        try
        {
            using var connection = await ConnectWithRetryAsync(port);
            var repository = new RedisLeaderboardRepository(
                new StaticRedisConnectionProvider(connection), Options.Create(new LeaderboardOptions()));
            var expected = new InMemoryLeaderboardRepository(TimeProvider.System);
            // Ties cross both the first and second page; insertion order reverses ids.
            foreach (var index in Enumerable.Range(0, 237).Reverse())
            {
                var user = $"player-{index:D3}";
                var points = index < 30 ? 300 : index < 210 ? 100 : 20;
                await repository.IncrementPointsAsync("alltime_points", user, points, CancellationToken.None);
                await expected.IncrementPointsAsync("alltime_points", user, points, CancellationToken.None);
            }
            var all = await repository.GetTopAsync("alltime_points", 300, CancellationToken.None);
            var paged = new List<LeaderboardEntry>();
            foreach (var offset in new[] { 0, 100, 200, 300 })
            {
                var page = await repository.GetPageAsync("alltime_points", offset, 100, CancellationToken.None);
                Assert.Equal(all.Skip(offset).Take(100), page);
                paged.AddRange(page);
            }
            Assert.Equal(237, paged.Count);
            Assert.Equal(237, paged.Select(entry => entry.UserId).Distinct().Count());
            Assert.Equal(Enumerable.Range(1, 237), paged.Select(entry => entry.Rank));
            Assert.Equal(all.OrderByDescending(entry => entry.ScoreMs)
                .ThenBy(entry => entry.AchievedAtUnixMs).ThenBy(entry => entry.UserId, StringComparer.Ordinal), all);
            foreach (var offset in new[] { 29, 30, 99, 100, 175, 209, 210, 236, 237 })
            {
                var page = await repository.GetPageAsync("alltime_points", offset, 17, CancellationToken.None);
                Assert.Equal(all.Skip(offset).Take(17), page);
                var memoryPage = await expected.GetPageAsync("alltime_points", offset, 17, CancellationToken.None);
                Assert.Equal(page.Select(entry => entry.Rank), memoryPage.Select(entry => entry.Rank));
            }
            var top100 = await repository.GetTopAsync("alltime_points", 100, CancellationToken.None);
            Assert.Equal(all.Take(100), top100);

            for (var index = 0; index < 132; index++)
                await repository.SubmitScoreAsync("daily:test", $"daily-{index}", index, CancellationToken.None);
            var dailyPage = await repository.GetPageAsync("daily:test", 100, 100, CancellationToken.None);
            Assert.Equal(Enumerable.Range(101, 32), dailyPage.Select(entry => entry.Rank));
        }
        finally
        {
            if (!redis.HasExited)
            {
                redis.Kill(entireProcessTree: true);
                await redis.WaitForExitAsync();
            }
            directory.Delete(recursive: true);
        }
    }

    private static Process StartRedis(string executable, string directory, int port)
    {
        var startInfo = new ProcessStartInfo(executable)
        {
            CreateNoWindow = true,
            RedirectStandardError = true,
            RedirectStandardOutput = true,
            UseShellExecute = false,
        };
        foreach (var argument in new[]
        {
            "--bind", "127.0.0.1",
            "--port", port.ToString(),
            "--protected-mode", "yes",
            "--save", "",
            "--appendonly", "no",
            "--dir", directory,
            "--loglevel", "warning",
        })
        {
            startInfo.ArgumentList.Add(argument);
        }

        return Process.Start(startInfo) ??
            throw new InvalidOperationException("The ephemeral Redis process did not start.");
    }

    private static async Task<ConnectionMultiplexer> ConnectWithRetryAsync(int port)
    {
        var options = new ConfigurationOptions
        {
            AbortOnConnectFail = false,
            AllowAdmin = true,
            ConnectTimeout = 500,
            EndPoints = { new IPEndPoint(IPAddress.Loopback, port) },
        };
        Exception? lastException = null;
        for (var attempt = 0; attempt < 40; attempt++)
        {
            try
            {
                var connection = await ConnectionMultiplexer.ConnectAsync(options);
                if (connection.IsConnected)
                {
                    return connection;
                }

                connection.Dispose();
            }
            catch (Exception exception) when (
                exception is RedisConnectionException or RedisTimeoutException)
            {
                lastException = exception;
            }

            await Task.Delay(50);
        }

        throw new InvalidOperationException("The ephemeral Redis process was not ready.", lastException);
    }

    private static int ReserveTcpPort()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        return ((IPEndPoint)listener.LocalEndpoint).Port;
    }

    private static string? ResolveRedisServerPath()
    {
        var candidates = new[]
        {
            Environment.GetEnvironmentVariable("TIMING_TEST_REDIS_SERVER"),
            "/opt/homebrew/bin/redis-server",
            "/usr/local/bin/redis-server",
            "/usr/bin/redis-server",
        };
        return candidates.FirstOrDefault(
            candidate => !string.IsNullOrWhiteSpace(candidate) && File.Exists(candidate));
    }

    private sealed class StaticRedisConnectionProvider(IConnectionMultiplexer connection)
        : IRedisConnectionProvider
    {
        public Task<IConnectionMultiplexer> GetConnectionAsync(CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            return Task.FromResult(connection);
        }
    }
}
