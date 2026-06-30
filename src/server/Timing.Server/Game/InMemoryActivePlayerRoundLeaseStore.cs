using Microsoft.Extensions.Options;

namespace Timing.Server.Game;

public sealed class InMemoryActivePlayerRoundLeaseStore(
    TimeProvider timeProvider,
    IOptions<ActivePlayerRoundLeaseOptions> leaseOptions,
    IOptions<TimingGameOptions> gameOptions) : IActivePlayerRoundLeaseStore
{
    private readonly object _lock = new();
    private readonly Dictionary<string, LeaseRecord> _leases = new(StringComparer.Ordinal);

    public Task<bool> TryAcquireAsync(
        string userId,
        string ownerId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            var now = timeProvider.GetUtcNow();
            if (_leases.TryGetValue(userId, out var current) &&
                current.ExpiresAt > now &&
                !string.Equals(current.OwnerId, ownerId, StringComparison.Ordinal))
            {
                return Task.FromResult(false);
            }

            _leases[userId] = new LeaseRecord(ownerId, now.AddMilliseconds(LeaseDurationMs));
            return Task.FromResult(true);
        }
    }

    public Task<bool> ReleaseAsync(
        string userId,
        string ownerId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            if (!_leases.TryGetValue(userId, out var current) ||
                !string.Equals(current.OwnerId, ownerId, StringComparison.Ordinal))
            {
                return Task.FromResult(false);
            }

            _leases.Remove(userId);
            return Task.FromResult(true);
        }
    }

    private int LeaseDurationMs => checked(
        gameOptions.Value.StartLeadTimeMs +
        gameOptions.Value.MaximumRoundDurationMs +
        leaseOptions.Value.ExpirationGraceMs);

    private sealed record LeaseRecord(string OwnerId, DateTimeOffset ExpiresAt);
}
