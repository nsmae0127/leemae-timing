using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Timing.Server.Ads;

namespace Timing.Server.Tests;

public sealed class StoryInterstitialAdOptionsTests
{
    private const string LiveAdGroupId = "ait.live.43daa14da3ae487b";

    [Theory]
    [InlineData("Development", "", true)]
    [InlineData("Development", StoryInterstitialAdOptions.TestAdGroupId, true)]
    [InlineData("Development", LiveAdGroupId, false)]
    [InlineData("QA", StoryInterstitialAdOptions.TestAdGroupId, true)]
    [InlineData("QA", LiveAdGroupId, false)]
    [InlineData("Testing", StoryInterstitialAdOptions.TestAdGroupId, true)]
    [InlineData("Production", StoryInterstitialAdOptions.TestAdGroupId, false)]
    [InlineData("Production", "ait-ad-test-rewarded-id", false)]
    [InlineData("Production", LiveAdGroupId, true)]
    [InlineData("Production", "bad group id", false)]
    public void ConfigurationSeparatesNonProductionTestAndProductionLiveIds(
        string environmentName,
        string adGroupId,
        bool expectedSucceeded)
    {
        var validator = new StoryInterstitialAdOptionsValidator(
            new FakeHostEnvironment(environmentName));

        var result = validator.Validate(
            null,
            CreateOptions(adGroupId));

        Assert.Equal(expectedSucceeded, result.Succeeded);
    }

    [Fact]
    public void DefaultsMatchTheInitialRemotePolicy()
    {
        var options = new StoryInterstitialAdOptions();

        Assert.Equal(4, options.FirstEligibleTransition);
        Assert.Equal(4, options.TransitionInterval);
        Assert.Equal(2, options.MaximumImpressionsPerDay);
        Assert.Equal(300, options.MinimumIntervalSeconds);
        Assert.Equal(600, options.RewardedAdSuppressionSeconds);
        Assert.False(options.IsEnabled);
    }

    [Theory]
    [InlineData("FirstEligibleTransition", 0)]
    [InlineData("FirstEligibleTransition", 1001)]
    [InlineData("TransitionInterval", 0)]
    [InlineData("TransitionInterval", 1001)]
    [InlineData("MaximumImpressionsPerDay", 0)]
    [InlineData("MaximumImpressionsPerDay", 101)]
    [InlineData("MinimumIntervalSeconds", -1)]
    [InlineData("MinimumIntervalSeconds", 86401)]
    [InlineData("RewardedAdSuppressionSeconds", -1)]
    [InlineData("RewardedAdSuppressionSeconds", 86401)]
    public void ConfigurationRejectsAnOutOfRangeRemotePolicy(string property, int value)
    {
        var options = CreateOptions(StoryInterstitialAdOptions.TestAdGroupId);
        switch (property)
        {
            case "FirstEligibleTransition":
                options.FirstEligibleTransition = value;
                break;
            case "TransitionInterval":
                options.TransitionInterval = value;
                break;
            case "MaximumImpressionsPerDay":
                options.MaximumImpressionsPerDay = value;
                break;
            case "MinimumIntervalSeconds":
                options.MinimumIntervalSeconds = value;
                break;
            case "RewardedAdSuppressionSeconds":
                options.RewardedAdSuppressionSeconds = value;
                break;
        }

        var validator = new StoryInterstitialAdOptionsValidator(
            new FakeHostEnvironment(Environments.Development));

        Assert.False(validator.Validate(null, options).Succeeded);
    }

    [Fact]
    public void HostStartupRejectsALiveAdGroupInDevelopment()
    {
        using var factory = new TestApplicationFactory(
            storyInterstitialAdGroupId: LiveAdGroupId);

        var exception = Record.Exception(() => factory.CreateClient());

        Assert.NotNull(exception);
        Assert.Contains("Non-production environments must use", exception.ToString());
    }

    private static StoryInterstitialAdOptions CreateOptions(string adGroupId) =>
        new()
        {
            AdGroupId = adGroupId,
            FirstEligibleTransition = 4,
            TransitionInterval = 4,
            MaximumImpressionsPerDay = 2,
            MinimumIntervalSeconds = 300,
            RewardedAdSuppressionSeconds = 600,
        };

    private sealed class FakeHostEnvironment(string environmentName) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = environmentName;

        public string ApplicationName { get; set; } = "Timing.Server.Tests";

        public string ContentRootPath { get; set; } = "/";

        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
