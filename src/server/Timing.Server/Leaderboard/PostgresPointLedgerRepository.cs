using Npgsql;
using Timing.Server.Infrastructure.Postgres;

namespace Timing.Server.Leaderboard;

public sealed class PostgresPointLedgerRepository(
    PostgresDataSourceProvider dataSourceProvider) : IPointLedgerRepository
{
    private static readonly TimeSpan OperationTimeout = TimeSpan.FromSeconds(2);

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
            await using var command = connection.CreateCommand();
            command.CommandText =
                """
                INSERT INTO point_ledger_entries (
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

            var affectedRows = await command.ExecuteNonQueryAsync(cancellationToken)
                .WaitAsync(OperationTimeout, cancellationToken);
            return affectedRows == 1;
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new PointLedgerUnavailableException("Postgres point ledger write failed.", exception);
        }
    }

    private static bool IsDependencyFailure(Exception exception, CancellationToken cancellationToken) =>
        exception is NpgsqlException or TimeoutException or InvalidOperationException or ArgumentException ||
        exception is OperationCanceledException && !cancellationToken.IsCancellationRequested;
}
