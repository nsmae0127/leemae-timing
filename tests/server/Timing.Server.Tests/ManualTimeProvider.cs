namespace Timing.Server.Tests;

public sealed class ManualTimeProvider(DateTimeOffset initialUtc) : TimeProvider
{
    private const long Frequency = 1_000_000;
    private readonly object _lock = new();
    private DateTimeOffset _utcNow = initialUtc;
    private long _timestamp;

    public override long TimestampFrequency => Frequency;

    public override DateTimeOffset GetUtcNow()
    {
        lock (_lock)
        {
            return _utcNow;
        }
    }

    public override long GetTimestamp()
    {
        lock (_lock)
        {
            return _timestamp;
        }
    }

    public void Advance(TimeSpan duration)
    {
        if (duration < TimeSpan.Zero)
        {
            throw new ArgumentOutOfRangeException(nameof(duration));
        }

        lock (_lock)
        {
            _utcNow += duration;
            _timestamp += checked((long)(duration.TotalSeconds * Frequency));
        }
    }
}

