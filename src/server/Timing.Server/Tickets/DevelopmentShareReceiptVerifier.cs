using System.Text.RegularExpressions;

namespace Timing.Server.Tickets;

public sealed partial class DevelopmentShareReceiptVerifier : IShareReceiptVerifier
{
    private const string Prefix = "dev-share:";

    public ValueTask<ShareReceiptVerification> VerifyAsync(
        string userId,
        string receiptToken,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (!receiptToken.StartsWith(Prefix, StringComparison.Ordinal))
        {
            return ValueTask.FromResult(new ShareReceiptVerification(false, null));
        }

        var receiptId = receiptToken[Prefix.Length..];
        var succeeded = ReceiptPattern().IsMatch(receiptId);
        return ValueTask.FromResult(new ShareReceiptVerification(
            succeeded,
            succeeded ? receiptId : null));
    }

    [GeneratedRegex("^[A-Za-z0-9._-]{8,128}$", RegexOptions.CultureInvariant)]
    private static partial Regex ReceiptPattern();
}
