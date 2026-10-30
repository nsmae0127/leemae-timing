namespace Timing.Server.Observability;

/// <summary>
/// iOS permits only bounded, isolated daily aggregates. Individual gameplay
/// records remain in the existing account stores and follow account deletion.
/// </summary>
internal static class IosGameAnalyticsPolicy
{
    internal const string KeyPrefix = "timing:ios:analytics:v1";
    internal const int MaximumRetentionDays = 90;

    internal static bool IsAllowed(IConfiguration configuration)
    {
        var options = configuration.GetSection(GameAnalyticsOptions.SectionName)
            .Get<GameAnalyticsOptions>() ?? new GameAnalyticsOptions();
        return !options.Enabled ||
            options.KeyPrefix == KeyPrefix &&
            options.DailyRetentionDays is >= 7 and <= MaximumRetentionDays;
    }
}
