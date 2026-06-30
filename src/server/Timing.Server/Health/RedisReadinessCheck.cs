using StackExchange.Redis;
using Timing.Server.Infrastructure.Redis;

namespace Timing.Server.Health;

public sealed class RedisReadinessCheck(
    IRedisConnectionProvider connectionProvider,
    ILogger<RedisReadinessCheck> logger) : IRedisReadinessCheck
{
    private static readonly TimeSpan CheckTimeout = TimeSpan.FromMilliseconds(500);

    public async Task<bool> IsReadyAsync(CancellationToken cancellationToken)
    {
        try
        {
            var connection = await connectionProvider.GetConnectionAsync(cancellationToken);
            await connection.GetDatabase().PingAsync().WaitAsync(CheckTimeout, cancellationToken);
            return true;
        }
        catch (Exception exception) when (
            exception is RedisException or TimeoutException or OperationCanceledException or
                ArgumentException or InvalidOperationException)
        {
            if (exception is OperationCanceledException && cancellationToken.IsCancellationRequested)
            {
                throw;
            }

            logger.LogWarning(exception, "Redis readiness check failed");
            return false;
        }
    }
}
