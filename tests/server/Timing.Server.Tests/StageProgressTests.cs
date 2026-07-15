using Timing.Server.Progression;

namespace Timing.Server.Tests;

public sealed class StageProgressTests
{
    [Fact]
    public async Task ProgressKeepsMaximumStarsAndMinimumScorePerStage()
    {
        var repository = new InMemoryStageProgressRepository();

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
