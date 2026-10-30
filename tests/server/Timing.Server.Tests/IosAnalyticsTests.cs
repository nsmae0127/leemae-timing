using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;
using Timing.Server.Authentication;
using Timing.Server.Observability;

namespace Timing.Server.Tests;

public sealed class IosAnalyticsTests
{
    [Theory]
    [InlineData("timing:ios:analytics:v1", 90, true)]
    [InlineData("timing:ios:analytics:v1", 7, true)]
    [InlineData("timing:ios:analytics:v1", 91, false)]
    [InlineData("timing:ios:analytics:v1", 6, false)]
    [InlineData("timing:prod:analytics:v1", 90, false)]
    [InlineData("timing:ios:auth:v1", 90, false)]
    [InlineData("timing:ios:*", 90, false)]
    public void AppleStartupEnforcesIsolatedBoundedAggregateStorage(string prefix, int days, bool accepted)
    {
        var values = new Dictionary<string, string?>
        {
            ["Storage:Mode"] = "Redis", ["Storage:PointLedgerMode"] = "Redis",
            ["GameAnalytics:Enabled"] = "true", ["GameAnalytics:KeyPrefix"] = prefix,
            ["GameAnalytics:DailyRetentionDays"] = days.ToString(),
        };
        foreach (var section in new[] { "StageProgress", "Achievements", "PlayTickets", "ActiveRoundLease", "Leaderboard", "PointLedger" })
            values[section + ":KeyPrefix"] = "timing:ios:" + section;
        var config = new ConfigurationBuilder().AddInMemoryCollection(values).Build();
        var validator = new AppleOptionsValidator(Options.Create(new AuthenticationOptions { Mode = "Apple" }), config);
        var keyPath = Path.GetTempFileName();
        try
        {
            var result = validator.Validate(null, new AppleOptions
            {
                TeamId = "TESTTEAM00", KeyId = "TESTKEY000", PrivateKeyPath = keyPath,
                DataProtectionKeyPath = Path.GetTempPath(),
            });
            Assert.Equal(accepted, result.Succeeded);
        }
        finally { File.Delete(keyPath); }
    }

    [Fact]
    public void DisabledAnalyticsRemainsCompatibleWithExistingIosDeployments()
    {
        Assert.True(IosGameAnalyticsPolicy.IsAllowed(new ConfigurationBuilder().Build()));
    }

    [Fact]
    public void AdProviderPendingConfirmationIsNotAnUnknownFailure()
    {
        Assert.Equal("pending", RedisGameAnalyticsRecorder.NormalizeAdRewardStatus("pending"));
        Assert.Equal("other", RedisGameAnalyticsRecorder.NormalizeAdRewardStatus("private-untrusted-value"));
    }
}
