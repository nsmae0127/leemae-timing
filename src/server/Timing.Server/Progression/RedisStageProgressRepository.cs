using System.Globalization;
using System.Text.Json;
using Microsoft.Extensions.Options;
using StackExchange.Redis;
using Timing.Server.Infrastructure.Redis;
using Timing.Server.Game;
using Timing.Server.Tickets;

namespace Timing.Server.Progression;

public sealed class RedisStageProgressRepository(
    IRedisConnectionProvider connectionProvider,
    IOptions<StageProgressOptions> options,
    IOptions<PlayTicketOptions> ticketOptions,
    StageCatalog stageCatalog) : IStageProgressRepository
{
    private static readonly TimeSpan OperationTimeout = TimeSpan.FromMilliseconds(750);
    private const int LegacyMigrationRetentionSeconds = 30 * 24 * 60 * 60;
    private readonly string _stageIdsJson = JsonSerializer.Serialize(stageCatalog.OrderedStageIds);
    private readonly StageLeaderboardInitializer _initializer = new(
        connectionProvider, options.Value.KeyPrefix, stageCatalog.OrderedStageIds);

    private const string RecordResultScript = StageLeaderboardScripts.ProjectFunction + "\n" + """
        local stageId = ARGV[1]
        local stars = tonumber(ARGV[2])
        local score = tonumber(ARGV[3])
        local previousStars = tonumber(redis.call('HGET', KEYS[1], stageId) or '-1')
        local previousScore = tonumber(redis.call('HGET', KEYS[2], stageId) or '-1')

        if stars > previousStars then
            redis.call('HSET', KEYS[1], stageId, stars)
        end
        if previousScore < 0 or score < previousScore then
            redis.call('HSET', KEYS[2], stageId, ARGV[3])
        end
        project(KEYS[1], KEYS[3], ARGV[4], ARGV[5])
        return 1
        """;

    public Task InitializeLeaderboardAsync(CancellationToken cancellationToken) =>
        _initializer.InitializeAsync(cancellationToken);

    public async Task<StageLeaderboardPage> GetLeaderboardAsync(
        string currentUserId, int offset, int limit, CancellationToken cancellationToken)
    {
        await InitializeLeaderboardAsync(cancellationToken);
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var pageTask = database.ScriptEvaluateAsync(StageLeaderboardScripts.Page, [LeaderboardKey], [offset, limit]);
            var standingTask = database.ScriptEvaluateAsync(StageLeaderboardScripts.Standing, [LeaderboardKey], [currentUserId]);
            await Task.WhenAll(pageTask, standingTask).WaitAsync(OperationTimeout, cancellationToken);
            var page = (RedisResult[]?)await pageTask ?? throw new RedisServerException("Invalid stage leaderboard page.");
            var standing = (RedisResult[]?)await standingTask ?? throw new RedisServerException("Invalid stage leaderboard standing.");
            var entries = new List<StageLeaderboardEntry>();
            for (var index = 0; index < page.Length; index += 3)
                entries.Add(new StageLeaderboardEntry(checked((int)(long)page[index]), page[index + 1].ToString(), checked((int)(long)page[index + 2])));
            return new StageLeaderboardPage(entries,
                standing.Length == 0 ? null : checked((int)(long)standing[0]),
                standing.Length == 0 ? null : checked((int)(long)standing[1]));
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new StageProgressStoreUnavailableException("Stage leaderboard query failed.", exception);
        }
    }

    public async Task<StageProgressProfile> GetAsync(
        string userId,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var response = await database.ScriptEvaluateAsync(StageLeaderboardScripts.ReadProfile,
                    [StarsKey(userId), BestScoresKey(userId), LegacyMigrationKey(userId)])
                .WaitAsync(OperationTimeout, cancellationToken);
            var values = (RedisResult[]?)response;
            if (values is not { Length: 3 }) throw new RedisServerException("Invalid stage profile response.");
            var starEntries = ReadHashEntries(values[0]);
            var bestEntries = ReadHashEntries(values[1]);
            if ((long)values[2] == 0)
            {
                (starEntries, bestEntries) = await MigrateLegacyStageStarsAsync(
                    database,
                    userId,
                    cancellationToken);
            }

            return CreateProfile(starEntries, bestEntries);
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new StageProgressStoreUnavailableException(
                "Redis stage progress query failed.",
                exception);
        }
    }

    public async Task<StageProgressProfile> RecordResultAsync(
        string userId,
        int stageId,
        int stars,
        double scoreMs,
        CancellationToken cancellationToken)
    {
        if (stars is < 0 or > 3 || !double.IsFinite(scoreMs) || scoreMs < 0)
        {
            throw new ArgumentOutOfRangeException(nameof(stars), "Stage result values are invalid.");
        }

        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            await database.ScriptEvaluateAsync(
                    RecordResultScript,
                    [StarsKey(userId), BestScoresKey(userId), LeaderboardKey],
                    [
                        stageId,
                        stars,
                        scoreMs.ToString("R", CultureInfo.InvariantCulture),
                        userId,
                        _stageIdsJson,
                    ])
                .WaitAsync(OperationTimeout, cancellationToken);
            return await GetAsync(userId, cancellationToken);
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new StageProgressStoreUnavailableException(
                "Redis stage progress update failed.",
                exception);
        }
    }

    private static StageProgressProfile CreateProfile(
        HashEntry[] starEntries,
        HashEntry[] bestEntries)
    {
        var stars = starEntries
            .Where(entry => int.TryParse(entry.Name.ToString(), out _))
            .ToDictionary(
                entry => int.Parse(entry.Name.ToString(), CultureInfo.InvariantCulture),
                entry => (int)entry.Value);
        var bestScores = bestEntries
            .Where(entry =>
                int.TryParse(entry.Name.ToString(), out _) &&
                double.TryParse(
                    entry.Value.ToString(),
                    NumberStyles.Float,
                    CultureInfo.InvariantCulture,
                    out _))
            .ToDictionary(
                entry => int.Parse(entry.Name.ToString(), CultureInfo.InvariantCulture),
                entry => double.Parse(
                    entry.Value.ToString(),
                    NumberStyles.Float,
                    CultureInfo.InvariantCulture));

        var entries = stars.Keys
            .Concat(bestScores.Keys)
            .Distinct()
            .Order()
            .Select(stageId => new StageProgressEntry(
                stageId,
                stars.GetValueOrDefault(stageId),
                bestScores.TryGetValue(stageId, out var bestScore)
                    ? bestScore
                    : null))
            .ToList();
        return new StageProgressProfile(entries);
    }

    private async Task<(HashEntry[] Stars, HashEntry[] BestScores)> MigrateLegacyStageStarsAsync(
        IDatabase database,
        string userId,
        CancellationToken cancellationToken)
    {
        RedisKey[] keys = [StarsKey(userId), LeaderboardKey, LegacyMigrationKey(userId), BestScoresKey(userId),
            .. stageCatalog.OrderedStageIds.Select(stageId => (RedisKey)LegacyStageStarsKey(userId, stageId))];
        var response = await database.ScriptEvaluateAsync(StageLeaderboardScripts.MigrateLegacy,
                keys, [userId, _stageIdsJson, LegacyMigrationRetentionSeconds])
            .WaitAsync(OperationTimeout, cancellationToken);
        var values = (RedisResult[]?)response;
        if (values is not { Length: 2 }) throw new RedisServerException("Invalid stage migration response.");
        return (ReadHashEntries(values[0]), ReadHashEntries(values[1]));
    }

    private static HashEntry[] ReadHashEntries(RedisResult response)
    {
        var values = (RedisResult[]?)response;
        if (values is null || values.Length % 2 != 0)
            throw new RedisServerException("Invalid stage profile hash.");
        var entries = new HashEntry[values.Length / 2];
        for (var index = 0; index < entries.Length; index++)
            entries[index] = new HashEntry(values[index * 2].ToString(), values[index * 2 + 1].ToString());
        return entries;
    }

    private string LegacyMigrationKey(string userId) =>
        $"{options.Value.KeyPrefix}:{{{userId}}}:legacy-migrated:v1";

    private string StarsKey(string userId) =>
        $"{options.Value.KeyPrefix}:{{{userId}}}:stars";

    private RedisKey LeaderboardKey => $"{options.Value.KeyPrefix}:leaderboard";

    private string BestScoresKey(string userId) =>
        $"{options.Value.KeyPrefix}:{{{userId}}}:best-scores";

    private string LegacyStageStarsKey(string userId, int stageId) =>
        $"{ticketOptions.Value.KeyPrefix}:{{{userId}}}:stage-stars:{stageId}";

    private async Task<IDatabase> GetDatabaseAsync(CancellationToken cancellationToken)
    {
        var connection = await connectionProvider.GetConnectionAsync(cancellationToken);
        return connection.GetDatabase();
    }

    private static bool IsDependencyFailure(Exception exception, CancellationToken cancellationToken) =>
        exception is RedisException or TimeoutException or InvalidOperationException or ArgumentException ||
        exception is OperationCanceledException && !cancellationToken.IsCancellationRequested;
}
