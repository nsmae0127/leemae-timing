using StackExchange.Redis;

namespace Timing.Server.Infrastructure.Redis;

public interface IRedisConnectionProvider
{
    Task<IConnectionMultiplexer> GetConnectionAsync(CancellationToken cancellationToken);
}

