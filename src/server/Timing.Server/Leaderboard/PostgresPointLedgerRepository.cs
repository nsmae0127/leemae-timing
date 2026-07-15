using Microsoft.Extensions.Options;
using Npgsql;
using Timing.Server.Infrastructure.Postgres;

namespace Timing.Server.Leaderboard;

public sealed class PostgresPointLedgerRepository(
    PostgresDataSourceProvider dataSourceProvider,
    IOptions<PointLedgerOptions> options) : IPointLedgerRepository
{
    private static readonly TimeSpan OperationTimeout = TimeSpan.FromSeconds(2);

    internal const string InsertCommandText =
        """
        INSERT INTO point_ledger_entries (
            ledger_namespace,
            day_id,
            user_id,
            rank,
            points,
            reason,
            daily_leaderboard_id,
            weekly_leaderboard_id,
            monthly_leaderboard_id,
            alltime_leaderboard_id,
            awarded_at_unix_ms
        )
        VALUES (
            @ledger_namespace,
            @day_id,
            @user_id,
            @rank,
            @points,
            @reason,
            @daily_leaderboard_id,
            @weekly_leaderboard_id,
            @monthly_leaderboard_id,
            @alltime_leaderboard_id,
            @awarded_at_unix_ms
        )
        ON CONFLICT ON CONSTRAINT ux_point_ledger_daily_award DO NOTHING;
        """;

    internal const string SelectCommandText =
        """
        SELECT day_id, user_id, rank, points, reason,
               daily_leaderboard_id, weekly_leaderboard_id,
               monthly_leaderboard_id, alltime_leaderboard_id,
               awarded_at_unix_ms
        FROM point_ledger_entries
        WHERE ledger_namespace = @ledger_namespace
          AND day_id = @day_id AND user_id = @user_id
          AND reason = @reason
        LIMIT 1;
        """;

    private readonly string ledgerNamespace = options.Value.KeyPrefix;

    public async Task<bool> TryRecordDailyRankingAwardAsync(
        PointLedgerEntry entry,
        CancellationToken cancellationToken)
    {
        try
        {
            await using var connection = await dataSourceProvider
                .GetDataSource()
                .OpenConnectionAsync(cancellationToken)
                .AsTask()
                .WaitAsync(OperationTimeout, cancellationToken);
            await using var command = CreateInsertCommand(connection, ledgerNamespace, entry);

            var affectedRows = await command.ExecuteNonQueryAsync(cancellationToken)
                .WaitAsync(OperationTimeout, cancellationToken);
            return affectedRows == 1;
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new PointLedgerUnavailableException("Postgres point ledger write failed.", exception);
        }
    }

    public async Task<PointLedgerEntry?> GetDailyRankingAwardAsync(
        string dayId,
        string userId,
        CancellationToken cancellationToken)
    {
        try
        {
            await using var connection = await dataSourceProvider
                .GetDataSource()
                .OpenConnectionAsync(cancellationToken)
                .AsTask()
                .WaitAsync(OperationTimeout, cancellationToken);
            await using var command = CreateSelectCommand(connection, ledgerNamespace, dayId, userId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken)
                .WaitAsync(OperationTimeout, cancellationToken);
            if (!await reader.ReadAsync(cancellationToken))
            {
                return null;
            }

            return new PointLedgerEntry(
                DayId: reader.GetString(0),
                UserId: reader.GetString(1),
                Rank: reader.GetInt32(2),
                Points: reader.GetInt32(3),
                Reason: reader.GetString(4),
                DailyLeaderboardId: reader.GetString(5),
                WeeklyLeaderboardId: reader.GetString(6),
                MonthlyLeaderboardId: reader.GetString(7),
                AlltimeLeaderboardId: reader.GetString(8),
                AwardedAtUnixMs: reader.GetInt64(9));
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new PointLedgerUnavailableException("Postgres point ledger query failed.", exception);
        }
    }

    internal static NpgsqlCommand CreateInsertCommand(
        NpgsqlConnection connection,
        string ledgerNamespace,
        PointLedgerEntry entry)
    {
        var command = connection.CreateCommand();
        command.CommandText = InsertCommandText;
        command.Parameters.AddWithValue("ledger_namespace", ledgerNamespace);
        command.Parameters.AddWithValue("day_id", entry.DayId);
        command.Parameters.AddWithValue("user_id", entry.UserId);
        command.Parameters.AddWithValue("rank", entry.Rank);
        command.Parameters.AddWithValue("points", entry.Points);
        command.Parameters.AddWithValue("reason", entry.Reason);
        command.Parameters.AddWithValue("daily_leaderboard_id", entry.DailyLeaderboardId);
        command.Parameters.AddWithValue("weekly_leaderboard_id", entry.WeeklyLeaderboardId);
        command.Parameters.AddWithValue("monthly_leaderboard_id", entry.MonthlyLeaderboardId);
        command.Parameters.AddWithValue("alltime_leaderboard_id", entry.AlltimeLeaderboardId);
        command.Parameters.AddWithValue("awarded_at_unix_ms", entry.AwardedAtUnixMs);
        return command;
    }

    internal static NpgsqlCommand CreateSelectCommand(
        NpgsqlConnection connection,
        string ledgerNamespace,
        string dayId,
        string userId)
    {
        var command = connection.CreateCommand();
        command.CommandText = SelectCommandText;
        command.Parameters.AddWithValue("ledger_namespace", ledgerNamespace);
        command.Parameters.AddWithValue("day_id", dayId);
        command.Parameters.AddWithValue("user_id", userId);
        command.Parameters.AddWithValue("reason", PointLedgerReasons.DailyRankingSettlement);
        return command;
    }

    private static bool IsDependencyFailure(Exception exception, CancellationToken cancellationToken) =>
        exception is NpgsqlException or TimeoutException or InvalidOperationException or ArgumentException ||
        exception is OperationCanceledException && !cancellationToken.IsCancellationRequested;
}
