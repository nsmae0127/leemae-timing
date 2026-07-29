using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using StackExchange.Redis;
using Timing.Server.Infrastructure.Redis;
using Timing.Server.Tickets;

namespace Timing.Server.Tests;

public sealed class RedisPlayTicketRepositoryIntegrationTests
{
    [Fact]
    public async Task RewardLuaIsAtomicIdempotentAndKeepsExistingKeysCompatible()
    {
        var redisServerPath = ResolveRedisServerPath();
        if (redisServerPath is null)
        {
            return;
        }

        var directory = Directory.CreateTempSubdirectory("timing-redis-ticket-test-");
        var port = ReserveTcpPort();
        using var redis = StartRedis(redisServerPath, directory.FullName, port);
        try
        {
            using var firstConnection = await ConnectWithRetryAsync(port);
            var options = Options.Create(new PlayTicketOptions
            {
                KeyPrefix = $"timing:test:{Guid.NewGuid():N}:tickets:v2",
                DailyBaseTickets = 1,
                MaximumShareBonusTickets = 5,
                MaximumAdBonusTickets = 2,
                RetentionDays = 2,
            });
            const string userId = "redis-player";
            const string dayId = "20260719";
            var repository = new RedisPlayTicketRepository(
                new StaticRedisConnectionProvider(firstConnection),
                options);

            var baseTicket = await repository.ConsumeAsync(
                userId,
                dayId,
                CancellationToken.None);
            Assert.True(baseTicket.Consumed);
            Assert.Equal(0, baseTicket.RemainingTickets);

            var receiptIds = Enumerable.Range(0, 20)
                .Select(index => $"ad-operation-{index}")
                .ToArray();
            var grants = await Task.WhenAll(receiptIds.Select(receiptId =>
                repository.GrantAdBonusAsync(
                    userId,
                    dayId,
                    receiptId,
                    CancellationToken.None)));

            var grantedIndex = Assert.Single(
                grants.Select((grant, index) => (grant, index)),
                candidate => candidate.grant.Status == AdTicketGrantStatus.Granted).index;
            var grantedReceiptId = receiptIds[grantedIndex];
            var grantedState = await repository.GetStateAsync(
                userId,
                dayId,
                CancellationToken.None);
            Assert.Equal(1, grantedState.RemainingTickets);
            Assert.Equal(1, grantedState.AdBonusTicketsGrantedToday);

            firstConnection.Close();

            using var secondConnection = await ConnectWithRetryAsync(port);
            var restartedRepository = new RedisPlayTicketRepository(
                new StaticRedisConnectionProvider(secondConnection),
                options);
            var duplicate = await restartedRepository.GrantAdBonusAsync(
                userId,
                dayId,
                grantedReceiptId,
                CancellationToken.None);
            Assert.Equal(AdTicketGrantStatus.AlreadyClaimed, duplicate.Status);
            Assert.Equal(1, duplicate.RemainingTickets);

            _ = await restartedRepository.ConsumeAsync(
                userId,
                dayId,
                CancellationToken.None);
            var secondAd = await restartedRepository.GrantAdBonusAsync(
                userId,
                dayId,
                "ad-operation-repeat",
                CancellationToken.None);
            Assert.Equal(AdTicketGrantStatus.Granted, secondAd.Status);
            Assert.Equal(1, secondAd.RemainingTickets);
            Assert.Equal(2, secondAd.AdBonusTicketsGrantedToday);

            _ = await restartedRepository.ConsumeAsync(
                userId,
                dayId,
                CancellationToken.None);

            var thirdAd = await restartedRepository.GrantAdBonusAsync(
                userId,
                dayId,
                "ad-operation-over-limit",
                CancellationToken.None);
            Assert.Equal(AdTicketGrantStatus.DailyLimitReached, thirdAd.Status);
            Assert.Equal(0, thirdAd.RemainingTickets);
            Assert.Equal(2, thirdAd.AdBonusTicketsGrantedToday);

            var share = await restartedRepository.GrantShareBonusAsync(
                userId,
                dayId,
                "share-operation-1",
                5,
                CancellationToken.None);
            Assert.Equal(ShareTicketGrantStatus.Granted, share.Status);
            Assert.Equal(5, share.RemainingTickets);
            Assert.Equal(5, share.ShareBonusTicketsGrantedToday);
            Assert.Equal(5, share.TicketsGranted);

            var duplicateShare = await restartedRepository.GrantShareBonusAsync(
                userId,
                dayId,
                "share-operation-1",
                1,
                CancellationToken.None);
            Assert.Equal(ShareTicketGrantStatus.AlreadyClaimed, duplicateShare.Status);
            Assert.Equal(5, duplicateShare.RemainingTickets);
            Assert.Equal(5, duplicateShare.TicketsGranted);

            const string sequentialUserId = "redis-player-sequential";
            _ = await restartedRepository.ConsumeAsync(
                sequentialUserId,
                dayId,
                CancellationToken.None);
            for (var index = 1; index <= 5; index++)
            {
                var sequentialShare = await restartedRepository.GrantShareBonusAsync(
                    sequentialUserId,
                    dayId,
                    $"share-operation-sequential-{index}",
                    1,
                    CancellationToken.None);
                Assert.Equal(ShareTicketGrantStatus.Granted, sequentialShare.Status);
                Assert.Equal(1, sequentialShare.RemainingTickets);
                Assert.Equal(index, sequentialShare.ShareBonusTicketsGrantedToday);
                Assert.Equal(1, sequentialShare.TicketsGranted);

                _ = await restartedRepository.ConsumeAsync(
                    sequentialUserId,
                    dayId,
                    CancellationToken.None);
            }

            var sixthSequentialShare = await restartedRepository.GrantShareBonusAsync(
                sequentialUserId,
                dayId,
                "share-operation-sequential-6",
                1,
                CancellationToken.None);
            Assert.Equal(
                ShareTicketGrantStatus.DailyLimitReached,
                sixthSequentialShare.Status);

            var database = secondConnection.GetDatabase();
            var userHashTag = $"{{{userId}}}";
            var remainingKey = $"{options.Value.KeyPrefix}:{userHashTag}:{dayId}:remaining";
            var adCountKey = $"{options.Value.KeyPrefix}:{userHashTag}:{dayId}:ad-count";
            var adReceiptKey =
                $"{options.Value.KeyPrefix}:{userHashTag}:{dayId}:ad-receipt:{Hash(grantedReceiptId)}";
            var shareCountKey = $"{options.Value.KeyPrefix}:{userHashTag}:{dayId}:share-count";
            var shareReceiptKey =
                $"{options.Value.KeyPrefix}:{userHashTag}:{dayId}:share-receipt:{Hash("share-operation-1")}";
            const string legacyShareReceiptId = "share-operation-from-v1";
            var legacyShareReceiptKey =
                $"{options.Value.KeyPrefix}:{userHashTag}:{dayId}:share-receipt:{Hash(legacyShareReceiptId)}";

            Assert.Equal(2, (int)await database.StringGetAsync(adCountKey));
            Assert.Equal(5, (int)await database.StringGetAsync(shareCountKey));
            Assert.Equal(5, (int)await database.StringGetAsync(shareReceiptKey));
            Assert.True(await database.KeyExistsAsync(adReceiptKey));
            Assert.True(await database.KeyExistsAsync(shareReceiptKey));
            await database.StringSetAsync(
                legacyShareReceiptKey,
                "1",
                TimeSpan.FromDays(2));
            var legacyDuplicate = await restartedRepository.GrantShareBonusAsync(
                userId,
                dayId,
                legacyShareReceiptId,
                2,
                CancellationToken.None);
            Assert.Equal(ShareTicketGrantStatus.AlreadyClaimed, legacyDuplicate.Status);
            Assert.Equal(1, legacyDuplicate.TicketsGranted);

            foreach (var key in new[]
            {
                remainingKey,
                adCountKey,
                adReceiptKey,
                shareCountKey,
                shareReceiptKey,
                legacyShareReceiptKey,
            })
            {
                var ttl = await database.KeyTimeToLiveAsync(key);
                Assert.NotNull(ttl);
                Assert.InRange(ttl.Value, TimeSpan.FromHours(47), TimeSpan.FromHours(48));
                Assert.Contains(userHashTag, key, StringComparison.Ordinal);
            }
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

    private static string Hash(string value) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));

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
