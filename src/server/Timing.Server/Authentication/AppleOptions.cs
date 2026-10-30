using Microsoft.Extensions.Options;
using Timing.Server.Observability;

namespace Timing.Server.Authentication;

public sealed class AppleOptions
{
    public const string SectionName = "Apple";
    public string BundleId { get; set; } = "com.leemae.timing";
    public string TeamId { get; set; } = "";
    public string KeyId { get; set; } = "";
    public string PrivateKeyPath { get; set; } = "";
    public string KeyPrefix { get; set; } = "timing:ios:auth:v1";
    public string DataProtectionKeyPath { get; set; } = "";
}

public sealed class AppleOptionsValidator(IOptions<AuthenticationOptions> authentication, IConfiguration config)
    : IValidateOptions<AppleOptions>
{
    public ValidateOptionsResult Validate(string? name, AppleOptions options)
    {
        if (!authentication.Value.IsAppleMode()) return ValidateOptionsResult.Success;
        var stores = new[] { "StageProgress", "Achievements", "PlayTickets", "ActiveRoundLease", "Leaderboard", "PointLedger" };
        if (config["Storage:Mode"] != "Redis" || config["Storage:PointLedgerMode"] != "Redis" || !IosGameAnalyticsPolicy.IsAllowed(config) ||
            stores.Any(section => config[$"{section}:KeyPrefix"] is not { } prefix || !prefix.StartsWith("timing:ios:", StringComparison.Ordinal) || prefix.IndexOfAny(['*', '?', '[', ']']) >= 0))
            return ValidateOptionsResult.Fail("Apple mode requires isolated timing:ios: Redis stores, Redis point ledger and isolated daily analytics retained for at most 90 days.");
        return options.BundleId.Length > 3 && options.TeamId.Length == 10 && options.KeyId.Length == 10 &&
            File.Exists(options.PrivateKeyPath) && !string.IsNullOrWhiteSpace(options.DataProtectionKeyPath) &&
            options.KeyPrefix.StartsWith("timing:ios:", StringComparison.Ordinal) && options.KeyPrefix.IndexOfAny(['*', '?', '[', ']']) < 0
            ? ValidateOptionsResult.Success
            : ValidateOptionsResult.Fail("Apple mode requires BundleId, TeamId, KeyId, a readable PrivateKeyPath, persistent DataProtectionKeyPath and a timing:ios: KeyPrefix.");
    }
}
