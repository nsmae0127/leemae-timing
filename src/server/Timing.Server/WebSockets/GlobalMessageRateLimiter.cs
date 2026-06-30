namespace Timing.Server.WebSockets;

public sealed class GlobalMessageRateLimiter(TimeProvider timeProvider)
{
    private long _state = Pack(timeProvider.GetUtcNow().ToUnixTimeSeconds(), 0);

    public bool TryAcquire(int maximumMessagesPerSecond)
    {
        var currentSecond = timeProvider.GetUtcNow().ToUnixTimeSeconds();
        while (true)
        {
            var observed = Volatile.Read(ref _state);
            var observedSecond = UnpackSecond(observed);
            var observedCount = UnpackCount(observed);
            var nextCount = currentSecond == observedSecond
                ? observedCount + 1
                : 1;
            var next = Pack(currentSecond, nextCount);

            if (Interlocked.CompareExchange(ref _state, next, observed) == observed)
            {
                return nextCount <= maximumMessagesPerSecond;
            }
        }
    }

    private static long Pack(long unixSecond, int count) =>
        (unixSecond << 32) | (uint)count;

    private static long UnpackSecond(long state) => state >> 32;

    private static int UnpackCount(long state) => unchecked((int)(uint)state);
}
