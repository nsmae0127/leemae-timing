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
        local previousRank = 0
        if existingMember then
            local rank = redis.call('ZRANK', KEYS[1], existingMember)
            if rank then previousRank = rank + 1 end
            local existingScore = redis.call('ZSCORE', KEYS[1], existingMember)
            if existingScore and tonumber(existingScore) <= tonumber(ARGV[2]) then
                local achievedAt = string.match(existingMember, '^(%d+):')
                redis.call('EXPIRE', KEYS[1], ARGV[3])
                redis.call('EXPIRE', KEYS[2], ARGV[3])
                return {0, previousRank, tonumber(achievedAt), previousRank}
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
        return {1, rank + 1, achievedAt, previousRank}
        """;

    private const string IncrementPointsOnceScript = """
        if redis.call('HEXISTS', KEYS[3], ARGV[3]) == 1 then
            return 0
        end

        local member = redis.call('HGET', KEYS[2], ARGV[1])
        if not member then
            local redisTime = redis.call('TIME')
            local achievedAt = (tonumber(redisTime[1]) * 1000) +
                math.floor(tonumber(redisTime[2]) / 1000)
            member = string.format('%013d', achievedAt) .. ':' .. ARGV[1]
            redis.call('HSET', KEYS[2], ARGV[1], member)
        end

        redis.call('HSET', KEYS[3], ARGV[3], 1)
        redis.call('ZINCRBY', KEYS[1], ARGV[2], member)
        if ARGV[5] == '1' then
            redis.call('PERSIST', KEYS[1])
            redis.call('PERSIST', KEYS[2])
        else
            redis.call('EXPIRE', KEYS[1], ARGV[4])
            redis.call('EXPIRE', KEYS[2], ARGV[4])
        end
        redis.call('EXPIRE', KEYS[3], ARGV[4])
        return 1
        """;

    // Redis reverses tied members with ZREVRANGE. Use its bounded page only to
    // identify score groups, then read each group in first-award/member order.
    private const string GetPointPageScript = """
        local offset = tonumber(ARGV[1])
        local limit = tonumber(ARGV[2])
        local seed = redis.call('ZREVRANGE', KEYS[1], offset, offset + limit - 1, 'WITHSCORES')
        local result = {}
        local index = 1
        while index <= #seed do
            local score = seed[index + 1]
            local count = 0
            while index <= #seed and seed[index + 1] == score do
                count = count + 1
                index = index + 2
            end
            local higherCount = redis.call('ZCOUNT', KEYS[1], '(' .. score, '+inf')
            local groupOffset = math.max(0, offset - higherCount)
            local group = redis.call('ZRANGEBYSCORE', KEYS[1], score, score,
                'WITHSCORES', 'LIMIT', groupOffset, count)
            for item = 1, #group do
                table.insert(result, group[item])
            end
        end
        return result
        """;

    // ZRANK uses score ascending/member ascending. Combining it with the counts above
    // and below the player's score produces score-desc/member-asc point rank atomically.
    private const string GetPointStandingScript = """
        local member = redis.call('HGET', KEYS[2], ARGV[1])
        if not member then
            return {}
        end

        local score = redis.call('ZSCORE', KEYS[1], member)
        if not score then
            return {}
        end

        local ascendingRank = redis.call('ZRANK', KEYS[1], member)
        local lowerCount = redis.call('ZCOUNT', KEYS[1], '-inf', '(' .. score)
        local higherCount = redis.call('ZCOUNT', KEYS[1], '(' .. score, '+inf')
        local rank = higherCount + (ascendingRank - lowerCount) + 1
        return {member, score, rank}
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
                AchievedAtUnixMs: (long)values[2],
                PreviousRank: (long)values[3] == 0 ? null : checked((int)(long)values[3]));
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new LeaderboardUnavailableException("Redis leaderboard submission failed.", exception);
        }
    }

    public Task<IReadOnlyList<LeaderboardEntry>> GetTopAsync(
        string seasonId,
        int limit,
        CancellationToken cancellationToken) =>
        GetPageAsync(seasonId, 0, limit, cancellationToken);

    public async Task<IReadOnlyList<LeaderboardEntry>> GetPageAsync(
        string seasonId,
        int offset,
        int limit,
        CancellationToken cancellationToken)
    {
        try
        {
            if (limit <= 0)
            {
                return [];
            }

            var database = await GetDatabaseAsync(cancellationToken);
            if (IsPointsLeaderboard(seasonId))
            {
                var rawEntries = await database.ScriptEvaluateAsync(
                        GetPointPageScript,
                        [ScoresKey(seasonId)],
                        [offset, limit])
                    .WaitAsync(OperationTimeout, cancellationToken);
                var values = (RedisResult[]?)rawEntries ??
                    throw new RedisServerException(
                        "Unexpected point leaderboard script response.");
                if (values.Length % 2 != 0)
                {
                    throw new RedisServerException(
                        "Point leaderboard script returned an incomplete entry.");
                }

                var pointEntries = new List<(string UserId, double Score, long AchievedAt)>(
                    values.Length / 2);
                for (var index = 0; index < values.Length; index += 2)
                {
                    if (!TryParseMember(
                            values[index].ToString(),
                            out var userId,
                            out var achievedAtUnixMs) ||
                        !double.TryParse(
                            values[index + 1].ToString(),
                            NumberStyles.Float,
                            CultureInfo.InvariantCulture,
                            out var score))
                    {
                        throw new RedisServerException(
                            "Point leaderboard script returned an invalid entry.");
                    }

                    pointEntries.Add((userId, score, achievedAtUnixMs));
                }

                return pointEntries
                    .OrderByDescending(entry => entry.Score)
                    .ThenBy(entry => entry.AchievedAt)
                    .ThenBy(entry => entry.UserId, StringComparer.Ordinal)
                    .Take(limit)
                    .Select((entry, index) => new LeaderboardEntry(
                        Rank: offset + index + 1,
                        UserId: entry.UserId,
                        ScoreMs: entry.Score,
                        AchievedAtUnixMs: entry.AchievedAt))
                    .ToList();
            }

            var entries = await database.SortedSetRangeByRankWithScoresAsync(
                    ScoresKey(seasonId),
                    offset,
                    (long)offset + limit - 1,
                    Order.Ascending)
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
                    Rank: offset + index + 1,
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
            if (IsPointsLeaderboard(seasonId))
            {
                var rawStanding = await database.ScriptEvaluateAsync(
                        GetPointStandingScript,
                        [ScoresKey(seasonId), UsersKey(seasonId)],
                        [userId])
                    .WaitAsync(OperationTimeout, cancellationToken);
                var values = (RedisResult[]?)rawStanding ??
                    throw new RedisServerException(
                        "Unexpected point standing script response.");
                if (values.Length == 0)
                {
                    return null;
                }

                if (values.Length != 3 ||
                    !TryParseMember(
                        values[0].ToString(),
                        out _,
                        out var pointAchievedAtUnixMs) ||
                    !double.TryParse(
                        values[1].ToString(),
                        NumberStyles.Float,
                        CultureInfo.InvariantCulture,
                        out var pointScore))
                {
                    throw new RedisServerException(
                        "Point standing script returned an invalid entry.");
                }

                return new LeaderboardStanding(
                    Rank: checked((int)(long)values[2]),
                    ScoreMs: pointScore,
                    AchievedAtUnixMs: pointAchievedAtUnixMs);
            }

            var member = await database.HashGetAsync(UsersKey(seasonId), userId)
                .WaitAsync(OperationTimeout, cancellationToken);
            if (!member.HasValue ||
                !TryParseMember(member.ToString(), out _, out var achievedAtUnixMs))
            {
                return null;
            }

            var scoreTask = database.SortedSetScoreAsync(ScoresKey(seasonId), member);
            var rankTask = database.SortedSetRankAsync(
                ScoresKey(seasonId),
                member,
                Order.Ascending);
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
        _ = await IncrementPointsOnceAsync(
            seasonId,
            userId,
            points,
            $"direct:{Guid.NewGuid():N}",
            cancellationToken);
    }

    public async Task<bool> IncrementPointsOnceAsync(
        string seasonId,
        string userId,
        double points,
        string operationId,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var result = await database.ScriptEvaluateAsync(
                    IncrementPointsOnceScript,
                    [
                        ScoresKey(seasonId),
                        UsersKey(seasonId),
                        PointOperationsKey(seasonId),
                    ],
                    [
                        userId,
                        points,
                        operationId,
                        RetentionSeconds,
                        IsPersistentLeaderboard(seasonId) ? "1" : "0",
                    ])
                .WaitAsync(OperationTimeout, cancellationToken);
            return (long)result == 1;
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new LeaderboardUnavailableException("Redis idempotent points increment failed.", exception);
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
            return await database.StringSetAsync(lockKey, "active", TimeSpan.FromMinutes(30), When.NotExists)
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

    private string PointOperationsKey(string seasonId) =>
        $"{options.Value.KeyPrefix}:{{{seasonId}}}:point-operations";

    private static bool IsPersistentLeaderboard(string seasonId)
    {
        return string.Equals(seasonId, "alltime_points", StringComparison.Ordinal);
    }
}
