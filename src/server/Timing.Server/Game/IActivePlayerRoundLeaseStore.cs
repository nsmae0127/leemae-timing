namespace Timing.Server.Game;

public interface IActivePlayerRoundLeaseStore
{
    Task<bool> TryAcquireAsync(
        string userId,
        string ownerId,
        CancellationToken cancellationToken);

    Task<bool> ReleaseAsync(
        string userId,
        string ownerId,
        CancellationToken cancellationToken);
}

public sealed class ActivePlayerRoundLeaseStoreUnavailableException(
    string message,
    Exception innerException) : Exception(message, innerException);
