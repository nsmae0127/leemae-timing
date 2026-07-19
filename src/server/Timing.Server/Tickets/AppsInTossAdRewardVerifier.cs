using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Timing.Contracts;

namespace Timing.Server.Tickets;

public sealed partial class AppsInTossAdRewardVerifier(
    IOptions<AdRewardOptions> options) : IAdRewardVerifier
{
    public ValueTask<AdRewardVerification> VerifyAsync(
        string userId,
        string dayId,
        ClaimAdRewardPayload claim,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var configured = options.Value;
        var succeeded =
            configured.IsEnabled &&
            !string.IsNullOrWhiteSpace(userId) &&
            string.Equals(claim.DayId, dayId, StringComparison.Ordinal) &&
            claim.ClaimId is { } claimId &&
            ClaimIdPattern().IsMatch(claimId) &&
            string.Equals(
                claim.ReceiptToken,
                $"ait-rewarded-ad:{claimId}",
                StringComparison.Ordinal) &&
            string.Equals(claim.AdGroupId, configured.AdGroupId, StringComparison.Ordinal) &&
            claim.RewardAmount == configured.RewardAmount &&
            string.Equals(claim.RewardUnit, configured.RewardUnit, StringComparison.Ordinal);

        if (!succeeded)
        {
            return ValueTask.FromResult(new AdRewardVerification(false, null));
        }

        // Apps in Toss currently provides a client event, not a signed receipt or server
        // callback. The authenticated account, fixed low-value reward, atomic one-per-day
        // limit, and idempotent claim ID bound the accepted client-trust risk.
        var operationId = $"ait-rewarded-ad:{configured.AdGroupId}:{claim.ClaimId}";
        return ValueTask.FromResult(new AdRewardVerification(true, operationId));
    }

    [GeneratedRegex("^[0-9a-f]{32}$", RegexOptions.CultureInvariant)]
    private static partial Regex ClaimIdPattern();
}
