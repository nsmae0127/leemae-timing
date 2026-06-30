using Timing.Server.Observability;

namespace Timing.Server.Tests;

public sealed class OperationalLogThrottlerTests
{
    [Fact]
    public void AllowsOneLogPerKeyAndInterval()
    {
        var timeProvider = new ManualTimeProvider(DateTimeOffset.UnixEpoch);
        var throttler = new OperationalLogThrottler(timeProvider);

        Assert.True(throttler.ShouldLog("redis", TimeSpan.FromSeconds(10)));
        Assert.False(throttler.ShouldLog("redis", TimeSpan.FromSeconds(10)));
        Assert.True(throttler.ShouldLog("rate-limit", TimeSpan.FromSeconds(10)));

        timeProvider.Advance(TimeSpan.FromSeconds(10));

        Assert.True(throttler.ShouldLog("redis", TimeSpan.FromSeconds(10)));
    }
}
