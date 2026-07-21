using System.Text.RegularExpressions;
using Timing.Contracts;

namespace Timing.Server.Tickets;

public sealed partial class DevelopmentShareRewardVerifier : IShareRewardVerifier
{
    private const string Prefix = "dev-share:";

    public ValueTask<ShareRewardVerification> VerifyAsync(
        string userId,
        string dayId,
        ClaimShareRewardPayload claim,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var receiptToken = claim.ReceiptToken;
        if (!string.IsNullOrEmpty(claim.Source) &&
            !string.Equals(claim.Source, "development", StringComparison.Ordinal))
        {
            return ValueTask.FromResult(new ShareRewardVerification(false, null, 0));
        }

        if ((!string.IsNullOrEmpty(claim.DayId) &&
             !string.Equals(claim.DayId, dayId, StringComparison.Ordinal)) ||
            string.IsNullOrEmpty(receiptToken) ||
            !receiptToken.StartsWith(Prefix, StringComparison.Ordinal))
        {
            return ValueTask.FromResult(new ShareRewardVerification(false, null, 0));
        }

        var receiptId = receiptToken[Prefix.Length..];
        // Legacy development clients omitted rewardAmount and represented a
        // single recipient. Keep that path compatible while exercising the
        // same five-recipient batch contract as production.
        var ticketCount = claim.RewardAmount == 0 ? 1 : claim.RewardAmount;
        var succeeded =
            ReceiptPattern().IsMatch(receiptId) &&
            ticketCount is >= 1 and <= ContactsViralRewardOptions.MaximumRecipientsPerClaim;
        return ValueTask.FromResult(new ShareRewardVerification(
            succeeded,
            succeeded ? receiptId : null,
            succeeded ? ticketCount : 0));
    }

    [GeneratedRegex("^[A-Za-z0-9._-]{8,128}$", RegexOptions.CultureInvariant)]
    private static partial Regex ReceiptPattern();
}
