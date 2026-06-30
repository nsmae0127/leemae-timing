using Microsoft.Extensions.Options;
using Npgsql;
using Timing.Server.Infrastructure.Storage;

namespace Timing.Server.Infrastructure.Postgres;

public sealed class PostgresSchemaMigrator(
    PostgresDataSourceProvider dataSourceProvider,
    IOptions<StorageOptions> storageOptions,
    ILogger<PostgresSchemaMigrator> logger) : IHostedService
{
    private const long AdvisoryLockId = 6_127_012_700_001;

    private static readonly IReadOnlyList<PostgresMigration> Migrations =
    [
        new(
            "20260630_001_point_ledger_entries",
            """
            CREATE TABLE IF NOT EXISTS point_ledger_entries (
                id BIGSERIAL PRIMARY KEY,
                day_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                rank INTEGER NOT NULL CHECK (rank > 0),
                points INTEGER NOT NULL CHECK (points > 0),
                reason TEXT NOT NULL,
                daily_leaderboard_id TEXT NOT NULL,
                weekly_leaderboard_id TEXT NOT NULL,
                monthly_leaderboard_id TEXT NOT NULL,
                alltime_leaderboard_id TEXT NOT NULL,
                awarded_at_unix_ms BIGINT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                CONSTRAINT ux_point_ledger_daily_award UNIQUE (day_id, user_id, reason)
            );

            CREATE INDEX IF NOT EXISTS ix_point_ledger_entries_user_awarded_at
                ON point_ledger_entries (user_id, awarded_at_unix_ms DESC);

            CREATE INDEX IF NOT EXISTS ix_point_ledger_entries_day_rank
                ON point_ledger_entries (day_id, rank);
            """),
    ];

    public async Task StartAsync(CancellationToken cancellationToken)
    {
        if (!storageOptions.Value.IsPointLedgerPostgresMode())
        {
            return;
        }

        await using var connection = await dataSourceProvider
            .GetDataSource()
            .OpenConnectionAsync(cancellationToken);

        await ExecuteNonQueryAsync(
            connection,
            $"SELECT pg_advisory_lock({AdvisoryLockId});",
            cancellationToken);
        try
        {
            await ExecuteNonQueryAsync(
                connection,
                """
                CREATE TABLE IF NOT EXISTS schema_migrations (
                    migration_id TEXT PRIMARY KEY,
                    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
                );
                """,
                cancellationToken);

            foreach (var migration in Migrations)
            {
                if (await HasMigrationAsync(connection, migration.Id, cancellationToken))
                {
                    continue;
                }

                logger.LogInformation("Applying Postgres migration {MigrationId}", migration.Id);
                await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
                await ExecuteNonQueryAsync(connection, migration.Sql, transaction, cancellationToken);
                await RecordMigrationAsync(connection, transaction, migration.Id, cancellationToken);
                await transaction.CommitAsync(cancellationToken);
                logger.LogInformation("Applied Postgres migration {MigrationId}", migration.Id);
            }
        }
        finally
        {
            await ExecuteNonQueryAsync(
                connection,
                $"SELECT pg_advisory_unlock({AdvisoryLockId});",
                CancellationToken.None);
        }
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    private static async Task<bool> HasMigrationAsync(
        NpgsqlConnection connection,
        string migrationId,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE migration_id = @migration_id);";
        command.Parameters.AddWithValue("migration_id", migrationId);
        var result = await command.ExecuteScalarAsync(cancellationToken);
        return result is true;
    }

    private static async Task RecordMigrationAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        string migrationId,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = "INSERT INTO schema_migrations (migration_id) VALUES (@migration_id);";
        command.Parameters.AddWithValue("migration_id", migrationId);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private static async Task ExecuteNonQueryAsync(
        NpgsqlConnection connection,
        string sql,
        NpgsqlTransaction transaction,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql;
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private static async Task ExecuteNonQueryAsync(
        NpgsqlConnection connection,
        string sql,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private sealed record PostgresMigration(string Id, string Sql);
}
