using Microsoft.Extensions.Options;
using StackExchange.Redis;
using Timing.Server.Infrastructure.Redis;

namespace Timing.Server.Achievements;

public sealed class RedisAchievementRepository(
    IRedisConnectionProvider connectionProvider,
    IOptions<AchievementOptions> options) : IAchievementRepository
{
    private static readonly TimeSpan OperationTimeout = TimeSpan.FromMilliseconds(750);

    private const string RecordRoundScript = """
        local redisTime = redis.call('TIME')
        local unlockedAt = (tonumber(redisTime[1]) * 1000) + math.floor(tonumber(redisTime[2]) / 1000)
        local rounds = redis.call('HINCRBY', KEYS[2], 'rounds', 1)
        local newlyUnlocked = {}

        local function unlock(achievementId)
            if redis.call('HSETNX', KEYS[1], achievementId, unlockedAt) == 1 then
                table.insert(newlyUnlocked, achievementId)
            end
        end

        if rounds >= 10 then
            unlock(ARGV[1])
        end

        if rounds >= 50 then
            unlock(ARGV[2])
        end

        if rounds >= 100 then
            unlock(ARGV[3])
        end

        local precision100Qualified = ARGV[14] == '1'
        if precision100Qualified then
            local precision100Rounds = redis.call('HINCRBY', KEYS[2], 'precision100Rounds', 1)
            local precision100Streak = redis.call('HINCRBY', KEYS[2], 'precision100Streak', 1)
            if precision100Rounds >= 10 then
                unlock(ARGV[4])
            end
            if precision100Streak >= 5 then
                unlock(ARGV[7])
            end
        else
            redis.call('HSET', KEYS[2], 'precision100Streak', 0)
        end

        local precision50Qualified = ARGV[15] == '1'
        if precision50Qualified then
            local precisionRounds = redis.call('HINCRBY', KEYS[2], 'precision50Rounds', 1)
            local precision50Streak = redis.call('HINCRBY', KEYS[2], 'precision50Streak', 1)
            if precisionRounds >= 10 then
                unlock(ARGV[5])
            end
            if precision50Streak >= 3 then
                unlock(ARGV[8])
            end
        else
            redis.call('HSET', KEYS[2], 'precision50Streak', 0)
        end

        if ARGV[16] == '1' then
            local precision10Rounds = redis.call('HINCRBY', KEYS[2], 'precision10Rounds', 1)
            if precision10Rounds >= 5 then
                unlock(ARGV[6])
            end
        end

        if ARGV[17] == '1' and ARGV[22] ~= '' and
            redis.call('SADD', KEYS[3], ARGV[22]) == 1 then
            local storyClears = redis.call('HINCRBY', KEYS[2], 'storyClears', 1)
            if storyClears >= 10 then
                unlock(ARGV[9])
            end
        end

        if ARGV[18] == '1' and ARGV[22] ~= '' and
            redis.call('SADD', KEYS[4], ARGV[22]) == 1 then
            local storyThreeStars = redis.call('HINCRBY', KEYS[2], 'storyThreeStars', 1)
            if storyThreeStars >= 10 then
                unlock(ARGV[10])
            end
        end

        if ARGV[19] == '1' then
            local ranking50Rounds = redis.call('HINCRBY', KEYS[2], 'ranking50Rounds', 1)
            if ranking50Rounds >= 3 then
                unlock(ARGV[11])
            end
        end

        if ARGV[20] == '1' then
            local blind50Rounds = redis.call('HINCRBY', KEYS[2], 'blind50Rounds', 1)
            if blind50Rounds >= 3 then
                unlock(ARGV[12])
            end
        end

        if ARGV[21] == '1' then
            local slowRounds = redis.call('HINCRBY', KEYS[2], 'slowRounds', 1)
            if slowRounds >= 10 then
                unlock(ARGV[13])
            end
        end

        for index = 23, #ARGV do
            unlock(ARGV[index])
        end

        local result = {rounds, unlockedAt}
        for _, achievementId in ipairs(newlyUnlocked) do
            table.insert(result, achievementId)
        end
        return result
        """;

    private const string EquipTitleScript = """
        if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 0 then
            return 0
        end
        redis.call('SET', KEYS[2], ARGV[1])
        return 1
        """;

    public async Task<AchievementRecording> RecordRoundAsync(
        string userId,
        AchievementRoundMetrics metrics,
        IReadOnlyList<string> candidateAchievementIds,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var arguments = new RedisValue[candidateAchievementIds.Count + 22];
            arguments[0] = AchievementCatalog.TenRoundsId;
            arguments[1] = AchievementCatalog.FiftyRoundsId;
            arguments[2] = AchievementCatalog.HundredRoundsId;
            arguments[3] = AchievementCatalog.PrecisionApprenticeId;
            arguments[4] = AchievementCatalog.PrecisionMasterId;
            arguments[5] = AchievementCatalog.StopwatchAvatarId;
            arguments[6] = AchievementCatalog.SteadyStreakId;
            arguments[7] = AchievementCatalog.GoldenStreakId;
            arguments[8] = AchievementCatalog.StoryRunnerId;
            arguments[9] = AchievementCatalog.StarCollectorId;
            arguments[10] = AchievementCatalog.RankingAceId;
            arguments[11] = AchievementCatalog.BlindMasterId;
            arguments[12] = AchievementCatalog.PigeonId;
            arguments[13] = metrics.ScoreMs <= 100 ? "1" : "0";
            arguments[14] = metrics.ScoreMs <= 50 ? "1" : "0";
            arguments[15] = metrics.ScoreMs <= 10 ? "1" : "0";
            arguments[16] = string.Equals(metrics.GameMode, "story", StringComparison.Ordinal) &&
                metrics.StageCleared ? "1" : "0";
            arguments[17] = string.Equals(metrics.GameMode, "story", StringComparison.Ordinal) &&
                metrics.StageStars >= 3 ? "1" : "0";
            arguments[18] = string.Equals(metrics.GameMode, "daily", StringComparison.Ordinal) &&
                metrics.IsRankedAttempt && metrics.ScoreMs <= 50 ? "1" : "0";
            arguments[19] = string.Equals(metrics.GimmickType, "Blind", StringComparison.Ordinal) &&
                metrics.ScoreMs <= 50 ? "1" : "0";
            arguments[20] = metrics.ScoreMs >= 1000 ? "1" : "0";
            arguments[21] = metrics.StageId?.ToString(
                System.Globalization.CultureInfo.InvariantCulture) ?? string.Empty;
            for (var index = 0; index < candidateAchievementIds.Count; index++)
            {
                arguments[index + 22] = candidateAchievementIds[index];
            }

            var result = await database.ScriptEvaluateAsync(
                    RecordRoundScript,
                    [
                        UnlockedKey(userId),
                        StatsKey(userId),
                        ClearedStoryStagesKey(userId),
                        ThreeStarStoryStagesKey(userId),
                    ],
                    arguments)
                .WaitAsync(OperationTimeout, cancellationToken);
            var values = (RedisResult[]?)result ??
                throw new RedisServerException("Unexpected achievement recording response.");
            var unlockedAtUnixMs = (long)values[1];
            var newlyUnlocked = values
                .Skip(2)
                .Select(value => new UnlockedAchievement(value.ToString(), unlockedAtUnixMs))
                .ToList();

            return new AchievementRecording(
                TotalRoundsPlayed: checked((int)(long)values[0]),
                NewlyUnlocked: newlyUnlocked);
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new AchievementStoreUnavailableException("Redis achievement recording failed.", exception);
        }
    }

    public async Task<AchievementProfile> GetProfileAsync(
        string userId,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var unlockedTask = database.HashGetAllAsync(UnlockedKey(userId));
            var roundsTask = database.HashGetAsync(StatsKey(userId), "rounds");
            var titleTask = database.StringGetAsync(TitleKey(userId));
            await Task.WhenAll(unlockedTask, roundsTask, titleTask)
                .WaitAsync(OperationTimeout, cancellationToken);

            var unlocked = (await unlockedTask)
                .Select(entry => new UnlockedAchievement(entry.Name.ToString(), (long)entry.Value))
                .OrderBy(entry => entry.UnlockedAtUnixMs)
                .ThenBy(entry => entry.Id, StringComparer.Ordinal)
                .ToList();
            var rounds = await roundsTask;
            var title = await titleTask;

            return new AchievementProfile(
                TotalRoundsPlayed: rounds.HasValue ? (int)rounds : 0,
                Unlocked: unlocked,
                EquippedAchievementId: title.HasValue ? title.ToString() : null);
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new AchievementStoreUnavailableException("Redis achievement profile query failed.", exception);
        }
    }

    public async Task<bool> EquipTitleAsync(
        string userId,
        string achievementId,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var result = await database.ScriptEvaluateAsync(
                    EquipTitleScript,
                    [UnlockedKey(userId), TitleKey(userId)],
                    [achievementId])
                .WaitAsync(OperationTimeout, cancellationToken);
            return (long)result == 1;
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new AchievementStoreUnavailableException("Redis title update failed.", exception);
        }
    }

    public async Task<IReadOnlyDictionary<string, string>> GetEquippedAchievementIdsAsync(
        IReadOnlyList<string> userIds,
        CancellationToken cancellationToken)
    {
        if (userIds.Count == 0)
        {
            return new Dictionary<string, string>();
        }

        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var valueTasks = userIds
                .Select(userId => database.StringGetAsync(TitleKey(userId)))
                .ToArray();
            await Task.WhenAll(valueTasks).WaitAsync(OperationTimeout, cancellationToken);
            var result = new Dictionary<string, string>(StringComparer.Ordinal);
            for (var index = 0; index < valueTasks.Length; index++)
            {
                var value = await valueTasks[index];
                if (value.HasValue)
                {
                    result[userIds[index]] = value.ToString();
                }
            }

            return result;
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new AchievementStoreUnavailableException("Redis equipped title query failed.", exception);
        }
    }

    private string UnlockedKey(string userId) => $"{options.Value.KeyPrefix}:{{{userId}}}:unlocked";

    private string StatsKey(string userId) => $"{options.Value.KeyPrefix}:{{{userId}}}:stats";

    private string TitleKey(string userId) => $"{options.Value.KeyPrefix}:{{{userId}}}:title";

    private string ClearedStoryStagesKey(string userId) =>
        $"{options.Value.KeyPrefix}:{{{userId}}}:story-cleared-stages";

    private string ThreeStarStoryStagesKey(string userId) =>
        $"{options.Value.KeyPrefix}:{{{userId}}}:story-three-star-stages";

    private async Task<IDatabase> GetDatabaseAsync(CancellationToken cancellationToken)
    {
        var connection = await connectionProvider.GetConnectionAsync(cancellationToken);
        return connection.GetDatabase();
    }

    private static bool IsDependencyFailure(Exception exception, CancellationToken cancellationToken) =>
        exception is RedisException or TimeoutException or InvalidOperationException or ArgumentException ||
        exception is OperationCanceledException && !cancellationToken.IsCancellationRequested;
}
