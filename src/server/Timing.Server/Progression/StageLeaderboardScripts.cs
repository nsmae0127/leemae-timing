namespace Timing.Server.Progression;

internal static class StageLeaderboardScripts
{
    // Project only server-owned, contiguous progress. Indexing and reading the
    // source hash are atomic so a deleted profile cannot be re-created by backfill.
    public const string ProjectFunction = """
        local function project(starsKey, rankingKey, userId, stagesJson)
            if redis.call('HLEN', starsKey) == 0 then
                redis.call('ZREM', rankingKey, userId)
                return
            end
            local stages = cjson.decode(stagesJson)
            local reached = stages[1]
            for index = 1, #stages - 1 do
                local stars = tonumber(redis.call('HGET', starsKey, tostring(stages[index])) or '0')
                if stars <= 0 then break end
                reached = stages[index + 1]
            end
            redis.call('ZADD', rankingKey, reached, userId)
            redis.call('PERSIST', rankingKey)
        end
        """;

    public const string Project = ProjectFunction + "\nproject(KEYS[1], KEYS[2], ARGV[1], ARGV[2]); return 1";

    // The marker lives outside the stars hash so older servers and the index
    // never mistake a checked-but-empty profile for a player with progress.
    public const string ReadProfile = """
        local stars = redis.call('HGETALL', KEYS[1])
        local checked = 0
        if #stars > 0 or redis.call('EXISTS', KEYS[3]) == 1 then checked = 1 end
        return {stars, redis.call('HGETALL', KEYS[2]), checked}
        """;

    public const string MigrateLegacy = ProjectFunction + "\n" + """
        if redis.call('EXISTS', KEYS[3]) == 1 then
            return {redis.call('HGETALL', KEYS[1]), redis.call('HGETALL', KEYS[4])}
        end
        local stages = cjson.decode(ARGV[2])
        local values = redis.call('MGET', unpack(KEYS, 5))
        for index, stage in ipairs(stages) do
            local stars = tonumber(values[index])
            if stars and stars >= 0 and stars <= 3 and stars == math.floor(stars) then
                local field = tostring(stage)
                local existing = tonumber(redis.call('HGET', KEYS[1], field) or '-1')
                if stars > existing then redis.call('HSET', KEYS[1], field, stars) end
            end
        end
        project(KEYS[1], KEYS[2], ARGV[1], ARGV[2])
        redis.call('SET', KEYS[3], '1', 'EX', ARGV[3])
        return {redis.call('HGETALL', KEYS[1]), redis.call('HGETALL', KEYS[4])}
        """;

    // Highest stage first, stable user order within tied stage groups. Rank is
    // shared by all players on that stage, including across page boundaries.
    public const string Page = """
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
            local higher = redis.call('ZCOUNT', KEYS[1], '(' .. score, '+inf')
            local users = redis.call('ZRANGEBYSCORE', KEYS[1], score, score,
                'LIMIT', math.max(0, offset - higher), count)
            for _, user in ipairs(users) do
                table.insert(result, higher + 1)
                table.insert(result, user)
                table.insert(result, score)
            end
        end
        return result
        """;

    public const string Standing = """
        local stage = redis.call('ZSCORE', KEYS[1], ARGV[1])
        if not stage then return {} end
        return {redis.call('ZCOUNT', KEYS[1], '(' .. stage, '+inf') + 1, stage}
        """;
}
