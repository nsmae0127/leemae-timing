namespace Timing.Server.WebSockets;

internal sealed class SessionMessageRateLimiter(TimeProvider timeProvider, int maximumMessagesPerSecond)
{
    private readonly Queue<long> _acceptedAt = new(maximumMessagesPerSecond);

    public bool TryAcquire()
    {
        var now = timeProvider.GetTimestamp();
        while (_acceptedAt.TryPeek(out var acceptedAt) &&
            timeProvider.GetElapsedTime(acceptedAt, now) >= TimeSpan.FromSeconds(1))
        {
            _acceptedAt.Dequeue();
        }

        if (_acceptedAt.Count >= maximumMessagesPerSecond)
        {
            return false;
        }

        _acceptedAt.Enqueue(now);
        return true;
    }
}
