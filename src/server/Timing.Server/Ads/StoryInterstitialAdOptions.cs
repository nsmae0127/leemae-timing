using System.Text.RegularExpressions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;

namespace Timing.Server.Ads;

public sealed class StoryInterstitialAdOptions
{
    public const string SectionName = "StoryInterstitialAd";
    public const string TestAdGroupIdPrefix = "ait-ad-test-";
    public const string TestAdGroupId = "ait-ad-test-interstitial-id";

    public string AdGroupId { get; set; } = string.Empty;

    public int FirstEligibleTransition { get; set; } = 4;

    public int TransitionInterval { get; set; } = 4;

    public int MaximumImpressionsPerDay { get; set; } = 2;

    public int MinimumIntervalSeconds { get; set; } = 300;

    public int RewardedAdSuppressionSeconds { get; set; } = 600;

    public bool IsEnabled => !string.IsNullOrWhiteSpace(AdGroupId);
}

public sealed partial class StoryInterstitialAdOptionsValidator(IHostEnvironment environment)
    : IValidateOptions<StoryInterstitialAdOptions>
{
    public ValidateOptionsResult Validate(string? name, StoryInterstitialAdOptions options)
    {
        if (options.FirstEligibleTransition is < 1 or > 1_000)
        {
            return ValidateOptionsResult.Fail(
                "StoryInterstitialAd:FirstEligibleTransition must be between 1 and 1000.");
        }

        if (options.TransitionInterval is < 1 or > 1_000)
        {
            return ValidateOptionsResult.Fail(
                "StoryInterstitialAd:TransitionInterval must be between 1 and 1000.");
        }

        if (options.MaximumImpressionsPerDay is < 1 or > 100)
        {
            return ValidateOptionsResult.Fail(
                "StoryInterstitialAd:MaximumImpressionsPerDay must be between 1 and 100.");
        }

        if (options.MinimumIntervalSeconds is < 0 or > 86_400)
        {
            return ValidateOptionsResult.Fail(
                "StoryInterstitialAd:MinimumIntervalSeconds must be between 0 and 86400.");
        }

        if (options.RewardedAdSuppressionSeconds is < 0 or > 86_400)
        {
            return ValidateOptionsResult.Fail(
                "StoryInterstitialAd:RewardedAdSuppressionSeconds must be between 0 and 86400.");
        }

        if (!options.IsEnabled)
        {
            return ValidateOptionsResult.Success;
        }

        if (!AdGroupIdPattern().IsMatch(options.AdGroupId))
        {
            return ValidateOptionsResult.Fail(
                "StoryInterstitialAd:AdGroupId must be a canonical Apps in Toss ad group ID.");
        }

        var isInterstitialTestAdGroup = string.Equals(
            options.AdGroupId,
            StoryInterstitialAdOptions.TestAdGroupId,
            StringComparison.Ordinal);
        if (!environment.IsProduction() && !isInterstitialTestAdGroup)
        {
            return ValidateOptionsResult.Fail(
                $"Non-production environments must use the test ad group ID " +
                $"'{StoryInterstitialAdOptions.TestAdGroupId}'.");
        }

        if (environment.IsProduction() &&
            options.AdGroupId.StartsWith(
                StoryInterstitialAdOptions.TestAdGroupIdPrefix,
                StringComparison.Ordinal))
        {
            return ValidateOptionsResult.Fail(
                "Production must not use an Apps in Toss test ad group ID.");
        }

        return ValidateOptionsResult.Success;
    }

    [GeneratedRegex("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", RegexOptions.CultureInvariant)]
    private static partial Regex AdGroupIdPattern();
}
