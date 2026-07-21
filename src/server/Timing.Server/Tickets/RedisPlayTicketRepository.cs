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
            return {0, 0, 0, 0}
        end

        local remaining = current - 1
        redis.call('SET', KEYS[1], remaining, 'EX', ARGV[2])
        redis.call('SET', KEYS[2], remaining, 'EX', ARGV[2])
        return {1, remaining, remaining, 1}
        """;

    private const string GrantLimitedBonusScript = """
        local current = redis.call('GET', KEYS[1])
        if not current then
            current = tonumber(ARGV[1])
        else
            current = tonumber(current)
        end

        local bonusCount = tonumber(redis.call('GET', KEYS[2]) or '0')
        local previousGrantCount = redis.call('GET', KEYS[3])
        if previousGrantCount then
            return {1, current, bonusCount, tonumber(previousGrantCount)}
        end
        if current > 0 then
            return {2, current, bonusCount, 0}
        end

        local grantCount = tonumber(ARGV[3])
        local maximumBonusCount = tonumber(ARGV[2])
        if grantCount <= 0 or
           (maximumBonusCount > 0 and bonusCount + grantCount > maximumBonusCount) then
            return {3, current, bonusCount, 0}
        end

        local remaining = current + grantCount
        bonusCount = bonusCount + grantCount
        redis.call('SET', KEYS[1], remaining, 'EX', ARGV[4])
        redis.call('SET', KEYS[2], bonusCount, 'EX', ARGV[4])
        redis.call('SET', KEYS[3], grantCount, 'EX', ARGV[4])
        redis.call('SET', KEYS[4], remaining, 'EX', ARGV[4])
        return {0, remaining, bonusCount, grantCount}
        """;

    private const string GrantStageStarMilestoneScript = """
        local current = redis.call('GET', KEYS[1])
        if not current then
            current = tonumber(ARGV[1])
        else
            current = tonumber(current)
        end

        local bonusCount = tonumber(redis.call('GET', KEYS[2]) or '0')
        local totalStars = tonumber(ARGV[2])

        local thresholdCount = tonumber(ARGV[4])
        for i = 1, thresholdCount do
            local threshold = tonumber(ARGV[4 + i])
            local milestoneKey = KEYS[3 + i]
            if totalStars < threshold then
                return {2, current, bonusCount, totalStars, 0}
            end
            if redis.call('EXISTS', milestoneKey) == 0 then
                local remaining = current + 1
                redis.call('SET', KEYS[1], remaining, 'EX', ARGV[3])
                redis.call('SET', KEYS[3], remaining, 'EX', ARGV[3])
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
                    [
                        RemainingKey(userId, dayId),
                        ShareBonusKey(userId, dayId),
                        AdBonusKey(userId, dayId),
                    ])
                .WaitAsync(OperationTimeout, cancellationToken);

            var remaining = values[0].HasValue
                ? (int)values[0]
                : options.Value.DailyBaseTickets;

            return new PlayTicketState(
                RemainingTickets: remaining,
                ShareBonusTicketsGrantedToday: values[1].HasValue ? (int)values[1] : 0,
                AdBonusTicketsGrantedToday: values[2].HasValue ? (int)values[2] : 0,
                RankedAttemptsRemaining: remaining);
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
                    [RemainingKey(userId, dayId), RankedRemainingKey(userId, dayId)],
                    [options.Value.DailyBaseTickets, RetentionSeconds])
                .WaitAsync(OperationTimeout, cancellationToken);
            var values = (RedisResult[]?)result ??
                throw new RedisServerException("Unexpected ticket consumption response.");

            return new PlayTicketConsumption(
                Consumed: (long)values[0] == 1,
                RemainingTickets: checked((int)(long)values[1]),
                IsRankedAttempt: (long)values[3] == 1);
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
        int ticketCount,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var result = await database.ScriptEvaluateAsync(
                    GrantLimitedBonusScript,
                    [
                        RemainingKey(userId, dayId),
                        ShareBonusKey(userId, dayId),
                        ShareReceiptKey(userId, dayId, receiptId),
                        RankedRemainingKey(userId, dayId),
                    ],
                    [
                        options.Value.DailyBaseTickets,
                        options.Value.MaximumShareBonusTickets,
                        ticketCount,
                        RetentionSeconds,
                    ])
                .WaitAsync(OperationTimeout, cancellationToken);
            var values = (RedisResult[]?)result ??
                throw new RedisServerException("Unexpected share ticket response.");

            return new ShareTicketGrant(
                Status: (ShareTicketGrantStatus)(long)values[0],
                RemainingTickets: checked((int)(long)values[1]),
                ShareBonusTicketsGrantedToday: checked((int)(long)values[2]),
                TicketsGranted: checked((int)(long)values[3]));
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new PlayTicketStoreUnavailableException("Redis share ticket grant failed.", exception);
        }
    }

    public async Task<AdTicketGrant> GrantAdBonusAsync(
        string userId,
        string dayId,
        string receiptId,
        CancellationToken cancellationToken)
    {
        try
        {
            var database = await GetDatabaseAsync(cancellationToken);
            var result = await database.ScriptEvaluateAsync(
                    GrantLimitedBonusScript,
                    [
                        RemainingKey(userId, dayId),
                        AdBonusKey(userId, dayId),
                        AdReceiptKey(userId, dayId, receiptId),
                        RankedRemainingKey(userId, dayId),
                    ],
                    [
                        options.Value.DailyBaseTickets,
                        options.Value.MaximumAdBonusTickets,
                        1,
                        RetentionSeconds,
                    ])
                .WaitAsync(OperationTimeout, cancellationToken);
            var values = (RedisResult[]?)result ??
                throw new RedisServerException("Unexpected ad ticket response.");

            return new AdTicketGrant(
                Status: (AdTicketGrantStatus)(long)values[0],
                RemainingTickets: checked((int)(long)values[1]),
                AdBonusTicketsGrantedToday: checked((int)(long)values[2]));
        }
        catch (Exception exception) when (IsDependencyFailure(exception, cancellationToken))
        {
            throw new PlayTicketStoreUnavailableException("Redis ad ticket grant failed.", exception);
        }
    }

    public async Task<StageStarMilestoneTicketGrant> GrantStageStarMilestoneBonusAsync(
        string userId,
        string dayId,
        int totalStars,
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
                ShareBonusKey(userId, dayId),
                RankedRemainingKey(userId, dayId),
            };
            keys.AddRange(orderedThresholds.Select(
                threshold => (RedisKey)StarMilestoneRewardKey(userId, threshold)));

            var values = new List<RedisValue>
            {
                options.Value.DailyBaseTickets,
                totalStars,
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

    private string ShareBonusKey(string userId, string dayId) =>
        $"{options.Value.KeyPrefix}:{UserHashTag(userId)}:{dayId}:share-count";

    private string AdBonusKey(string userId, string dayId) =>
        $"{options.Value.KeyPrefix}:{UserHashTag(userId)}:{dayId}:ad-count";

    private string RankedRemainingKey(string userId, string dayId) =>
        $"{options.Value.KeyPrefix}:{UserHashTag(userId)}:{dayId}:ranked-remaining";

    private string ShareReceiptKey(string userId, string dayId, string receiptId)
    {
        var receiptHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(receiptId)));
        return $"{options.Value.KeyPrefix}:{UserHashTag(userId)}:{dayId}:share-receipt:{receiptHash}";
    }

    private string AdReceiptKey(string userId, string dayId, string receiptId)
    {
        var receiptHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(receiptId)));
        return $"{options.Value.KeyPrefix}:{UserHashTag(userId)}:{dayId}:ad-receipt:{receiptHash}";
    }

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
