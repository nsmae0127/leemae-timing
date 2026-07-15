using Npgsql;

namespace Timing.Server.Infrastructure.Postgres;

public sealed class PostgresReadinessCheck(PostgresDataSourceProvider dataSourceProvider)
{
    private static readonly TimeSpan OperationTimeout = TimeSpan.FromSeconds(2);

    public async Task<bool> IsReadyAsync(CancellationToken cancellationToken)
    {
        try
        {
            await using var connection = await dataSourceProvider
                .GetDataSource()
                .OpenConnectionAsync(cancellationToken)
                .AsTask()
                .WaitAsync(OperationTimeout, cancellationToken);
            await using var command = connection.CreateCommand();
            command.CommandText =
                "SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE migration_id = @migration_id);";
            command.Parameters.AddWithValue(
                "migration_id",
                PostgresSchemaMigrator.PointLedgerNamespaceMigrationId);
            var result = await command.ExecuteScalarAsync(cancellationToken)
                .WaitAsync(OperationTimeout, cancellationToken);

            return result is true;
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            return false;
        }
    }

    private static bool IsDependencyFailure(Exception exception, CancellationToken cancellationToken) =>
        exception is NpgsqlException or TimeoutException or InvalidOperationException or ArgumentException ||
        exception is OperationCanceledException && !cancellationToken.IsCancellationRequested;
}
