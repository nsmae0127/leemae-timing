using StackExchange.Redis;

namespace Timing.Server.Infrastructure.Redis;

public sealed class RedisConnectionProvider(IConfiguration configuration)
    : IRedisConnectionProvider, IAsyncDisposable
{
    private static readonly TimeSpan ConnectTimeout = TimeSpan.FromMilliseconds(500);
    private readonly SemaphoreSlim _connectionGate = new(1, 1);
    private IConnectionMultiplexer? _connection;

    public async Task<IConnectionMultiplexer> GetConnectionAsync(CancellationToken cancellationToken)
    {
        if (_connection is { } existing)
        {
            return existing;
        }

        var connectionString = configuration.GetConnectionString("Redis");
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            throw new InvalidOperationException("ConnectionStrings:Redis is not configured.");
        }

        await _connectionGate.WaitAsync(cancellationToken);
        try
        {
            if (_connection is { } initialized)
            {
                return initialized;
            }

            var options = ConfigurationOptions.Parse(connectionString);
            options.AbortOnConnectFail = false;
            options.ConnectTimeout = (int)ConnectTimeout.TotalMilliseconds;
            options.AsyncTimeout = (int)ConnectTimeout.TotalMilliseconds;

            _connection = await ConnectionMultiplexer.ConnectAsync(options)
                .WaitAsync(ConnectTimeout, cancellationToken);
            return _connection;
        }
        finally
        {
            _connectionGate.Release();
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (_connection is not null)
        {
            await _connection.DisposeAsync();
        }

        _connectionGate.Dispose();
    }
}

