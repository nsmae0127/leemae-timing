using System.Globalization;
using System.Text.Json;
using Microsoft.Extensions.Options;
using StackExchange.Redis;
using Timing.Server.Authentication;
using Timing.Server.Infrastructure.Redis;
using Timing.Server.Progression;

namespace Timing.Server.Leaderboard;

// One bounded, read-only Redis snapshot. Pending daily deliveries are included only
// when the cumulative board has not applied their operation IDs. Settlement cannot
// interleave halfway through this read, and no provisional points are persisted.
public sealed class RedisLiveLeaderboardSource(
    IRedisConnectionProvider redis, IOptions<LeaderboardOptions> leaderboard,
    IOptions<PointLedgerOptions> ledger, IOptions<AppleOptions> apple,
    IOptions<GameCalendarOptions> calendarOptions) : ILiveLeaderboardSource
{
    private static readonly TimeSpan Timeout = TimeSpan.FromMilliseconds(750);
    private const int MaximumPointMembers = 4_000;
    private const string ReadSnapshot = """
        if redis.call('ZCARD', KEYS[1]) > tonumber(ARGV[1]) then return redis.error_reply('Live ranking size limit exceeded') end
        local base = redis.call('ZRANGE', KEYS[1], 0, -1, 'WITHSCORES')
        local rows = {}
        local order = {}
        local function add(user, score, achieved, baseline)
            local row = rows[user]
            if not row then
                row = {user, 0, achieved, 0}; rows[user] = row; table.insert(order, user)
            end
            row[2] = row[2] + score
            row[3] = math.min(row[3], achieved)
            row[4] = row[4] + baseline
        end
        for i=1,#base,2 do
            local timestamp,user = string.match(base[i], '^(%d+):(.+)$')
            if user then add(user, tonumber(base[i+1]), tonumber(timestamp), tonumber(base[i+1])) end
        end
        local days = cjson.decode(ARGV[2])
        local bands = cjson.decode(ARGV[3])
        for i,day in ipairs(days) do
            local daily = redis.call('ZRANGE', KEYS[2+i*2-1], 0, tonumber(ARGV[4])-1, 'WITHSCORES')
            for j=1,#daily,2 do
                local achieved,user = string.match(daily[j], '^(%d+):(.+)$')
                if user then
                    local operation = 'daily-ranking:' .. day.id .. ':' .. user
                    local erased = redis.call('GET', ARGV[5] .. ':erased-at:' .. user)
                    local deleting = redis.call('EXISTS', ARGV[5] .. ':deleting:' .. user)
                    if deleting == 0 and (not erased or tonumber(achieved) > tonumber(erased)) and
                        redis.call('HEXISTS', KEYS[2], operation) == 0 then
                        local rank = (j+1)/2
                        local points = 0
                        for _,band in ipairs(bands) do
                            if rank >= band[1] and rank <= band[2] then points = band[3]; break end
                        end
                        local awardTime = day.endsAt + rank
                        if not day.today then
                            local recorded = redis.call('HGET', KEYS[2+i*2], user)
                            if recorded then
                                local award = cjson.decode(recorded)
                                points = award.points
                                awardTime = award.awardedAtUnixMs
                            end
                        end
                        if points > 0 then add(user, points, awardTime, day.today and 0 or points) end
                    end
                end
            end
        end
        local result = {}
        for _,user in ipairs(order) do table.insert(result, rows[user]) end
        return cjson.encode(result)
        """;

    public async Task<IReadOnlyList<LiveLeaderboardValue>> ReadAsync(
        LiveLeaderboardPeriod period, CancellationToken cancellationToken)
    {
        try
        {
            var connection = await redis.GetConnectionAsync(cancellationToken);
            var database = connection.GetDatabase();
            var prefix = leaderboard.Value.KeyPrefix;
            if (period.Kind == "daily")
            {
                var values = await database.SortedSetRangeByRankWithScoresAsync(
                        $"{prefix}:{{{period.LeaderboardId}}}:scores", 0, 100)
                    .WaitAsync(Timeout, cancellationToken);
                return values.Select(value => ParseDaily(value)).ToArray();
            }

            var today = DateOnly.ParseExact(period.DayId, "yyyyMMdd", CultureInfo.InvariantCulture);
            var timeZone = TimeZoneInfo.FindSystemTimeZoneById(calendarOptions.Value.TimeZoneId);
            var keys = new List<RedisKey>
            {
                $"{prefix}:{{{period.LeaderboardId}}}:scores",
                $"{prefix}:{{{period.LeaderboardId}}}:point-operations",
            };
            var days = new List<object>();
            for (var offset = 3; offset >= 0; offset--)
            {
                var date = today.AddDays(-offset);
                if (date < period.Start || date >= period.End) continue;
                var id = date.ToString("yyyyMMdd", CultureInfo.InvariantCulture);
                days.Add(new { id, today = offset == 0, endsAt = LiveLeaderboardPeriod.ToUnixMs(date.AddDays(1), timeZone) });
                keys.Add($"{prefix}:{{daily:{id}}}:scores");
                keys.Add($"{ledger.Value.KeyPrefix}:daily-ranking:{id}");
            }
            var bands = DailyRankingPointPolicy.Bands.Select(band => new[] { band.RankFrom, band.RankTo!.Value, band.Points });
            var response = await database.ScriptEvaluateAsync(ReadSnapshot, keys.ToArray(),
                    [MaximumPointMembers, JsonSerializer.Serialize(days), JsonSerializer.Serialize(bands),
                        DailyRankingPointPolicy.TopEligibleRank, apple.Value.KeyPrefix])
                .WaitAsync(Timeout, cancellationToken);
            using var document = JsonDocument.Parse(response.ToString());
            // Redis cjson encodes an empty Lua table as {}.
            if (document.RootElement.ValueKind == JsonValueKind.Object) return [];
            return document.RootElement.EnumerateArray().Select(row => new LiveLeaderboardValue(
                row[0].GetString()!, row[1].GetDouble(), row[2].GetInt64(), row[3].GetDouble())).ToArray();
        }
        catch (Exception exception) when (exception is RedisException or TimeoutException or JsonException or InvalidOperationException)
        {
            throw new LeaderboardUnavailableException("Live leaderboard snapshot unavailable.", exception);
        }
    }

    public async Task<LeaderboardStanding?> ReadDailyStandingAsync(
        string leaderboardId, string userId, CancellationToken cancellationToken)
    {
        const string script = """
            local member = redis.call('HGET',KEYS[2],ARGV[1])
            if not member then return {} end
            local rank = redis.call('ZRANK',KEYS[1],member)
            if not rank then return {} end
            return {rank+1,redis.call('ZSCORE',KEYS[1],member),string.match(member,'^(%d+):')}
            """;
        try
        {
            var database = (await redis.GetConnectionAsync(cancellationToken)).GetDatabase();
            var prefix = leaderboard.Value.KeyPrefix;
            var result = (RedisResult[]?)await database.ScriptEvaluateAsync(script,
                    [$"{prefix}:{{{leaderboardId}}}:scores", $"{prefix}:{{{leaderboardId}}}:users"], [userId])
                .WaitAsync(Timeout, cancellationToken);
            return result is not { Length: 3 } ? null : new LeaderboardStanding(
                checked((int)(long)result[0]), double.Parse(result[1].ToString(), CultureInfo.InvariantCulture),
                long.Parse(result[2].ToString(), CultureInfo.InvariantCulture));
        }
        catch (Exception exception) when (exception is RedisException or TimeoutException)
        {
            throw new LeaderboardUnavailableException("Daily standing unavailable.", exception);
        }
    }

    private static LiveLeaderboardValue ParseDaily(SortedSetEntry entry)
    {
        var member = entry.Element.ToString();
        var separator = member.IndexOf(':');
        if (separator < 1 || !long.TryParse(member.AsSpan(0, separator), NumberStyles.None,
                CultureInfo.InvariantCulture, out var achieved))
            throw new InvalidOperationException("Invalid daily ranking member.");
        return new(member[(separator + 1)..], entry.Score, achieved, 0);
    }
}
