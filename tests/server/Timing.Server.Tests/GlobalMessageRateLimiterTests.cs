using Timing.Server.WebSockets;

namespace Timing.Server.Tests;

public sealed class GlobalMessageRateLimiterTests
{
    [Fact]
    public void RejectsMessagesBeyondTheWindowLimitAndResetsOnTheNextSecond()
    {
        var timeProvider = new ManualTimeProvider(DateTimeOffset.UnixEpoch);
        var limiter = new GlobalMessageRateLimiter(timeProvider);

        Assert.True(limiter.TryAcquire(2));
        Assert.True(limiter.TryAcquire(2));
        Assert.False(limiter.TryAcquire(2));

        timeProvider.Advance(TimeSpan.FromSeconds(1));

        Assert.True(limiter.TryAcquire(2));
    }

    [Fact]
    public void ConcurrentRequestsNeverAdmitMoreThanTheLimit()
    {
        var timeProvider = new ManualTimeProvider(DateTimeOffset.UnixEpoch);
        var limiter = new GlobalMessageRateLimiter(timeProvider);
        var admitted = 0;

        Parallel.For(0, 10_000, _ =>
        {
            if (limiter.TryAcquire(200))
            {
                Interlocked.Increment(ref admitted);
            }
        });

        Assert.Equal(200, admitted);
    }
}
