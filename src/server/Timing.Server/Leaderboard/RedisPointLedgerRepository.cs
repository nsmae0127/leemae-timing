using System.Text.Json;
using Microsoft.Extensions.Options;
using StackExchange.Redis;
using Timing.Server.Infrastructure.Redis;

namespace Timing.Server.Leaderboard;

public sealed class RedisPointLedgerRepository(
    IRedisConnectionProvider connectionProvider,
    IOptions<PointLedgerOptions> options) : IPointLedgerRepository
{
    private static readonly TimeSpan OperationTimeout = TimeSpan.FromMilliseconds(750);
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public async Task<bool> TryRecordDailyRankingAwardAsync(
        PointLedgerEntry entry,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var serialized = JsonSerializer.Serialize(entry, JsonOptions);
            return await database.HashSetAsync(
                    DailyRankingAwardsKey(entry.DayId),
                    entry.UserId,
                    serialized,
                    When.NotExists)
                .WaitAsync(OperationTimeout, cancellationToken);
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new PointLedgerUnavailableException("Redis point ledger write failed.", exception);
        }
    }

    public async Task<PointLedgerEntry?> GetDailyRankingAwardAsync(
        string dayId,
        string userId,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var value = await database.HashGetAsync(DailyRankingAwardsKey(dayId), userId)
                .WaitAsync(OperationTimeout, cancellationToken);
            return value.HasValue
                ? JsonSerializer.Deserialize<PointLedgerEntry>(value.ToString(), JsonOptions)
                : null;
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new PointLedgerUnavailableException("Redis point ledger query failed.", exception);
        }
    }

    private string DailyRankingAwardsKey(string dayId)
    {
        return $"{options.Value.KeyPrefix}:daily-ranking:{dayId}";
    }

    private async Task<IDatabase> GetDatabaseAsync(CancellationToken cancellationToken)
    {
        var connection = await connectionProvider.GetConnectionAsync(cancellationToken);
        return connection.GetDatabase();
    }

    private static bool IsDependencyFailure(Exception exception, CancellationToken cancellationToken) =>
        exception is RedisException or TimeoutException or InvalidOperationException or ArgumentException ||
        exception is OperationCanceledException && !cancellationToken.IsCancellationRequested;
}
