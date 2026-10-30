using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using Microsoft.Extensions.Configuration;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Logging.Abstractions;
using StackExchange.Redis;
using Timing.Server.Authentication;
using Timing.Server.Infrastructure.Redis;
using Timing.Server.Infrastructure.Storage;
using Timing.Server.Leaderboard;
using Timing.Server.Observability;

namespace Timing.Server.Tests;

public sealed class AppleDataDeletionIntegrationTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ErasesIosRecordsWithoutTouchingOtherUsersOrTossNamespaces(bool analyticsEnabled)
    {
        var executable = new[] { Environment.GetEnvironmentVariable("TIMING_TEST_REDIS_SERVER"),
            "/opt/homebrew/bin/redis-server", "/usr/bin/redis-server", "/usr/local/bin/redis-server" }.FirstOrDefault(File.Exists);
        Assert.NotNull(executable);
        using var reservation = new TcpListener(IPAddress.Loopback, 0);
        reservation.Start();
        var port = ((IPEndPoint)reservation.LocalEndpoint).Port;
        reservation.Stop();
        var directory = Directory.CreateTempSubdirectory("timing-ios-deletion-");
        var start = new ProcessStartInfo(executable) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false };
        foreach (var argument in new[] { "--bind", "127.0.0.1", "--port", port.ToString(), "--save", "", "--appendonly", "no", "--dir", directory.FullName }) start.ArgumentList.Add(argument);
        using var process = Process.Start(start)!;
        try
        {
            using var connection = await ConnectionMultiplexer.ConnectAsync($"127.0.0.1:{port},abortConnect=false,connectTimeout=500,connectRetry=10,allowAdmin=true");
            var database = connection.GetDatabase();
            await database.PingAsync();
            var provider = new Provider(connection);
            var user = "apple-user-" + AppleSessionService.Hash("ios-delete-user");
            var other = "apple-user-" + new string('b', 64);
            var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> {
                ["StageProgress:KeyPrefix"] = "timing:ios:stages", ["Achievements:KeyPrefix"] = "timing:ios:achievements",
                ["PlayTickets:KeyPrefix"] = "timing:ios:tickets", ["ActiveRoundLease:KeyPrefix"] = "timing:ios:lease",
                ["Leaderboard:KeyPrefix"] = "timing:ios:ranking", ["PointLedger:KeyPrefix"] = "timing:ios:ledger",
                ["GameAnalytics:Enabled"] = analyticsEnabled.ToString(),
                ["GameAnalytics:KeyPrefix"] = IosGameAnalyticsPolicy.KeyPrefix,
                ["GameAnalytics:DailyRetentionDays"] = "90",
            }).Build();
            var analyticsKey = IosGameAnalyticsPolicy.KeyPrefix + ":{20261022}:counters";
            using var metrics = new GameAnalyticsRuntimeMetrics();
            using var recorder = new RedisGameAnalyticsRecorder(provider,
                Options.Create(new GameAnalyticsOptions { Enabled = analyticsEnabled, KeyPrefix = IosGameAnalyticsPolicy.KeyPrefix }),
                metrics, new OperationalLogThrottler(TimeProvider.System), NullLogger<RedisGameAnalyticsRecorder>.Instance);
            await recorder.StartAsync(default);
            recorder.AuthenticationSucceeded("20261022", user);
            recorder.AuthenticationSucceeded("20261022", user);
            recorder.RoundStarted(new("20261022", user, "story", 101, "None", false, false));
            recorder.RoundCompleted(new("20261022", user, "story", 101, "None", false, 10, 5010, 5000, 20));
            recorder.RoundEnriched(new("20261022", user, "story", 101, "TimeMaster", 3, true, false, true, false));
            recorder.AdRewardClaim("20261022", "pending");
            recorder.AdRewardClaim("20261022", "granted");
            using (var drain = new CancellationTokenSource(TimeSpan.FromSeconds(5)))
                await recorder.StopAsync(drain.Token);
            if (analyticsEnabled)
            {
                Assert.Equal(1, await database.HyperLogLogLengthAsync(IosGameAnalyticsPolicy.KeyPrefix + ":{20261022}:active-users"));
                Assert.Equal("1", (string?)await database.HashGetAsync(analyticsKey, "round.completed.total"));
                Assert.Equal("1", (string?)await database.HashGetAsync(analyticsKey, "story.stage.101.clear"));
                Assert.Equal("1", (string?)await database.HashGetAsync(analyticsKey, "ticket.ad.pending"));
                Assert.Equal("1", (string?)await database.HashGetAsync(analyticsKey, "ticket.ad.granted"));
                Assert.InRange((await database.KeyTimeToLiveAsync(analyticsKey))!.Value.TotalDays, 89, 90);
                Assert.DoesNotContain(await database.HashGetAllAsync(analyticsKey), entry => entry.ToString().Contains(user, StringComparison.Ordinal));
            }
            else Assert.False(await database.KeyExistsAsync(analyticsKey));
            var ranking = new RedisLeaderboardRepository(provider, Options.Create(new LeaderboardOptions { KeyPrefix = "timing:ios:ranking" }));
            await ranking.SubmitScoreAsync("daily:20261022", user, 1, default);
            await ranking.SubmitScoreAsync("daily:20261022", other, 2, default);
            await ranking.IncrementPointsOnceAsync("alltime_points", user, 100, "daily-ranking:20261022:" + user, default);
            await ranking.IncrementPointsOnceAsync("alltime_points", other, 80, "daily-ranking:20261022:" + other, default);
            var owned = new[] { $"timing:ios:stages:{{{user}}}:stars", $"timing:ios:stages:{{{user}}}:legacy-migrated:v1", $"timing:ios:achievements:{{{user}}}:title",
                $"timing:ios:tickets:{{{user}}}:20261022:remaining", "timing:ios:lease:{" + AppleSessionService.Hash(user).ToUpperInvariant() + "}" };
            foreach (var key in owned) await database.StringSetAsync(key, "private");
            var tossKey = $"timing:toss:stages:{{{user}}}:stars";
            var otherKey = $"timing:ios:stages:{{{other}}}:stars";
            await database.StringSetAsync(tossKey, "keep");
            await database.StringSetAsync(otherKey, "keep");
            await database.HashSetAsync("timing:ios:ledger:daily-ranking:20261022", user, "private award");
            await database.HashSetAsync("timing:ios:ledger:daily-ranking:20261022", other, "keep award");
            await database.SortedSetAddAsync("timing:ios:stages:leaderboard", user, 120);
            await database.SortedSetAddAsync("timing:ios:stages:leaderboard", other, 110);
            var storage = Options.Create(new StorageOptions { Mode = "Redis", PointLedgerMode = "Redis" });
            var deletion = new AppleUserDataDeletion(provider, config, storage);
            var clock = new ManualTimeProvider(DateTimeOffset.UtcNow);
            var sessions = new AppleSessionStore(provider, storage, Options.Create(new AppleOptions()), clock);
            var apple = new AppleClient();
            var service = new AppleSessionService(sessions, apple, new EphemeralDataProtectionProvider(), clock);
            async Task<string> SignIn() => (await service.SignInAsync(new(await service.ChallengeAsync(default), "identity", "code"), default))!;
            var first = await SignIn();
            var second = await SignIn();
            var session = (await service.ResolveAsync(first, default))!;
            Assert.Equal(user, session.UserId);
            await service.RevokeAsync(first, session, default);
            await service.ProcessDeletionAsync("deletion:" + user, deletion, default);
            Assert.True(await database.KeyExistsAsync(owned[0])); // Active writes are allowed to drain before erasure.
            Assert.Null(await service.ResolveAsync(second, default));
            clock.Advance(TimeSpan.FromMinutes(1));
            await service.ProcessDeletionAsync("deletion:" + user, deletion, default);
            Assert.Equal(1, apple.Revocations);
            await deletion.DeleteAsync(user, default);
            foreach (var key in owned) Assert.False(await database.KeyExistsAsync(key));
            // Historical aggregate totals have no removable per-account record.
            // Deletion still erases all account stores when aggregation is enabled.
            Assert.Equal(analyticsEnabled, await database.KeyExistsAsync(analyticsKey));
            Assert.Equal("keep", (string?)await database.StringGetAsync(tossKey));
            Assert.Equal("keep", (string?)await database.StringGetAsync(otherKey));
            Assert.Null(await database.SortedSetScoreAsync("timing:ios:stages:leaderboard", user));
            Assert.Equal(110, await database.SortedSetScoreAsync("timing:ios:stages:leaderboard", other));
            Assert.Null(await ranking.GetPlayerStandingAsync("daily:20261022", user, default));
            Assert.Null(await ranking.GetPlayerStandingAsync("alltime_points", user, default));
            Assert.NotNull(await ranking.GetPlayerStandingAsync("alltime_points", other, default));
            Assert.False(await database.HashExistsAsync("timing:ios:ranking:{alltime_points}:point-operations", "daily-ranking:20261022:" + user));
            Assert.False(await database.HashExistsAsync("timing:ios:ledger:daily-ranking:20261022", user));
            Assert.True(await database.HashExistsAsync("timing:ios:ledger:daily-ranking:20261022", other));
            Assert.Null(await sessions.GetAsync("deletion:" + user, default));
            Assert.Null(await sessions.GetAsync("deleting:" + user, default));
            Assert.NotNull(await sessions.GetAsync("generation:" + user, default));
            Assert.Null(await service.ResolveAsync(second, default));
            Assert.NotNull(await service.ResolveAsync(await SignIn(), default));
        }
        finally
        {
            if (!process.HasExited) { process.Kill(entireProcessTree: true); await process.WaitForExitAsync(); }
            directory.Delete(recursive: true);
        }
    }
    private sealed class Provider(IConnectionMultiplexer connection) : IRedisConnectionProvider
    {
        public Task<IConnectionMultiplexer> GetConnectionAsync(CancellationToken ct) => Task.FromResult(connection);
    }
    private sealed class AppleClient : IAppleIdentityClient
    {
        public int Revocations { get; private set; }
        public Task<string?> ValidateAsync(string token, string? nonce, CancellationToken ct) => Task.FromResult<string?>("ios-delete-user");
        public Task<AppleTokenResponse> ExchangeAsync(string value, bool refresh, CancellationToken ct) => Task.FromResult(new AppleTokenResponse("identity", "refresh"));
        public Task RevokeAsync(string token, CancellationToken ct) { Revocations++; return Task.CompletedTask; }
    }
}
