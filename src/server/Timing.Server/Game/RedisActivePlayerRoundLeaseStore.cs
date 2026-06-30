using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using StackExchange.Redis;
using Timing.Server.Infrastructure.Redis;

namespace Timing.Server.Game;

public sealed class RedisActivePlayerRoundLeaseStore(
    IRedisConnectionProvider connectionProvider,
    IOptions<ActivePlayerRoundLeaseOptions> leaseOptions,
    IOptions<TimingGameOptions> gameOptions) : IActivePlayerRoundLeaseStore
{
    private const string AcquireScript = """
        local current = redis.call('GET', KEYS[1])
        if not current then
            redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
            return 1
        end
        if current == ARGV[1] then
            redis.call('PEXPIRE', KEYS[1], ARGV[2])
            return 1
        end
        return 0
        """;

    private const string ReleaseScript = """
        if redis.call('GET', KEYS[1]) == ARGV[1] then
            return redis.call('DEL', KEYS[1])
        end
        return 0
        """;

    public async Task<bool> TryAcquireAsync(
        string userId,
        string ownerId,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var result = await database.ScriptEvaluateAsync(
                    AcquireScript,
                    [LeaseKey(userId)],
                    [ownerId, LeaseDurationMs])
                .WaitAsync(OperationTimeout, cancellationToken);
            return (long)result == 1;
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new ActivePlayerRoundLeaseStoreUnavailableException(
                "Redis active round lease acquisition failed.",
                exception);
        }
    }

    public async Task<bool> ReleaseAsync(
        string userId,
        string ownerId,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var result = await database.ScriptEvaluateAsync(
                    ReleaseScript,
                    [LeaseKey(userId)],
                    [ownerId])
                .WaitAsync(OperationTimeout, cancellationToken);
            return (long)result == 1;
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new ActivePlayerRoundLeaseStoreUnavailableException(
                "Redis active round lease release failed.",
                exception);
        }
    }

    private int LeaseDurationMs => checked(
        gameOptions.Value.StartLeadTimeMs +
        gameOptions.Value.MaximumRoundDurationMs +
        leaseOptions.Value.ExpirationGraceMs);

    private TimeSpan OperationTimeout =>
        TimeSpan.FromMilliseconds(leaseOptions.Value.OperationTimeoutMs);

    private string LeaseKey(string userId)
    {
        var userHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(userId)));
        return $"{leaseOptions.Value.KeyPrefix}:{{{userHash}}}";
    }

    private async Task<IDatabase> GetDatabaseAsync(CancellationToken cancellationToken)
    {
        var connection = await connectionProvider.GetConnectionAsync(cancellationToken);
        return connection.GetDatabase();
    }

    private static bool IsDependencyFailure(Exception exception, CancellationToken cancellationToken) =>
        exception is RedisException or TimeoutException or InvalidOperationException or ArgumentException ||
        exception is OperationCanceledException && !cancellationToken.IsCancellationRequested;
}
