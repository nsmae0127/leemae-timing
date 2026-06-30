using Timing.Server.Game;

namespace Timing.Server.Tests;

public sealed class ActivePlayerRoundRegistryTests
{
    [Fact]
    public async Task OnlyOneConcurrentSessionCanOwnAPlayerRound()
    {
        var registry = new ActivePlayerRoundRegistry();
        var successfulAcquisitions = 0;

        await Parallel.ForAsync(0, 32, async (index, cancellationToken) =>
        {
            if (await registry.TryAcquireAsync(
                    "player-1",
                    $"session-{index}",
                    cancellationToken))
            {
                Interlocked.Increment(ref successfulAcquisitions);
            }
        });

        Assert.Equal(1, successfulAcquisitions);
    }

    [Fact]
    public async Task OnlyTheOwningSessionCanReleaseAPlayerRound()
    {
        var registry = new ActivePlayerRoundRegistry();
        Assert.True(await registry.TryAcquireAsync("player-1", "owner", CancellationToken.None));

        await registry.ReleaseAsync("player-1", "different-session", CancellationToken.None);
        var blocked = await registry.TryAcquireAsync(
            "player-1",
            "next-owner",
            CancellationToken.None);
        await registry.ReleaseAsync("player-1", "owner", CancellationToken.None);
        var acquired = await registry.TryAcquireAsync(
            "player-1",
            "next-owner",
            CancellationToken.None);

        Assert.False(blocked);
        Assert.True(acquired);
    }

    [Fact]
    public async Task SameOwnerCanIdempotentlyRefreshItsLease()
    {
        var registry = new ActivePlayerRoundRegistry();

        Assert.True(await registry.TryAcquireAsync("player-1", "owner", CancellationToken.None));
        Assert.True(await registry.TryAcquireAsync("player-1", "owner", CancellationToken.None));
        Assert.True(await registry.ReleaseAsync("player-1", "owner", CancellationToken.None));
    }
}
