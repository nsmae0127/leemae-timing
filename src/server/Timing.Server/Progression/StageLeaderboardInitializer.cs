using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using StackExchange.Redis;
using Timing.Server.Infrastructure.Redis;

namespace Timing.Server.Progression;

// A completed generation survives app restarts. A failed/cancelled generation
// is safe to repeat: projection reads each live source hash atomically.
internal sealed class StageLeaderboardInitializer(
    IRedisConnectionProvider connectionProvider, string prefix, IReadOnlyList<int> stageIds)
{
    private const int BatchSize = 64;
    private static readonly TimeSpan OperationTimeout = TimeSpan.FromMilliseconds(750);
    private static readonly TimeSpan LeaseDuration = TimeSpan.FromSeconds(30);
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly string _stageIdsJson = JsonSerializer.Serialize(stageIds);
    private readonly string _version = "contiguous-v1:" + Convert.ToHexString(
        SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(stageIds))));
    private volatile bool _initialized;

    private const string RenewLease = """
        if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
        return redis.call('PEXPIRE', KEYS[1], ARGV[2])
        """;
    private const string Finish = """
        if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
        redis.call('SET', KEYS[2], ARGV[2])
        return 1
        """;
    private const string ReleaseLease = """
        if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
        return 0
        """;

    public async Task InitializeAsync(CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (_initialized) return;
        await _gate.WaitAsync(cancellationToken);
        try
        {
            if (_initialized) return;
            var connection = await connectionProvider.GetConnectionAsync(cancellationToken);
            var database = connection.GetDatabase();
            var owner = Guid.NewGuid().ToString("N");
            while (true)
            {
                if (await database.StringGetAsync(CompletedKey).WaitAsync(OperationTimeout, cancellationToken) == _version)
                {
                    _initialized = true;
                    return;
                }
                if (await database.StringSetAsync(LeaseKey, owner, LeaseDuration, When.NotExists)
                    .WaitAsync(OperationTimeout, cancellationToken)) break;
                await Task.Delay(100, cancellationToken);
            }

            using var backfill = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            var renewal = MaintainLeaseAsync(database, owner, backfill);
            try
            {
                // Another replica may have completed between our read and SET NX.
                if (await database.StringGetAsync(CompletedKey).WaitAsync(OperationTimeout, backfill.Token) != _version)
                {
                    var keys = new List<RedisKey>(BatchSize);
                    var sourcePrefix = prefix + ":{";
                    foreach (var endpoint in connection.GetEndPoints())
                    {
                        var server = connection.GetServer(endpoint);
                        if (server.IsReplica) continue;
                        await foreach (var key in server.KeysAsync(database.Database, sourcePrefix + "*}:stars", pageSize: BatchSize)
                            .WithCancellation(backfill.Token))
                        {
                            keys.Add(key);
                            if (keys.Count < BatchSize) continue;
                            await ProjectBatchAsync(database, keys, sourcePrefix, owner, backfill.Token);
                            keys.Clear();
                        }
                    }
                    if (keys.Count > 0)
                        await ProjectBatchAsync(database, keys, sourcePrefix, owner, backfill.Token);
                }

                backfill.Token.ThrowIfCancellationRequested();
                var finished = await database.ScriptEvaluateAsync(Finish,
                        [LeaseKey, CompletedKey], [owner, _version])
                    .WaitAsync(OperationTimeout, backfill.Token);
                if ((long)finished != 1) throw new InvalidOperationException("Stage backfill lease expired.");
                _initialized = true;
            }
            finally
            {
                await backfill.CancelAsync();
                try
                {
                    try { await renewal; }
                    catch (OperationCanceledException) when (backfill.IsCancellationRequested) { }
                }
                finally
                {
                    // Never release a replacement owner's lease. TTL covers lost connectivity.
                    try
                    {
                        await database.ScriptEvaluateAsync(ReleaseLease, [LeaseKey], [owner])
                            .WaitAsync(OperationTimeout);
                    }
                    catch (Exception exception) when (exception is RedisException or TimeoutException) { }
                }
            }
        }
        catch (Exception exception) when (exception is RedisException or TimeoutException or InvalidOperationException or ArgumentException)
        {
            throw new StageProgressStoreUnavailableException("Stage leaderboard initialization failed.", exception);
        }
        finally { _gate.Release(); }
    }

    private async Task MaintainLeaseAsync(IDatabase database, string owner, CancellationTokenSource backfill)
    {
        try
        {
            using var timer = new PeriodicTimer(LeaseDuration / 3);
            while (await timer.WaitForNextTickAsync(backfill.Token))
            {
                var renewed = await database.ScriptEvaluateAsync(RenewLease,
                        [LeaseKey], [owner, (long)LeaseDuration.TotalMilliseconds])
                    .WaitAsync(OperationTimeout, backfill.Token);
                if ((long)renewed != 1) throw new InvalidOperationException("Stage backfill lease expired.");
            }
        }
        catch (Exception) when (!backfill.IsCancellationRequested)
        {
            await backfill.CancelAsync();
            throw;
        }
    }

    private async Task ProjectBatchAsync(IDatabase database, List<RedisKey> keys,
        string sourcePrefix, string owner, CancellationToken cancellationToken)
    {
        var renewed = await database.ScriptEvaluateAsync(RenewLease,
                [LeaseKey], [owner, (long)LeaseDuration.TotalMilliseconds])
            .WaitAsync(OperationTimeout, cancellationToken);
        if ((long)renewed != 1) throw new InvalidOperationException("Stage backfill lease expired.");
        var tasks = keys.Select(key => database.ScriptEvaluateAsync(StageLeaderboardScripts.Project,
            [key, (RedisKey)(prefix + ":leaderboard")],
            [key.ToString()[sourcePrefix.Length..^7], _stageIdsJson])).ToArray();
        await Task.WhenAll(tasks).WaitAsync(OperationTimeout, cancellationToken);
    }

    private RedisKey CompletedKey => prefix + ":leaderboard:initialized";
    private RedisKey LeaseKey => prefix + ":leaderboard:initialization-lease";
}
