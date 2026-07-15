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

    internal const string PointLedgerNamespaceMigrationId =
        "20260711_003_point_ledger_namespace";

    internal const string PointLedgerNamespaceMigrationSql =
        """
        ALTER TABLE point_ledger_entries
            ADD COLUMN IF NOT EXISTS ledger_namespace TEXT;

        UPDATE point_ledger_entries
        SET ledger_namespace = 'timing:point-ledger:v1'
        WHERE ledger_namespace IS NULL OR btrim(ledger_namespace) = '';

        ALTER TABLE point_ledger_entries
            ALTER COLUMN ledger_namespace SET DEFAULT 'timing:point-ledger:v1',
            ALTER COLUMN ledger_namespace SET NOT NULL;

        ALTER TABLE point_ledger_entries
            DROP CONSTRAINT IF EXISTS ux_point_ledger_daily_award;

        ALTER TABLE point_ledger_entries
            ADD CONSTRAINT ux_point_ledger_daily_award
                UNIQUE (ledger_namespace, day_id, user_id, reason);

        CREATE INDEX IF NOT EXISTS ix_point_ledger_entries_namespace_user_awarded_at
            ON point_ledger_entries (ledger_namespace, user_id, awarded_at_unix_ms DESC);

        CREATE INDEX IF NOT EXISTS ix_point_ledger_entries_namespace_day_rank
            ON point_ledger_entries (ledger_namespace, day_id, rank);
        """;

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
        new(
            "20260630_002_content_and_player_state",
            """
            CREATE TABLE IF NOT EXISTS content_versions (
                content_version TEXT PRIMARY KEY,
                stage_content_hash TEXT NOT NULL,
                title_content_hash TEXT NOT NULL,
                source TEXT NOT NULL,
                is_active BOOLEAN NOT NULL DEFAULT FALSE,
                published_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );

            CREATE UNIQUE INDEX IF NOT EXISTS ux_content_versions_single_active
                ON content_versions (is_active)
                WHERE is_active;

            CREATE TABLE IF NOT EXISTS stage_world_definitions (
                content_version TEXT NOT NULL REFERENCES content_versions (content_version) ON DELETE CASCADE,
                world_id INTEGER NOT NULL,
                world_name TEXT NOT NULL,
                sort_order INTEGER NOT NULL,
                PRIMARY KEY (content_version, world_id)
            );

            CREATE TABLE IF NOT EXISTS stage_definitions (
                content_version TEXT NOT NULL,
                stage_id INTEGER NOT NULL,
                world_id INTEGER NOT NULL,
                stage_name TEXT NOT NULL,
                sort_order INTEGER NOT NULL,
                target_duration_ms INTEGER NOT NULL CHECK (target_duration_ms > 0),
                blind_start_ms INTEGER NOT NULL CHECK (blind_start_ms >= 0),
                tolerance_star1_ms INTEGER NOT NULL CHECK (tolerance_star1_ms > 0),
                tolerance_star2_ms INTEGER NOT NULL CHECK (tolerance_star2_ms > 0),
                tolerance_star3_ms INTEGER NOT NULL CHECK (tolerance_star3_ms > 0),
                gimmick_type TEXT NOT NULL,
                guide_text TEXT NOT NULL,
                enabled BOOLEAN NOT NULL DEFAULT TRUE,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                PRIMARY KEY (content_version, stage_id),
                FOREIGN KEY (content_version, world_id)
                    REFERENCES stage_world_definitions (content_version, world_id)
                    ON DELETE CASCADE,
                CHECK (tolerance_star3_ms <= tolerance_star2_ms),
                CHECK (tolerance_star2_ms <= tolerance_star1_ms)
            );

            CREATE INDEX IF NOT EXISTS ix_stage_definitions_active_order
                ON stage_definitions (content_version, world_id, sort_order);

            CREATE TABLE IF NOT EXISTS achievement_definitions (
                content_version TEXT NOT NULL REFERENCES content_versions (content_version) ON DELETE CASCADE,
                achievement_id TEXT NOT NULL,
                title TEXT NOT NULL,
                description TEXT NOT NULL,
                rule_json JSONB NOT NULL DEFAULT '{}'::jsonb,
                enabled BOOLEAN NOT NULL DEFAULT TRUE,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                PRIMARY KEY (content_version, achievement_id)
            );

            CREATE TABLE IF NOT EXISTS title_definitions (
                content_version TEXT NOT NULL REFERENCES content_versions (content_version) ON DELETE CASCADE,
                title_id TEXT NOT NULL,
                achievement_id TEXT NOT NULL,
                title_name TEXT NOT NULL,
                category TEXT NOT NULL,
                rarity TEXT NOT NULL,
                description TEXT NOT NULL,
                condition_type TEXT NOT NULL,
                condition_value NUMERIC(12, 3) NOT NULL,
                condition_count INTEGER,
                condition_label TEXT NOT NULL,
                unlock_model TEXT NOT NULL,
                badge_color TEXT NOT NULL,
                enabled BOOLEAN NOT NULL DEFAULT TRUE,
                sort_order INTEGER NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                PRIMARY KEY (content_version, title_id),
                UNIQUE (content_version, achievement_id)
            );

            CREATE INDEX IF NOT EXISTS ix_title_definitions_active_sort
                ON title_definitions (content_version, enabled, sort_order);

            CREATE TABLE IF NOT EXISTS user_profiles (
                user_id TEXT PRIMARY KEY,
                display_name TEXT,
                equipped_achievement_id TEXT,
                total_rounds_played INTEGER NOT NULL DEFAULT 0 CHECK (total_rounds_played >= 0),
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );

            CREATE TABLE IF NOT EXISTS user_stage_progress (
                user_id TEXT NOT NULL REFERENCES user_profiles (user_id) ON DELETE CASCADE,
                stage_id INTEGER NOT NULL,
                stars INTEGER NOT NULL DEFAULT 0 CHECK (stars BETWEEN 0 AND 3),
                best_score_ms NUMERIC(12, 3),
                best_elapsed_ms NUMERIC(12, 3),
                first_cleared_at_unix_ms BIGINT,
                last_played_at_unix_ms BIGINT NOT NULL,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                PRIMARY KEY (user_id, stage_id)
            );

            CREATE INDEX IF NOT EXISTS ix_user_stage_progress_stage
                ON user_stage_progress (stage_id, stars DESC);

            CREATE TABLE IF NOT EXISTS user_achievement_unlocks (
                user_id TEXT NOT NULL REFERENCES user_profiles (user_id) ON DELETE CASCADE,
                achievement_id TEXT NOT NULL,
                unlocked_at_unix_ms BIGINT NOT NULL,
                source TEXT NOT NULL DEFAULT 'round',
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                PRIMARY KEY (user_id, achievement_id)
            );

            CREATE TABLE IF NOT EXISTS user_achievement_metrics (
                user_id TEXT PRIMARY KEY REFERENCES user_profiles (user_id) ON DELETE CASCADE,
                metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );

            CREATE TABLE IF NOT EXISTS round_results (
                round_id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES user_profiles (user_id) ON DELETE CASCADE,
                game_mode TEXT NOT NULL,
                stage_id INTEGER,
                target_duration_ms INTEGER NOT NULL CHECK (target_duration_ms > 0),
                elapsed_ms NUMERIC(12, 3) NOT NULL,
                score_ms NUMERIC(12, 3) NOT NULL,
                tier TEXT NOT NULL,
                stars INTEGER CHECK (stars BETWEEN 0 AND 3),
                gimmick_type TEXT,
                started_at_unix_ms BIGINT,
                stopped_at_unix_ms BIGINT,
                recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );

            CREATE INDEX IF NOT EXISTS ix_round_results_user_recorded_at
                ON round_results (user_id, recorded_at DESC);

            CREATE TABLE IF NOT EXISTS ticket_ledger_entries (
                id BIGSERIAL PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES user_profiles (user_id) ON DELETE CASCADE,
                day_id TEXT NOT NULL,
                change_amount INTEGER NOT NULL CHECK (change_amount <> 0),
                balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
                reason TEXT NOT NULL,
                idempotency_key TEXT,
                stage_id INTEGER,
                receipt_hash TEXT,
                occurred_at_unix_ms BIGINT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );

            CREATE UNIQUE INDEX IF NOT EXISTS ux_ticket_ledger_idempotency
                ON ticket_ledger_entries (user_id, day_id, reason, idempotency_key)
                WHERE idempotency_key IS NOT NULL;

            CREATE INDEX IF NOT EXISTS ix_ticket_ledger_user_day
                ON ticket_ledger_entries (user_id, day_id, created_at DESC);

            CREATE TABLE IF NOT EXISTS leaderboard_point_totals (
                leaderboard_id TEXT NOT NULL,
                user_id TEXT NOT NULL REFERENCES user_profiles (user_id) ON DELETE CASCADE,
                points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                PRIMARY KEY (leaderboard_id, user_id)
            );

            CREATE INDEX IF NOT EXISTS ix_leaderboard_point_totals_rank
                ON leaderboard_point_totals (leaderboard_id, points DESC, updated_at ASC);
            """),
        new(
            PointLedgerNamespaceMigrationId,
            PointLedgerNamespaceMigrationSql),
    ];

    public async Task StartAsync(CancellationToken cancellationToken)
    {
        if (!storageOptions.Value.UsesPostgres())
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
