using Microsoft.Extensions.Options;
using Timing.Server.Infrastructure.Storage;

namespace Timing.Server.Observability;

public sealed class GameAnalyticsOptions
{
    public const string SectionName = "GameAnalytics";

    public bool Enabled { get; set; }

    public string KeyPrefix { get; set; } = "timing:analytics:v1";

    public int QueueCapacity { get; set; } = 8_192;

    public int BatchSize { get; set; } = 512;

    public int FlushIntervalMs { get; set; } = 1_000;

    public int ShutdownDrainTimeoutMs { get; set; } = 2_000;

    public int DailyRetentionDays { get; set; } = 90;

    public int MaximumTrackedStageId { get; set; } = 1_000;

    public int FailureLogThrottleSeconds { get; set; } = 30;
}

public sealed class GameAnalyticsOptionsValidator : IValidateOptions<GameAnalyticsOptions>
{
    public ValidateOptionsResult Validate(string? name, GameAnalyticsOptions options)
    {
        if (string.IsNullOrWhiteSpace(options.KeyPrefix) ||
            options.KeyPrefix.Length > 128 ||
            options.KeyPrefix.Any(character =>
                !(char.IsAsciiLetterOrDigit(character) || character is ':' or '.' or '_' or '-')))
        {
            return ValidateOptionsResult.Fail(
                "GameAnalytics:KeyPrefix must contain only ASCII letters, digits, ':', '.', '_' or '-'.");
        }

        if (options.QueueCapacity is < 128 or > 1_000_000)
        {
            return ValidateOptionsResult.Fail(
                "GameAnalytics:QueueCapacity must be between 128 and 1000000.");
        }

        if (options.BatchSize < 1 ||
            options.BatchSize > 512 ||
            options.BatchSize > options.QueueCapacity)
        {
            return ValidateOptionsResult.Fail(
                "GameAnalytics:BatchSize must be between 1 and 512 and no greater than QueueCapacity.");
        }

        if (options.FlushIntervalMs is < 50 or > 60_000)
        {
            return ValidateOptionsResult.Fail(
                "GameAnalytics:FlushIntervalMs must be between 50 and 60000.");
        }

        if (options.ShutdownDrainTimeoutMs is < 100 or > 30_000)
        {
            return ValidateOptionsResult.Fail(
                "GameAnalytics:ShutdownDrainTimeoutMs must be between 100 and 30000.");
        }

        if (options.DailyRetentionDays is < 7 or > 730)
        {
            return ValidateOptionsResult.Fail(
                "GameAnalytics:DailyRetentionDays must be between 7 and 730.");
        }

        if (options.MaximumTrackedStageId is < 1 or > 10_000)
        {
            return ValidateOptionsResult.Fail(
                "GameAnalytics:MaximumTrackedStageId must be between 1 and 10000.");
        }

        if (options.FailureLogThrottleSeconds is < 1 or > 3_600)
        {
            return ValidateOptionsResult.Fail(
                "GameAnalytics:FailureLogThrottleSeconds must be between 1 and 3600.");
        }

        return ValidateOptionsResult.Success;
    }
}

public sealed class GameAnalyticsStorageOptionsValidator(
    IOptions<StorageOptions> storageOptions) : IValidateOptions<GameAnalyticsOptions>
{
    public ValidateOptionsResult Validate(string? name, GameAnalyticsOptions options) =>
        options.Enabled && storageOptions.Value.IsMemoryMode()
            ? ValidateOptionsResult.Fail(
                "GameAnalytics cannot be enabled when Storage:Mode is Memory.")
            : ValidateOptionsResult.Success;
}
