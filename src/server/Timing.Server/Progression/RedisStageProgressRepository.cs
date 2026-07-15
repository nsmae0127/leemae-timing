using System.Globalization;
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

    private const string RecordResultScript = """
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
        return 1
        """;

    public async Task<StageProgressProfile> GetAsync(
        string userId,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var starsTask = database.HashGetAllAsync(StarsKey(userId));
            var bestTask = database.HashGetAllAsync(BestScoresKey(userId));
            await Task.WhenAll(starsTask, bestTask).WaitAsync(OperationTimeout, cancellationToken);
            var starEntries = await starsTask;
            var bestEntries = await bestTask;
            if (starEntries.Length == 0)
            {
                starEntries = await MigrateLegacyStageStarsAsync(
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
                    [StarsKey(userId), BestScoresKey(userId)],
                    [
                        stageId,
                        stars,
                        scoreMs.ToString("R", CultureInfo.InvariantCulture),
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

    private async Task<HashEntry[]> MigrateLegacyStageStarsAsync(
        IDatabase database,
        string userId,
        CancellationToken cancellationToken)
    {
        var stageIds = stageCatalog.OrderedStageIds;
        var legacyKeys = stageIds
            .Select(stageId => (RedisKey)LegacyStageStarsKey(userId, stageId))
            .ToArray();
        var legacyValues = await database.StringGetAsync(legacyKeys)
            .WaitAsync(OperationTimeout, cancellationToken);
        var migrated = new List<HashEntry>();
        for (var index = 0; index < legacyValues.Length; index++)
        {
            if (legacyValues[index].HasValue &&
                int.TryParse(legacyValues[index].ToString(), out var stars) &&
                stars is >= 0 and <= 3)
            {
                migrated.Add(new HashEntry(stageIds[index], stars));
            }
        }

        if (migrated.Count > 0)
        {
            await database.HashSetAsync(StarsKey(userId), migrated.ToArray())
                .WaitAsync(OperationTimeout, cancellationToken);
        }

        return migrated.ToArray();
    }

    private string StarsKey(string userId) =>
        $"{options.Value.KeyPrefix}:{{{userId}}}:stars";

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
