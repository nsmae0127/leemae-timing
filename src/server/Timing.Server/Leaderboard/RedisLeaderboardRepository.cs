using System.Globalization;
using Microsoft.Extensions.Options;
using StackExchange.Redis;
using Timing.Server.Infrastructure.Redis;

namespace Timing.Server.Leaderboard;

public sealed class RedisLeaderboardRepository(
    IRedisConnectionProvider connectionProvider,
    IOptions<LeaderboardOptions> options) : ILeaderboardRepository
{
    private static readonly TimeSpan OperationTimeout = TimeSpan.FromMilliseconds(750);

    private const string SubmitScoreScript = """
        local existingMember = redis.call('HGET', KEYS[2], ARGV[1])
        if existingMember then
            local existingScore = redis.call('ZSCORE', KEYS[1], existingMember)
            if existingScore and tonumber(existingScore) <= tonumber(ARGV[2]) then
                local existingRank = redis.call('ZRANK', KEYS[1], existingMember)
                local achievedAt = string.match(existingMember, '^(%d+):')
                redis.call('EXPIRE', KEYS[1], ARGV[3])
                redis.call('EXPIRE', KEYS[2], ARGV[3])
                return {0, existingRank + 1, tonumber(achievedAt)}
            end
        end

        local redisTime = redis.call('TIME')
        local achievedAt = (tonumber(redisTime[1]) * 1000) + math.floor(tonumber(redisTime[2]) / 1000)
        local member = string.format('%013d', achievedAt) .. ':' .. ARGV[1]

        if existingMember then
            redis.call('ZREM', KEYS[1], existingMember)
        end

        redis.call('ZADD', KEYS[1], ARGV[2], member)
        redis.call('HSET', KEYS[2], ARGV[1], member)
        redis.call('EXPIRE', KEYS[1], ARGV[3])
        redis.call('EXPIRE', KEYS[2], ARGV[3])
        local rank = redis.call('ZRANK', KEYS[1], member)
        return {1, rank + 1, achievedAt}
        """;

    public async Task<LeaderboardSubmission> SubmitScoreAsync(
        string seasonId,
        string userId,
        double scoreMs,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var result = await database.ScriptEvaluateAsync(
                    SubmitScoreScript,
                    [ScoresKey(seasonId), UsersKey(seasonId)],
                    [userId, scoreMs, RetentionSeconds])
                .WaitAsync(OperationTimeout, cancellationToken);

            var values = (RedisResult[]?)result ??
                throw new RedisServerException("Unexpected leaderboard script response.");

            return new LeaderboardSubmission(
                IsPersonalBest: (long)values[0] == 1,
                Rank: checked((int)(long)values[1]),
                AchievedAtUnixMs: (long)values[2]);
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new LeaderboardUnavailableException("Redis leaderboard submission failed.", exception);
        }
    }

    public async Task<IReadOnlyList<LeaderboardEntry>> GetTopAsync(
        string seasonId,
        int limit,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var order = IsPointsLeaderboard(seasonId) ? Order.Descending : Order.Ascending;
            var entries = await database.SortedSetRangeByRankWithScoresAsync(
                    ScoresKey(seasonId),
                    0,
                    limit - 1,
                    order)
                .WaitAsync(OperationTimeout, cancellationToken);

            var result = new List<LeaderboardEntry>(entries.Length);
            for (var index = 0; index < entries.Length; index++)
            {
                if (!TryParseMember(
                        entries[index].Element.ToString(),
                        out var userId,
                        out var achievedAtUnixMs))
                {
                    continue;
                }

                result.Add(new LeaderboardEntry(
                    Rank: index + 1,
                    UserId: userId,
                    ScoreMs: entries[index].Score,
                    AchievedAtUnixMs: achievedAtUnixMs));
            }

            return result;
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new LeaderboardUnavailableException("Redis leaderboard query failed.", exception);
        }
    }

    public async Task<LeaderboardStanding?> GetPlayerStandingAsync(
        string seasonId,
        string userId,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var member = await database.HashGetAsync(UsersKey(seasonId), userId)
                .WaitAsync(OperationTimeout, cancellationToken);
            if (!member.HasValue ||
                !TryParseMember(member.ToString(), out _, out var achievedAtUnixMs))
            {
                return null;
            }

            var order = IsPointsLeaderboard(seasonId) ? Order.Descending : Order.Ascending;
            var scoreTask = database.SortedSetScoreAsync(ScoresKey(seasonId), member);
            var rankTask = database.SortedSetRankAsync(ScoresKey(seasonId), member, order);
            await Task.WhenAll(scoreTask, rankTask).WaitAsync(OperationTimeout, cancellationToken);

            var score = await scoreTask;
            var rank = await rankTask;
            return score is null || rank is null
                ? null
                : new LeaderboardStanding(
                    Rank: checked((int)rank.Value + 1),
                    ScoreMs: score.Value,
                    AchievedAtUnixMs: achievedAtUnixMs);
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new LeaderboardUnavailableException("Redis player standing query failed.", exception);
        }
    }

    private long RetentionSeconds => checked(options.Value.RetentionDays * 24L * 60 * 60);

    private string ScoresKey(string seasonId) => $"{options.Value.KeyPrefix}:{{{seasonId}}}:scores";

    private string UsersKey(string seasonId) => $"{options.Value.KeyPrefix}:{{{seasonId}}}:users";

    private async Task<IDatabase> GetDatabaseAsync(CancellationToken cancellationToken)
    {
        var connection = await connectionProvider.GetConnectionAsync(cancellationToken);
        return connection.GetDatabase();
    }

    private static bool IsDependencyFailure(Exception exception, CancellationToken cancellationToken) =>
        exception is RedisException or TimeoutException or InvalidOperationException or ArgumentException ||
        exception is OperationCanceledException && !cancellationToken.IsCancellationRequested;

    private static bool TryParseMember(
        string member,
        out string userId,
        out long achievedAtUnixMs)
    {
        userId = string.Empty;
        achievedAtUnixMs = 0;
        var separator = member.IndexOf(':', StringComparison.Ordinal);
        if (separator <= 0 ||
            !long.TryParse(
                member.AsSpan(0, separator),
                NumberStyles.None,
                CultureInfo.InvariantCulture,
                out achievedAtUnixMs))
        {
            return false;
        }

        userId = member[(separator + 1)..];
        return userId.Length > 0;
    }

    public async Task IncrementPointsAsync(
        string seasonId,
        string userId,
        double points,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var usersKey = UsersKey(seasonId);
            var scoresKey = ScoresKey(seasonId);

            var existingMember = await database.HashGetAsync(usersKey, userId)
                .WaitAsync(OperationTimeout, cancellationToken);
            string member;
            if (existingMember.HasValue)
            {
                member = existingMember.ToString();
            }
            else
            {
                var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                member = $"{now:D13}:{userId}";
                await database.HashSetAsync(usersKey, userId, member)
                    .WaitAsync(OperationTimeout, cancellationToken);
            }

            await database.SortedSetIncrementAsync(scoresKey, member, points)
                .WaitAsync(OperationTimeout, cancellationToken);
            if (IsPersistentLeaderboard(seasonId))
            {
                await database.KeyPersistAsync(scoresKey)
                    .WaitAsync(OperationTimeout, cancellationToken);
                await database.KeyPersistAsync(usersKey)
                    .WaitAsync(OperationTimeout, cancellationToken);
            }
            else
            {
                await database.KeyExpireAsync(scoresKey, TimeSpan.FromSeconds(RetentionSeconds))
                    .WaitAsync(OperationTimeout, cancellationToken);
                await database.KeyExpireAsync(usersKey, TimeSpan.FromSeconds(RetentionSeconds))
                    .WaitAsync(OperationTimeout, cancellationToken);
            }
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new LeaderboardUnavailableException("Redis points increment failed.", exception);
        }
    }

    public async Task<bool> TryAcquireSettlementLockAsync(
        string dayId,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var lockKey = $"{options.Value.KeyPrefix}:settlement:lock:{dayId}";
            return await database.StringSetAsync(lockKey, "settled", TimeSpan.FromDays(7), When.NotExists)
                .WaitAsync(OperationTimeout, cancellationToken);
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new LeaderboardUnavailableException("Redis settlement lock acquisition failed.", exception);
        }
    }

    public async Task ReleaseSettlementLockAsync(
        string dayId,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var lockKey = $"{options.Value.KeyPrefix}:settlement:lock:{dayId}";
            await database.KeyDeleteAsync(lockKey)
                .WaitAsync(OperationTimeout, cancellationToken);
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new LeaderboardUnavailableException("Redis settlement lock release failed.", exception);
        }
    }

    private static bool IsPointsLeaderboard(string seasonId)
    {
        return seasonId.Contains("points", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsPersistentLeaderboard(string seasonId)
    {
        return string.Equals(seasonId, "alltime_points", StringComparison.Ordinal);
    }
}
