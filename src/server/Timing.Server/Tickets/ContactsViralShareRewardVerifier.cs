using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Timing.Contracts;

namespace Timing.Server.Tickets;

public sealed partial class ContactsViralShareRewardVerifier(
    IOptions<ContactsViralRewardOptions> options) : IShareRewardVerifier
{
    public ValueTask<ShareRewardVerification> VerifyAsync(
        string userId,
        string dayId,
        ClaimShareRewardPayload claim,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var configured = options.Value;
        var ticketCount = configured.RewardAmount > 0
            ? claim.RewardAmount / configured.RewardAmount
            : 0;
        var succeeded =
            configured.Enabled &&
            string.Equals(claim.Source, "contactsViral", StringComparison.Ordinal) &&
            string.Equals(claim.DayId, dayId, StringComparison.Ordinal) &&
            ClaimIdPattern().IsMatch(claim.ClaimId) &&
            string.Equals(
                claim.ReceiptToken,
                $"contacts-viral:{claim.ClaimId}",
                StringComparison.Ordinal) &&
            configured.RewardAmount > 0 &&
            claim.RewardAmount % configured.RewardAmount == 0 &&
            ticketCount is >= 1 and <= ContactsViralRewardOptions.MaximumRecipientsPerClaim &&
            string.Equals(claim.RewardUnit, configured.RewardUnit, StringComparison.Ordinal);

        if (!succeeded)
        {
            return ValueTask.FromResult(new ShareRewardVerification(false, null, 0));
        }

        // The official SDK event has no signed receipt or server event ID. The client-generated
        // claim ID only makes a lost-response retry idempotent; the repository still namespaces
        // it by authenticated user and KST day and atomically enforces the daily ticket limit.
        var operationId =
            $"contacts-viral:{configured.ModuleId.ToLowerInvariant()}:{claim.ClaimId}";
        return ValueTask.FromResult(new ShareRewardVerification(
            true,
            operationId,
            ticketCount));
    }

    [GeneratedRegex("^[0-9a-f]{32}$", RegexOptions.CultureInvariant)]
    private static partial Regex ClaimIdPattern();
}
