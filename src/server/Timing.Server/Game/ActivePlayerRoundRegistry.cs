using System.Collections.Concurrent;

namespace Timing.Server.Game;

public sealed class ActivePlayerRoundRegistry : IActivePlayerRoundLeaseStore
{
    private readonly ConcurrentDictionary<string, string> _owners =
        new(StringComparer.Ordinal);

    public Task<bool> TryAcquireAsync(
        string userId,
        string ownerId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return Task.FromResult(
            _owners.TryAdd(userId, ownerId) ||
            _owners.TryGetValue(userId, out var currentOwner) &&
            string.Equals(currentOwner, ownerId, StringComparison.Ordinal));
    }

    public Task<bool> ReleaseAsync(
        string userId,
        string ownerId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return Task.FromResult(
            _owners.TryRemove(new KeyValuePair<string, string>(userId, ownerId)));
    }
}
