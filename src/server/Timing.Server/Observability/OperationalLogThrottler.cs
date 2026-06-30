using System.Collections.Concurrent;

namespace Timing.Server.Observability;

public sealed class OperationalLogThrottler(TimeProvider timeProvider)
{
    private readonly ConcurrentDictionary<string, long> _nextAllowedUnixMs =
        new(StringComparer.Ordinal);

    public bool ShouldLog(string key, TimeSpan interval)
    {
        var now = timeProvider.GetUtcNow().ToUnixTimeMilliseconds();
        var next = checked(now + (long)interval.TotalMilliseconds);

        while (true)
        {
            if (!_nextAllowedUnixMs.TryGetValue(key, out var current))
            {
                if (_nextAllowedUnixMs.TryAdd(key, next))
                {
                    return true;
                }

                continue;
            }

            if (now < current)
            {
                return false;
            }

            if (_nextAllowedUnixMs.TryUpdate(key, next, current))
            {
                return true;
            }
        }
    }
}
