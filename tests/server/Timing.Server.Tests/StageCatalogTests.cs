using Microsoft.Extensions.DependencyInjection;
using Timing.Server.Game;
using Timing.Server.Progression;

namespace Timing.Server.Tests;

public sealed class StageCatalogTests
{
    [Fact]
    public void BundledCatalogContainsWorldFourAndUnlocksItFromExistingProgress()
    {
        using var factory = new TestApplicationFactory();
        var catalog = factory.Services.GetRequiredService<StageCatalog>();

        Assert.Equal(120, catalog.TotalPossibleStars);
        Assert.Equal(Enumerable.Range(101, 40), catalog.OrderedStageIds);
        Assert.True(catalog.TryGet(140, out var finalStage));
        Assert.Equal(12_000, finalStage.TargetDurationMs);
        Assert.Equal("ComplexGlitch", finalStage.GimmickType);

        var completedThroughStage130 = new StageProgressProfile(
            Enumerable.Range(101, 30)
                .Select(stageId => new StageProgressEntry(stageId, 1, 0))
                .ToArray());

        Assert.True(catalog.IsUnlocked(131, completedThroughStage130));
        Assert.Equal(131, catalog.GetHighestUnlockedStageId(completedThroughStage130));
        Assert.False(catalog.IsUnlocked(132, completedThroughStage130));
    }
}
