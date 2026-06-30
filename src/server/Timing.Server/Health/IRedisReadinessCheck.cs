namespace Timing.Server.Health;

public interface IRedisReadinessCheck
{
    Task<bool> IsReadyAsync(CancellationToken cancellationToken);
}

