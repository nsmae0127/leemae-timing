using Timing.Server.Game;

namespace Timing.Server.Tests;

public sealed class UnavailableActivePlayerRoundLeaseStore : IActivePlayerRoundLeaseStore
{
    public Task<bool> TryAcquireAsync(
        string userId,
        string ownerId,
        CancellationToken cancellationToken) =>
        Task.FromException<bool>(CreateException());

    public Task<bool> ReleaseAsync(
        string userId,
        string ownerId,
        CancellationToken cancellationToken) =>
        Task.FromException<bool>(CreateException());

    private static ActivePlayerRoundLeaseStoreUnavailableException CreateException() =>
        new("Test lease store unavailable.", new TimeoutException());
}
