namespace Timing.Server.Health;

public sealed class InMemoryReadinessCheck : IRedisReadinessCheck
{
    public Task<bool> IsReadyAsync(CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return Task.FromResult(true);
    }
}
