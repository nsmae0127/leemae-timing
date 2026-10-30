using Timing.Server.Progression;
using Timing.Server.Game;
using Microsoft.Extensions.DependencyInjection;

namespace Timing.Server.Tests;

public sealed class StageProgressTests
{
    [Fact]
    public async Task StageLeaderboardRanksContiguousReachedStagesWithSharedRanksAndNoReset()
    {
        using var factory = new TestApplicationFactory();
        var catalog = factory.Services.GetRequiredService<StageCatalog>();
        var repository = new InMemoryStageProgressRepository(catalog);
        foreach (var user in new[] { "player-b", "player-a" })
            foreach (var stage in Enumerable.Range(101, 4))
                await repository.RecordResultAsync(user, stage, 1, 50, default);
        await repository.RecordResultAsync("player-c", 101, 0, 3000, default);
        await repository.RecordResultAsync("player-c", 140, 3, 0, default); // A gap cannot unlock the intervening stages.
        var first = await repository.GetLeaderboardAsync("player-c", 0, 2, default);
        Assert.Equal(new[] { "player-a", "player-b" }, first.Entries.Select(entry => entry.UserId));
        Assert.All(first.Entries, entry => { Assert.Equal(1, entry.Rank); Assert.Equal(105, entry.HighestUnlockedStageId); });
        Assert.Equal(3, first.PlayerRank);
        Assert.Equal(101, first.PlayerHighestUnlockedStageId);
        var second = await repository.GetLeaderboardAsync("player-a", 2, 2, default);
        Assert.Equal(3, Assert.Single(second.Entries).Rank);
        await repository.RecordResultAsync("player-a", 101, 0, 5000, default);
        Assert.Equal(105, (await repository.GetLeaderboardAsync("player-a", 0, 2, default)).PlayerHighestUnlockedStageId);
        Assert.Null((await repository.GetLeaderboardAsync("never-played", 0, 2, default)).PlayerRank);
    }

    [Fact]
    public async Task ProgressKeepsMaximumStarsAndMinimumScorePerStage()
    {
        using var factory = new TestApplicationFactory();
        var repository = new InMemoryStageProgressRepository(factory.Services.GetRequiredService<StageCatalog>());

        _ = await repository.RecordResultAsync(
            "player",
            101,
            1,
            300,
            CancellationToken.None);
        _ = await repository.RecordResultAsync(
            "player",
            101,
            3,
            80,
            CancellationToken.None);
        var profile = await repository.RecordResultAsync(
            "player",
            101,
            2,
            120,
            CancellationToken.None);

        var stage = Assert.Single(profile.Stages);
        Assert.Equal(3, stage.MaxStars);
        Assert.Equal(80, stage.BestScoreMs);
        Assert.Equal(3, profile.TotalStars);
    }
}
