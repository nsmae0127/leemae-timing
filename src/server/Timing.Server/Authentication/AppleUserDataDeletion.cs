using Microsoft.Extensions.Options;
using StackExchange.Redis;
using Timing.Server.Infrastructure.Redis;
using Timing.Server.Infrastructure.Storage;
using Timing.Server.Observability;

namespace Timing.Server.Authentication;

// iOS account data is isolated from Toss. Daily counters/HLLs contain no
// enumerable account records; their aggregate contributions expire separately.
public sealed class AppleUserDataDeletion(IRedisConnectionProvider redis, IConfiguration config, IOptions<StorageOptions> storage)
{
    public async Task DeleteAsync(string userId, CancellationToken ct)
    {
        if (!userId.StartsWith("apple-user-", StringComparison.Ordinal) || !AppleSessionService.IsToken(userId[11..]))
            throw new InvalidOperationException("Invalid Apple user identifier.");
        if (storage.Value.IsMemoryMode() || !storage.Value.IsPointLedgerRedisMode() || !IosGameAnalyticsPolicy.IsAllowed(config))
            throw new InvalidOperationException("Apple accounts require Redis storage/ledger and isolated, bounded daily analytics.");
        var prefixes = new[] { "StageProgress", "Achievements", "PlayTickets", "ActiveRoundLease", "Leaderboard", "PointLedger" }
            .Select(section => config[$"{section}:KeyPrefix"] ?? "").ToArray();
        if (prefixes.Any(prefix => !prefix.StartsWith("timing:ios:", StringComparison.Ordinal) || prefix.IndexOfAny(['*', '?', '[', ']']) >= 0))
            throw new InvalidOperationException("iOS stores must use isolated timing:ios: prefixes.");
        var connection = await redis.GetConnectionAsync(ct);
        var database = connection.GetDatabase();
        var leaseHash = AppleSessionService.Hash(userId).ToUpperInvariant();
        foreach (var endpoint in connection.GetEndPoints())
        {
            var server = connection.GetServer(endpoint);
            if (server.IsReplica) continue;
            foreach (var prefix in prefixes)
            {
                await foreach (var key in server.KeysAsync(database.Database, prefix + ":*").WithCancellation(ct))
                {
                    var name = key.ToString();
                    if (name.Contains("{" + userId + "}", StringComparison.Ordinal) ||
                        name == prefixes[3] + ":{" + leaseHash + "}")
                    {
                        await database.KeyDeleteAsync(key).WaitAsync(ct);
                        continue;
                    }
                    if (await database.KeyTypeAsync(key).WaitAsync(ct) != RedisType.Hash) continue;
                    if (name.EndsWith(":users", StringComparison.Ordinal))
                    {
                        await database.ScriptEvaluateAsync("local m=redis.call('HGET',KEYS[1],ARGV[1]); if m then redis.call('ZREM',KEYS[2],m); redis.call('HDEL',KEYS[1],ARGV[1]); end; return 1",
                            [key, (RedisKey)(name[..^6] + ":scores")], [userId]).WaitAsync(ct);
                    }
                    else if (name.EndsWith(":point-operations", StringComparison.Ordinal))
                    {
                        await foreach (var entry in database.HashScanAsync(key, "*:" + userId).WithCancellation(ct))
                            await database.HashDeleteAsync(key, entry.Name).WaitAsync(ct);
                    }
                    else if (name.StartsWith(prefixes[^1] + ":", StringComparison.Ordinal))
                        await database.HashDeleteAsync(key, userId).WaitAsync(ct);
                }
            }
        }
        // Remove the shared stage index after deleting all source hashes.
        // Concurrent backfill can no longer project this account's progress.
        await database.SortedSetRemoveAsync(prefixes[0] + ":leaderboard", userId).WaitAsync(ct);
    }
}

public sealed class AppleDeletionWorker(AppleSessionStore store, AppleSessionService sessions, AppleUserDataDeletion deletion,
    IOptions<AuthenticationOptions> auth, ILogger<AppleDeletionWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!auth.Value.IsAppleMode()) return;
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
        do
        {
            try
            {
                await foreach (var key in store.KeysAsync("deletion:*", stoppingToken))
                {
                    try { await sessions.ProcessDeletionAsync(key, deletion, stoppingToken); }
                    catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { return; }
                    catch (Exception) { logger.LogWarning("An Apple account deletion is pending and will be retried."); }
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { return; }
            catch (Exception) { logger.LogWarning("Apple account deletion is pending and will be retried."); }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
