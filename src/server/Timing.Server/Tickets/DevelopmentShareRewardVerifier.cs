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
            return ValueTask.FromResult(new ShareRewardVerification(false, null));
        }

        if ((!string.IsNullOrEmpty(claim.DayId) &&
             !string.Equals(claim.DayId, dayId, StringComparison.Ordinal)) ||
            string.IsNullOrEmpty(receiptToken) ||
            !receiptToken.StartsWith(Prefix, StringComparison.Ordinal))
        {
            return ValueTask.FromResult(new ShareRewardVerification(false, null));
        }

        var receiptId = receiptToken[Prefix.Length..];
        var succeeded = ReceiptPattern().IsMatch(receiptId);
        return ValueTask.FromResult(new ShareRewardVerification(
            succeeded,
            succeeded ? receiptId : null));
    }

    [GeneratedRegex("^[A-Za-z0-9._-]{8,128}$", RegexOptions.CultureInvariant)]
    private static partial Regex ReceiptPattern();
}
