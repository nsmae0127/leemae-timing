using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using StackExchange.Redis;
using Timing.Server.Infrastructure.Redis;

namespace Timing.Server.Tickets;

public sealed class RedisPlayTicketRepository(
    IRedisConnectionProvider connectionProvider,
    IOptions<PlayTicketOptions> options) : IPlayTicketRepository
{
    private static readonly TimeSpan OperationTimeout = TimeSpan.FromMilliseconds(750);

    private const string ConsumeScript = """
        local current = redis.call('GET', KEYS[1])
        if not current then
            current = tonumber(ARGV[1])
        else
            current = tonumber(current)
        end

        if current <= 0 then
            return {0, 0}
        end

        local remaining = current - 1
        redis.call('SET', KEYS[1], remaining, 'EX', ARGV[2])
        return {1, remaining}
        """;

    private const string GrantShareScript = """
        local current = redis.call('GET', KEYS[1])
        if not current then
            current = tonumber(ARGV[1])
        else
            current = tonumber(current)
        end

        local bonusCount = tonumber(redis.call('GET', KEYS[2]) or '0')
        if redis.call('EXISTS', KEYS[3]) == 1 then
            return {1, current, bonusCount}
        end
        if current > 0 then
            return {2, current, bonusCount}
        end
        if bonusCount >= tonumber(ARGV[2]) then
            return {3, current, bonusCount}
        end

        local remaining = current + 1
        bonusCount = bonusCount + 1
        redis.call('SET', KEYS[1], remaining, 'EX', ARGV[3])
        redis.call('SET', KEYS[2], bonusCount, 'EX', ARGV[3])
        redis.call('SET', KEYS[3], '1', 'EX', ARGV[3])
        return {0, remaining, bonusCount}
        """;

    private const string GrantStageStarMilestoneScript = """
        local current = redis.call('GET', KEYS[1])
        if not current then
            current = tonumber(ARGV[1])
        else
            current = tonumber(current)
        end

        local bonusCount = tonumber(redis.call('GET', KEYS[2]) or '0')
        local previousStageStars = tonumber(redis.call('GET', KEYS[3]) or '0')
        local stageStars = tonumber(ARGV[2])
        local totalStars = tonumber(redis.call('GET', KEYS[4]) or '0')

        if stageStars > previousStageStars then
            local delta = stageStars - previousStageStars
            redis.call('SET', KEYS[3], stageStars)
            totalStars = tonumber(redis.call('INCRBY', KEYS[4], delta))
        end

        local thresholdCount = tonumber(ARGV[4])
        for i = 1, thresholdCount do
            local threshold = tonumber(ARGV[4 + i])
            local milestoneKey = KEYS[4 + i]
            if totalStars < threshold then
                return {2, current, bonusCount, totalStars, 0}
            end
            if redis.call('EXISTS', milestoneKey) == 0 then
                local remaining = current + 1
                redis.call('SET', KEYS[1], remaining, 'EX', ARGV[3])
                redis.call('SET', milestoneKey, '1')
                return {0, remaining, bonusCount, totalStars, threshold}
            end
        end

        return {1, current, bonusCount, totalStars, 0}
        """;

    public async Task<PlayTicketState> GetStateAsync(
        string userId,
        string dayId,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var values = await database.StringGetAsync(
                    [RemainingKey(userId, dayId), BonusKey(userId, dayId)])
                .WaitAsync(OperationTimeout, cancellationToken);

            return new PlayTicketState(
                RemainingTickets: values[0].HasValue ? (int)values[0] : options.Value.DailyBaseTickets,
                ShareBonusTicketsGrantedToday: values[1].HasValue ? (int)values[1] : 0);
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new PlayTicketStoreUnavailableException("Redis ticket query failed.", exception);
        }
    }

    public async Task<PlayTicketConsumption> ConsumeAsync(
        string userId,
        string dayId,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var result = await database.ScriptEvaluateAsync(
                    ConsumeScript,
                    [RemainingKey(userId, dayId)],
                    [options.Value.DailyBaseTickets, RetentionSeconds])
                .WaitAsync(OperationTimeout, cancellationToken);
            var values = (RedisResult[]?)result ??
                throw new RedisServerException("Unexpected ticket consumption response.");

            return new PlayTicketConsumption(
                Consumed: (long)values[0] == 1,
                RemainingTickets: checked((int)(long)values[1]));
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new PlayTicketStoreUnavailableException("Redis ticket consumption failed.", exception);
        }
    }

    public async Task<ShareTicketGrant> GrantShareBonusAsync(
        string userId,
        string dayId,
        string receiptId,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var result = await database.ScriptEvaluateAsync(
                    GrantShareScript,
                    [
                        RemainingKey(userId, dayId),
                        BonusKey(userId, dayId),
                        ReceiptKey(userId, dayId, receiptId),
                    ],
                    [
                        options.Value.DailyBaseTickets,
                        options.Value.MaximumShareBonusTickets,
                        RetentionSeconds,
                    ])
                .WaitAsync(OperationTimeout, cancellationToken);
            var values = (RedisResult[]?)result ??
                throw new RedisServerException("Unexpected share ticket response.");

            return new ShareTicketGrant(
                Status: (ShareTicketGrantStatus)(long)values[0],
                RemainingTickets: checked((int)(long)values[1]),
                ShareBonusTicketsGrantedToday: checked((int)(long)values[2]));
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new PlayTicketStoreUnavailableException("Redis share ticket grant failed.", exception);
        }
    }

    public async Task<StageStarMilestoneTicketGrant> GrantStageStarMilestoneBonusAsync(
        string userId,
        string dayId,
        int stageId,
        int stageStars,
        IReadOnlyList<int> thresholds,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var orderedThresholds = thresholds.OrderBy(threshold => threshold).ToArray();
            var keys = new List<RedisKey>
            {
                RemainingKey(userId, dayId),
                BonusKey(userId, dayId),
                StageStarsKey(userId, stageId),
                TotalStarsKey(userId),
            };
            keys.AddRange(orderedThresholds.Select(
                threshold => (RedisKey)StarMilestoneRewardKey(userId, threshold)));

            var values = new List<RedisValue>
            {
                options.Value.DailyBaseTickets,
                stageStars,
                RetentionSeconds,
                orderedThresholds.Length,
            };
            values.AddRange(orderedThresholds.Select(threshold => (RedisValue)threshold));

            var result = await database.ScriptEvaluateAsync(
                    GrantStageStarMilestoneScript,
                    keys.ToArray(),
                    values.ToArray())
                .WaitAsync(OperationTimeout, cancellationToken);
            var resultValues = (RedisResult[]?)result ??
                throw new RedisServerException("Unexpected stage ticket response.");

            var grantedThreshold = checked((int)(long)resultValues[4]);
            return new StageStarMilestoneTicketGrant(
                Status: (StageStarMilestoneTicketGrantStatus)(long)resultValues[0],
                RemainingTickets: checked((int)(long)resultValues[1]),
                ShareBonusTicketsGrantedToday: checked((int)(long)resultValues[2]),
                TotalStars: checked((int)(long)resultValues[3]),
                GrantedThreshold: grantedThreshold > 0 ? grantedThreshold : null);
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new PlayTicketStoreUnavailableException("Redis star milestone ticket grant failed.", exception);
        }
    }

    private long RetentionSeconds => checked(options.Value.RetentionDays * 24L * 60 * 60);

    private string RemainingKey(string userId, string dayId) =>
        $"{options.Value.KeyPrefix}:{UserHashTag(userId)}:{dayId}:remaining";

    private string BonusKey(string userId, string dayId) =>
        $"{options.Value.KeyPrefix}:{UserHashTag(userId)}:{dayId}:share-count";

    private string ReceiptKey(string userId, string dayId, string receiptId)
    {
        var receiptHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(receiptId)));
        return $"{options.Value.KeyPrefix}:{UserHashTag(userId)}:{dayId}:share-receipt:{receiptHash}";
    }

    private string StageStarsKey(string userId, int stageId) =>
        $"{options.Value.KeyPrefix}:{UserHashTag(userId)}:stage-stars:{stageId}";

    private string TotalStarsKey(string userId) =>
        $"{options.Value.KeyPrefix}:{UserHashTag(userId)}:star-total";

    private string StarMilestoneRewardKey(string userId, int threshold) =>
        $"{options.Value.KeyPrefix}:{UserHashTag(userId)}:star-milestone:{threshold}";

    private static string UserHashTag(string userId) => $"{{{userId}}}";

    private async Task<IDatabase> GetDatabaseAsync(CancellationToken cancellationToken)
    {
        var connection = await connectionProvider.GetConnectionAsync(cancellationToken);
        return connection.GetDatabase();
    }

    private static bool IsDependencyFailure(Exception exception, CancellationToken cancellationToken) =>
        exception is RedisException or TimeoutException or InvalidOperationException or ArgumentException ||
        exception is OperationCanceledException && !cancellationToken.IsCancellationRequested;
}
