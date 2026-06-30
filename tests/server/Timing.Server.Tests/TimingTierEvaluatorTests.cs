using Microsoft.Extensions.Options;
using Timing.Contracts;
using Timing.Server.Progression;

namespace Timing.Server.Tests;

public sealed class TimingTierEvaluatorTests
{
    private readonly TimingTierEvaluator _evaluator = new(Options.Create(new TimingTierOptions()));

    [Theory]
    [InlineData(null, TimingTiers.Unranked)]
    [InlineData(0.001, TimingTiers.TimeMaster)]
    [InlineData(10.0, TimingTiers.TimeMaster)]
    [InlineData(10.001, TimingTiers.Gold)]
    [InlineData(50.0, TimingTiers.Gold)]
    [InlineData(100.0, TimingTiers.Silver)]
    [InlineData(250.0, TimingTiers.Bronze)]
    [InlineData(250.001, TimingTiers.Participant)]
    public void ScoreMapsToConfiguredTier(double? scoreMs, string expectedTier)
    {
        Assert.Equal(expectedTier, _evaluator.Evaluate(scoreMs));
    }
}
