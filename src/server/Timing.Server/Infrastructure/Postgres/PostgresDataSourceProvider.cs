using Npgsql;

namespace Timing.Server.Infrastructure.Postgres;

public sealed class PostgresDataSourceProvider(IConfiguration configuration) : IAsyncDisposable
{
    private readonly object _lock = new();
    private NpgsqlDataSource? _dataSource;

    public NpgsqlDataSource GetDataSource()
    {
        if (_dataSource is not null)
        {
            return _dataSource;
        }

        lock (_lock)
        {
            _dataSource ??= CreateDataSource();
            return _dataSource;
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (_dataSource is not null)
        {
            await _dataSource.DisposeAsync();
        }
    }

    private NpgsqlDataSource CreateDataSource()
    {
        var connectionString = configuration.GetConnectionString("Postgres");
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            throw new InvalidOperationException(
                "ConnectionStrings:Postgres is required when Postgres point ledger storage is enabled.");
        }

        return new NpgsqlDataSourceBuilder(connectionString).Build();
    }
}
