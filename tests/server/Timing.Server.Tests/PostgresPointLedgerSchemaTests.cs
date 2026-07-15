using Npgsql;
using Timing.Server.Infrastructure.Postgres;
using Timing.Server.Leaderboard;

namespace Timing.Server.Tests;

public sealed class PostgresPointLedgerSchemaTests
{
    private static readonly PointLedgerEntry Award = new(
        DayId: "20260710",
        UserId: "player-001",
        Rank: 1,
        Points: 100,
        Reason: PointLedgerReasons.DailyRankingSettlement,
        DailyLeaderboardId: "daily:20260710",
        WeeklyLeaderboardId: "weekly_points:20260706",
        MonthlyLeaderboardId: "monthly_points:202607",
        AlltimeLeaderboardId: "alltime_points",
        AwardedAtUnixMs: 1_783_690_200_000);

    [Fact]
    public void InsertAndReadCommandsUseConfiguredNamespace()
    {
        using var connection = new NpgsqlConnection();
        using var qaInsert = PostgresPointLedgerRepository.CreateInsertCommand(
            connection,
            "timing:point-ledger:qa:v1",
            Award);
        using var productionInsert = PostgresPointLedgerRepository.CreateInsertCommand(
            connection,
            "timing:point-ledger:prod:v1",
            Award);
        using var qaRead = PostgresPointLedgerRepository.CreateSelectCommand(
            connection,
            "timing:point-ledger:qa:v1",
            Award.DayId,
            Award.UserId);

        Assert.Equal(
            "timing:point-ledger:qa:v1",
            qaInsert.Parameters["ledger_namespace"].Value);
        Assert.Equal(
            "timing:point-ledger:prod:v1",
            productionInsert.Parameters["ledger_namespace"].Value);
        Assert.Equal(
            "timing:point-ledger:qa:v1",
            qaRead.Parameters["ledger_namespace"].Value);
        Assert.Contains("ledger_namespace = @ledger_namespace", qaRead.CommandText);
    }

    [Fact]
    public void NamespaceMigrationPreservesLegacyRowsAndScopesUniqueness()
    {
        var sql = PostgresSchemaMigrator.PointLedgerNamespaceMigrationSql;

        Assert.Equal(
            "20260711_003_point_ledger_namespace",
            PostgresSchemaMigrator.PointLedgerNamespaceMigrationId);
        Assert.Contains("ADD COLUMN IF NOT EXISTS ledger_namespace", sql);
        Assert.Contains(
            $"SET ledger_namespace = '{PointLedgerOptions.DefaultKeyPrefix}'",
            sql);
        Assert.Contains("ALTER COLUMN ledger_namespace SET NOT NULL", sql);
        Assert.Contains(
            "UNIQUE (ledger_namespace, day_id, user_id, reason)",
            sql);
        Assert.DoesNotContain("DELETE FROM point_ledger_entries", sql);
        Assert.DoesNotContain("DROP TABLE point_ledger_entries", sql);
    }
}
