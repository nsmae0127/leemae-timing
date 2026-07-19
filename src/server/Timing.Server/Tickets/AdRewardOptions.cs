using System.Text.RegularExpressions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;

namespace Timing.Server.Tickets;

public sealed class AdRewardOptions
{
    public const string SectionName = "AdReward";
    public const string TestAdGroupIdPrefix = "ait-ad-test-";
    public const string TestAdGroupId = "ait-ad-test-rewarded-id";
    public const int RequiredRewardAmount = 1;
    public const string RequiredRewardUnit = "랭킹전 티켓";

    public string AdGroupId { get; set; } = string.Empty;

    public int RewardAmount { get; set; } = RequiredRewardAmount;

    public string RewardUnit { get; set; } = RequiredRewardUnit;

    public bool IsEnabled => !string.IsNullOrWhiteSpace(AdGroupId);
}

public sealed partial class AdRewardOptionsValidator(IHostEnvironment environment)
    : IValidateOptions<AdRewardOptions>
{
    public ValidateOptionsResult Validate(string? name, AdRewardOptions options)
    {
        if (!options.IsEnabled)
        {
            return ValidateOptionsResult.Success;
        }

        if (!AdGroupIdPattern().IsMatch(options.AdGroupId))
        {
            return ValidateOptionsResult.Fail(
                "AdReward:AdGroupId must be a canonical Apps in Toss ad group ID.");
        }

        if (options.RewardAmount != AdRewardOptions.RequiredRewardAmount)
        {
            return ValidateOptionsResult.Fail(
                $"AdReward:RewardAmount must be {AdRewardOptions.RequiredRewardAmount}.");
        }

        if (!string.Equals(
                options.RewardUnit,
                AdRewardOptions.RequiredRewardUnit,
                StringComparison.Ordinal))
        {
            return ValidateOptionsResult.Fail(
                $"AdReward:RewardUnit must be '{AdRewardOptions.RequiredRewardUnit}'.");
        }

        var isRewardedTestAdGroup = string.Equals(
            options.AdGroupId,
            AdRewardOptions.TestAdGroupId,
            StringComparison.Ordinal);
        if (!environment.IsProduction() && !isRewardedTestAdGroup)
        {
            return ValidateOptionsResult.Fail(
                $"Non-production environments must use the test ad group ID '{AdRewardOptions.TestAdGroupId}'.");
        }

        if (environment.IsProduction() &&
            options.AdGroupId.StartsWith(
                AdRewardOptions.TestAdGroupIdPrefix,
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
