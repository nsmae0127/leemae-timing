using System.Collections.Concurrent;
using Microsoft.Extensions.Options;
using StackExchange.Redis;
using Timing.Server.Infrastructure.Redis;
using Timing.Server.Infrastructure.Storage;

namespace Timing.Server.Authentication;

public sealed class AppleSessionStore(IRedisConnectionProvider redis, IOptions<StorageOptions> storage, IOptions<AppleOptions> options, TimeProvider clock)
{
    private readonly ConcurrentDictionary<string, (string Value, DateTimeOffset Expires)> memory = new();
    private string Key(string key) => options.Value.KeyPrefix + ":" + key;
    public async Task<string?> GetAsync(string key, CancellationToken ct)
    {
        if (storage.Value.IsMemoryMode()) return memory.TryGetValue(key, out var item) && item.Expires > clock.GetUtcNow() ? item.Value : null;
        return (string?)await (await redis.GetConnectionAsync(ct)).GetDatabase().StringGetAsync(Key(key)).WaitAsync(ct);
    }
    public async Task SetAsync(string key, string value, TimeSpan ttl, CancellationToken ct)
    {
        if (storage.Value.IsMemoryMode()) { memory[key] = (value, clock.GetUtcNow().Add(ttl)); return; }
        await (await redis.GetConnectionAsync(ct)).GetDatabase().StringSetAsync(Key(key), value, ttl).WaitAsync(ct);
    }
    public async Task<string?> TakeAsync(string key, CancellationToken ct)
    {
        if (storage.Value.IsMemoryMode()) return memory.TryRemove(key, out var item) && item.Expires > clock.GetUtcNow() ? item.Value : null;
        return (string?)await (await redis.GetConnectionAsync(ct)).GetDatabase().StringGetDeleteAsync(Key(key)).WaitAsync(ct);
    }
    public async Task DeleteAsync(string key, CancellationToken ct)
    {
        if (storage.Value.IsMemoryMode()) { memory.TryRemove(key, out _); return; }
        await (await redis.GetConnectionAsync(ct)).GetDatabase().KeyDeleteAsync(Key(key)).WaitAsync(ct);
    }

    public async Task BeginDeletionAsync(string userId, string encryptedJob, CancellationToken ct)
    {
        var generation = AppleSessionService.RandomToken();
        var erasedAt = clock.GetUtcNow().ToUnixTimeMilliseconds().ToString(System.Globalization.CultureInfo.InvariantCulture);
        if (storage.Value.IsMemoryMode())
        {
            await SetAsync("deletion:" + userId, encryptedJob, TimeSpan.FromDays(3650), ct);
            await SetAsync("deleting:" + userId, "1", TimeSpan.FromDays(3650), ct);
            await SetAsync("generation:" + userId, generation, TimeSpan.FromDays(31), ct);
            await SetAsync("erased-at:" + userId, erasedAt, TimeSpan.FromDays(31), ct);
            return;
        }
        await (await redis.GetConnectionAsync(ct)).GetDatabase().ScriptEvaluateAsync(
            "redis.call('SET',KEYS[1],ARGV[1],'EX',315360000); redis.call('SET',KEYS[2],'1','EX',315360000); redis.call('SET',KEYS[3],ARGV[2],'EX',2678400); redis.call('SET',KEYS[4],ARGV[3],'EX',2678400); return 1",
            [Key("deletion:" + userId), Key("deleting:" + userId), Key("generation:" + userId), Key("erased-at:" + userId)],
            [encryptedJob, generation, erasedAt]).WaitAsync(ct);
    }

    public async Task CompleteDeletionAsync(string userId, CancellationToken ct)
    {
        if (storage.Value.IsMemoryMode())
        {
            await DeleteAsync("deleting:" + userId, ct);
            await DeleteAsync("deletion:" + userId, ct);
            return;
        }
        // A crash cannot leave an account permanently blocked without its retry job.
        await (await redis.GetConnectionAsync(ct)).GetDatabase().KeyDeleteAsync(
            [Key("deleting:" + userId), Key("deletion:" + userId)]).WaitAsync(ct);
    }

    public async IAsyncEnumerable<string> KeysAsync(string pattern, [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct)
    {
        if (storage.Value.IsMemoryMode())
        {
            foreach (var key in memory.Keys.Where(key => key.StartsWith(pattern.TrimEnd('*'), StringComparison.Ordinal))) yield return key;
            yield break;
        }
        var connection = await redis.GetConnectionAsync(ct);
        foreach (var endpoint in connection.GetEndPoints())
        {
            var server = connection.GetServer(endpoint);
            if (server.IsReplica) continue;
            await foreach (var key in server.KeysAsync(connection.GetDatabase().Database, Key(pattern)).WithCancellation(ct))
                yield return key.ToString()[(options.Value.KeyPrefix.Length + 1)..];
        }
    }
}
